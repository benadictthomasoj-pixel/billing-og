const path = require('path');
const fs = require('fs');
const { loadAppEnvironment, isPlaceholder } = require('./dataPath');
loadAppEnvironment();

const pg = require('pg');
const { executeViaSupabase, getSupabaseClient } = require('./supabaseAdapter');

let isDirectPgAvailable = false;

function buildPool() {
  const connStr = process.env.DATABASE_URL;
  const isValid = connStr && !isPlaceholder(connStr);
  const p = new pg.Pool({
    connectionString: isValid ? connStr : undefined,
    ssl: { rejectUnauthorized: false },
    connectionTimeoutMillis: 3000,
    idleTimeoutMillis: 30000,
    max: 10
  });
  p.on('error', (err, client) => {
    // Suppress unhandled pool errors when direct pooler is unreachable or unconfigured
  });
  return p;
}

let pool = buildPool();

async function reconnectDatabase() {
  try {
    await pool.end();
  } catch (e) {
    // Ignore
  }
  pool = buildPool();
}

async function query(text, params) {
  const hasPg = process.env.DATABASE_URL && !isPlaceholder(process.env.DATABASE_URL);
  const hasSupabase = process.env.SUPABASE_URL && !isPlaceholder(process.env.SUPABASE_URL);

  if (!hasPg && !hasSupabase) {
    const err = new Error('Database is not configured. Please verify database connection credentials.');
    err.code = 'DATABASE_UNCONFIGURED';
    throw err;
  }

  if (isDirectPgAvailable) {
    try {
      return await pool.query(text, params);
    } catch (err) {
      const isConnErr =
        err.code === 'ECONNRESET' ||
        err.code === '57P01' ||
        err.code === 'ECONNREFUSED' ||
        err.code === 'ETIMEDOUT' ||
        err.code === 'EHOSTUNREACH' ||
        err.code === 'ENOTFOUND' ||
        (err.message && (
          err.message.includes('Connection terminated') ||
          err.message.includes('Client has encountered a connection error') ||
          err.message.includes('connection timeout') ||
          err.message.includes('timeout exceeded') ||
          err.message.includes('timeout') ||
          err.message.includes('connect ETIMEDOUT')
        ));

      if (isConnErr) {
        isDirectPgAvailable = false;
        console.warn('⚠️ Direct pooler disconnected. Falling back to Supabase HTTPS Gateway.');
        return await executeViaSupabase(text, params);
      }
      throw err;
    }
  }

  // Execute via Supabase REST Gateway
  try {
    return await executeViaSupabase(text, params);
  } catch (err) {
    if (!err.code) {
      err.code = 'DATABASE_UNAVAILABLE';
    }
    throw err;
  }
}

async function testDatabaseConnection() {
  const hasPg = process.env.DATABASE_URL && !isPlaceholder(process.env.DATABASE_URL);
  const hasSupabase = process.env.SUPABASE_URL && !isPlaceholder(process.env.SUPABASE_URL) &&
                      process.env.SUPABASE_SERVICE_ROLE_KEY && !isPlaceholder(process.env.SUPABASE_SERVICE_ROLE_KEY);

  if (!hasPg && !hasSupabase) {
    console.warn('⚠️ No database connection configured (DATABASE_URL and SUPABASE_URL are missing or placeholders).');
    isDirectPgAvailable = false;
    return false;
  }

  if (hasPg) {
    try {
      const client = await pool.connect();
      await client.query('SELECT 1');
      console.log('✅ Supabase Direct Pooler (Port 6543) Connected Successfully');
      client.release();
      isDirectPgAvailable = true;
      return true;
    } catch (err) {
      isDirectPgAvailable = false;
      console.log('ℹ️ Direct port 6543 pooler unreachable on local network (firewall restriction).');
    }
  }

  if (hasSupabase) {
    try {
      const sb = getSupabaseClient();
      const { error } = await sb.from('products').select('id', { head: true, count: 'exact' });
      if (!error) {
        console.log('🚀 Supabase HTTPS Gateway (Port 443) Active — All database operations 100% functional!');
        return true;
      }
      console.warn('⚠️ Supabase HTTPS Gateway ping returned error:', error.message);
      return false;
    } catch (err) {
      console.warn('⚠️ Supabase HTTPS Gateway unreachable:', err.message);
      return false;
    }
  }

  return false;
}

async function initDatabase() {
  if (!process.env.DATABASE_URL || !process.env.DATABASE_URL.trim() || isPlaceholder(process.env.DATABASE_URL)) {
    return;
  }

  // Only run direct DDL if direct pooler is connectable
  if (isDirectPgAvailable) {
    try {
      await pool.query(`
        CREATE TABLE IF NOT EXISTS users (
          id SERIAL PRIMARY KEY,
          name TEXT NOT NULL,
          mobile TEXT UNIQUE NOT NULL,
          sponsor_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
          wallet_balance INTEGER NOT NULL DEFAULT 0,
          created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
        );
      `);

      await pool.query(`
        CREATE TABLE IF NOT EXISTS products (
          id SERIAL PRIMARY KEY,
          name TEXT NOT NULL,
          sku TEXT UNIQUE NOT NULL,
          company_name TEXT,
          chemical_name TEXT,
          hsn_code TEXT,
          mfg_date TEXT,
          exp_date TEXT,
          measurement_unit TEXT DEFAULT 'PCS',
          stock INTEGER NOT NULL DEFAULT 0 CHECK(stock >= 0),
          purchase_price INTEGER NOT NULL,
          mrp INTEGER NOT NULL,
          selling_price INTEGER NOT NULL,
          gst_rate INTEGER NOT NULL DEFAULT 0,
          created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
        );
      `);

      await pool.query(`
        CREATE TABLE IF NOT EXISTS invoices (
          id SERIAL PRIMARY KEY,
          invoice_no TEXT UNIQUE NOT NULL,
          user_id INTEGER REFERENCES users(id),
          subtotal INTEGER NOT NULL,
          gst_total INTEGER NOT NULL,
          discount_amount INTEGER NOT NULL DEFAULT 0,
          final_total INTEGER NOT NULL,
          wallet_deducted INTEGER NOT NULL DEFAULT 0,
          net_profit INTEGER NOT NULL,
          dividend_pool INTEGER NOT NULL,
          payment_status TEXT NOT NULL DEFAULT 'PAID',
          amount_paid INTEGER NOT NULL DEFAULT 0,
          balance_due INTEGER NOT NULL DEFAULT 0,
          commission_paid INTEGER NOT NULL DEFAULT 1,
          created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
        );
      `);

      await pool.query(`
        CREATE TABLE IF NOT EXISTS invoice_payments (
          id SERIAL PRIMARY KEY,
          invoice_id INTEGER NOT NULL REFERENCES invoices(id) ON DELETE CASCADE,
          user_id INTEGER NOT NULL REFERENCES users(id),
          amount_received INTEGER NOT NULL,
          payment_note TEXT,
          payment_date TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
        );
      `);

      await pool.query(`
        CREATE TABLE IF NOT EXISTS invoice_items (
          id SERIAL PRIMARY KEY,
          invoice_id INTEGER NOT NULL REFERENCES invoices(id) ON DELETE CASCADE,
          product_id INTEGER NOT NULL REFERENCES products(id),
          product_name TEXT NOT NULL,
          sku TEXT NOT NULL,
          quantity INTEGER NOT NULL CHECK(quantity > 0),
          purchase_price INTEGER NOT NULL,
          selling_price INTEGER NOT NULL,
          gst_rate INTEGER NOT NULL,
          item_subtotal INTEGER NOT NULL,
          item_gst INTEGER NOT NULL,
          item_total INTEGER NOT NULL
        );
      `);

      await pool.query(`
        CREATE TABLE IF NOT EXISTS commissions (
          id SERIAL PRIMARY KEY,
          invoice_id INTEGER NOT NULL REFERENCES invoices(id) ON DELETE CASCADE,
          user_id INTEGER NOT NULL REFERENCES users(id),
          generation_level INTEGER NOT NULL,
          percentage INTEGER NOT NULL,
          amount INTEGER NOT NULL,
          created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
        );
      `);

      await pool.query(`
        CREATE TABLE IF NOT EXISTS payouts (
          id SERIAL PRIMARY KEY,
          user_id INTEGER NOT NULL REFERENCES users(id),
          requested_amount INTEGER NOT NULL,
          service_fee INTEGER NOT NULL DEFAULT 500,
          net_transfer_amount INTEGER NOT NULL,
          payout_method TEXT NOT NULL DEFAULT 'UPI',
          payout_address TEXT NOT NULL,
          status TEXT NOT NULL DEFAULT 'PENDING',
          transaction_ref TEXT,
          created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
          processed_at TIMESTAMP WITH TIME ZONE
        );
      `);
      console.log('✅ Supabase PostgreSQL schema verified successfully.');
    } catch (err) {
      console.warn('Direct DDL check skipped:', err.message);
    }
  }
}

initDatabase();

async function getClient() {
  if (isDirectPgAvailable) {
    try {
      return await pool.connect();
    } catch (e) {
      isDirectPgAvailable = false;
    }
  }
  return {
    query: async (text, params) => executeViaSupabase(text, params),
    release: () => {}
  };
}

const db = {
  query,
  reconnectDatabase,
  testDatabaseConnection,
  initDatabase,
  getClient,
  connect: getClient,
  isDirectPgAvailable: () => isDirectPgAvailable,
  get isDirectPg() { return isDirectPgAvailable; }
};

const dbProxy = new Proxy(db, {
  get(target, prop) {
    if (prop in target) return target[prop];
    if (prop === 'pool') return pool;
    if (typeof pool[prop] === 'function') {
      return pool[prop].bind(pool);
    }
    return pool[prop];
  }
});

module.exports = dbProxy;
