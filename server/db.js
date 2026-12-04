const path = require('path');
const fs = require('fs');
const { loadAppEnvironment, isPlaceholder } = require('./dataPath');
loadAppEnvironment();

const pg = require('pg');
const { executeViaSupabase, getSupabaseClient } = require('./supabaseAdapter');
const localDemoDb = require('./localDemoDb');

let isDirectPgAvailable = false;

function hasConfiguredExternalDb() {
  const hasPg = Boolean(process.env.DATABASE_URL && !isPlaceholder(process.env.DATABASE_URL));
  const hasSupabase = Boolean(
    process.env.SUPABASE_URL && !isPlaceholder(process.env.SUPABASE_URL) &&
    process.env.SUPABASE_SERVICE_ROLE_KEY && !isPlaceholder(process.env.SUPABASE_SERVICE_ROLE_KEY)
  );
  return { hasPg, hasSupabase };
}

function shouldUseLocalDemoDb() {
  if (process.env.LOCAL_DEMO_DB === '1') return true;
  if (process.env.REQUIRE_EXTERNAL_DB === '1') return false;
  const { hasPg, hasSupabase } = hasConfiguredExternalDb();
  if (hasPg || hasSupabase) return false;
  if (process.env.VERCEL === '1' || process.env.NOW_REGION) return true;
  if (process.env.NODE_ENV !== 'test' && process.env.NODE_ENV !== 'production') {
    return true;
  }
  return false;
}

function getSslConfig(connStr) {
  if (!connStr) return false;
  if (process.env.DATABASE_SSL === 'false' || process.env.DATABASE_SSL === '0') return false;
  if (process.env.DATABASE_SSL === 'true' || process.env.DATABASE_SSL === '1') return { rejectUnauthorized: false };
  const lower = connStr.toLowerCase();
  if (lower.includes('sslmode=disable') || lower.includes('ssl=false') || lower.includes('localhost') || lower.includes('127.0.0.1') || lower.includes('::1')) {
    return false;
  }
  if (lower.includes('sslmode=require') || lower.includes('ssl=true') || lower.includes('supabase.com') || lower.includes('amazonaws.com') || lower.includes('azure.com')) {
    return { rejectUnauthorized: false };
  }
  return false;
}

function buildPool() {
  const connStr = process.env.DATABASE_URL;
  const isValid = connStr && !isPlaceholder(connStr);
  const sslConfig = getSslConfig(connStr);
  const p = new pg.Pool({
    connectionString: isValid ? connStr : undefined,
    ssl: sslConfig,
    connectionTimeoutMillis: 5000,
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
  if (shouldUseLocalDemoDb()) {
    return localDemoDb.query(text, params);
  }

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
      if (err.code === '42P01') {
        console.warn(`⚠️ Table missing (${err.message}). Auto-initializing PostgreSQL schema...`);
        try {
          await initDatabase();
          return await pool.query(text, params);
        } catch (initErr) {
          console.error('❌ Schema auto-initialization failed:', initErr.message);
          throw err;
        }
      }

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
        if (hasSupabase) {
          console.warn('⚠️ Direct PostgreSQL disconnected. Falling back to Supabase HTTPS Gateway.');
          return await executeViaSupabase(text, params);
        }
      }
      throw err;
    }
  }

  // Attempt direct PostgreSQL query if configured
  if (hasPg) {
    try {
      const res = await pool.query(text, params);
      isDirectPgAvailable = true;
      return res;
    } catch (err) {
      if (err.code === '42P01') {
        console.warn(`⚠️ Table missing (${err.message}). Auto-initializing PostgreSQL schema...`);
        try {
          await initDatabase();
          const retryRes = await pool.query(text, params);
          isDirectPgAvailable = true;
          return retryRes;
        } catch (initErr) {
          console.error('❌ Schema auto-initialization failed:', initErr.message);
          throw err;
        }
      }
      if (hasSupabase) {
        console.warn('⚠️ Direct PostgreSQL unreachable. Falling back to Supabase HTTPS Gateway.');
        return await executeViaSupabase(text, params);
      }
      throw err;
    }
  }

  // Execute via Supabase REST Gateway if configured
  if (hasSupabase) {
    try {
      return await executeViaSupabase(text, params);
    } catch (err) {
      if (!err.code) {
        err.code = 'DATABASE_UNAVAILABLE';
      }
      throw err;
    }
  }
}

async function testDatabaseConnection() {
  if (shouldUseLocalDemoDb()) {
    localDemoDb.initDemoSchemaAndSeed();
    console.log('🌱 Local Built-In Demo Database Active (SQLite with sample retail data)');
    return true;
  }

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
      const isRemote = (process.env.DATABASE_URL || '').includes('supabase.com');
      console.log(`✅ PostgreSQL Database Connected Successfully (${isRemote ? 'Supabase Pooler' : 'Direct Instance'})`);
      client.release();
      isDirectPgAvailable = true;
      return true;
    } catch (err) {
      isDirectPgAvailable = false;
      console.log('ℹ️ Direct PostgreSQL connection check failed:', err.message);
    }
  }

  if (hasSupabase) {
    try {
      const sb = getSupabaseClient();
      const { error } = await sb.from('products').select('id', { head: true, count: 'exact' });
      if (!error) {
        console.log('🚀 Supabase HTTPS Gateway (Port 443) Active — All database operations functional!');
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

let isInitializingSchema = false;

async function initDatabase() {
  if (shouldUseLocalDemoDb()) {
    localDemoDb.initDemoSchemaAndSeed();
    return;
  }
  if (isInitializingSchema) return;
  if (!process.env.DATABASE_URL || !process.env.DATABASE_URL.trim() || isPlaceholder(process.env.DATABASE_URL)) {
    return;
  }

  // Ensure connection is active before executing DDL
  if (!isDirectPgAvailable) {
    try {
      const connected = await testDatabaseConnection();
      if (!connected) {
        console.warn('⚠️ Direct PostgreSQL not connected; schema initialization deferred.');
        return;
      }
    } catch (e) {
      console.warn('⚠️ Direct PostgreSQL connection test error in initDatabase:', e.message);
      return;
    }
  }

  isInitializingSchema = true;
  try {
    console.log('🔄 Verifying and initializing PostgreSQL tables and schema...');

    // 1. Users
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

    // 2. Products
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
        gst_mode VARCHAR(20) NOT NULL DEFAULT 'INCLUSIVE',
        created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
      );
    `);

    // 3. Invoices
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
        client_txn_id TEXT UNIQUE,
        place_of_supply VARCHAR(50) DEFAULT 'INTRA_STATE',
        cgst_total INTEGER DEFAULT 0,
        sgst_total INTEGER DEFAULT 0,
        igst_total INTEGER DEFAULT 0,
        created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
      );
    `);

    // 4. Invoice Payments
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

    // 5. Invoice Items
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
        item_total INTEGER NOT NULL,
        default_selling_price INTEGER DEFAULT 0,
        is_price_overridden BOOLEAN DEFAULT FALSE,
        price_override_reason TEXT,
        cgst INTEGER DEFAULT 0,
        sgst INTEGER DEFAULT 0,
        igst INTEGER DEFAULT 0
      );
    `);

    // 6. Commissions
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

    // 7. Payouts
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

    // 8. Staff Users
    await pool.query(`
      CREATE TABLE IF NOT EXISTS staff_users (
        id SERIAL PRIMARY KEY,
        username VARCHAR(50) UNIQUE NOT NULL,
        name VARCHAR(100) NOT NULL,
        role VARCHAR(30) NOT NULL DEFAULT 'STAFF',
        pin_hash TEXT NOT NULL,
        salt TEXT NOT NULL,
        must_change_pin BOOLEAN NOT NULL DEFAULT FALSE,
        is_active BOOLEAN NOT NULL DEFAULT TRUE,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
    `);

    // 9. Expenses
    await pool.query(`
      CREATE TABLE IF NOT EXISTS expenses (
        id SERIAL PRIMARY KEY,
        expense_uid VARCHAR(100) UNIQUE NOT NULL,
        date_time TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        expense_date DATE DEFAULT CURRENT_DATE,
        created_by BIGINT,
        created_by_staff_id VARCHAR(50) NOT NULL DEFAULT 'SYSTEM',
        created_by_name VARCHAR(100) NOT NULL DEFAULT 'System Staff',
        category VARCHAR(100) NOT NULL,
        description TEXT,
        amount_paise BIGINT NOT NULL CHECK(amount_paise > 0),
        payment_mode VARCHAR(30) NOT NULL DEFAULT 'CASH',
        classification VARCHAR(50) NOT NULL DEFAULT 'OPERATING_EXPENSE',
        status VARCHAR(30) NOT NULL DEFAULT 'PENDING',
        approved_by BIGINT,
        approved_by_staff_id VARCHAR(50),
        approved_by_name VARCHAR(100),
        approved_at TIMESTAMPTZ,
        rejection_reason TEXT,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
    `);

    // 10. Cash Closings
    await pool.query(`
      CREATE TABLE IF NOT EXISTS cash_closings (
        id SERIAL PRIMARY KEY,
        closing_date DATE NOT NULL,
        opened_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        closed_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        opening_balance BIGINT NOT NULL DEFAULT 0,
        cash_sales BIGINT NOT NULL DEFAULT 0,
        cash_payments_received BIGINT NOT NULL DEFAULT 0,
        cash_refunds BIGINT NOT NULL DEFAULT 0,
        cash_expenses_paid BIGINT NOT NULL DEFAULT 0,
        other_cash_withdrawals BIGINT NOT NULL DEFAULT 0,
        expected_closing_balance BIGINT NOT NULL DEFAULT 0,
        actual_closing_balance BIGINT NOT NULL DEFAULT 0,
        discrepancy BIGINT NOT NULL DEFAULT 0,
        notes TEXT,
        closed_by BIGINT,
        closed_by_name VARCHAR(100),
        status VARCHAR(20) NOT NULL DEFAULT 'CLOSED',
        next_day_date DATE,
        next_day_opening_balance BIGINT,
        overnight_cash_taken_out_paise BIGINT DEFAULT 0,
        audit_trail JSONB DEFAULT '[]'::jsonb,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
    `);

    // 11. Stock Movements
    await pool.query(`
      CREATE TABLE IF NOT EXISTS stock_movements (
        id SERIAL PRIMARY KEY,
        product_id BIGINT NOT NULL,
        product_name VARCHAR(200) NOT NULL,
        movement_type VARCHAR(50) NOT NULL,
        quantity_changed INT NOT NULL,
        previous_stock INT NOT NULL,
        new_stock INT NOT NULL,
        purchase_price BIGINT DEFAULT 0,
        supplier_name VARCHAR(200),
        notes TEXT,
        created_by BIGINT,
        created_by_name VARCHAR(100),
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
    `);

    // 12. Accounting Adjustments
    await pool.query(`
      CREATE TABLE IF NOT EXISTS accounting_adjustments (
        id SERIAL PRIMARY KEY,
        adjustment_uid VARCHAR(64) NOT NULL UNIQUE,
        entry_date DATE NOT NULL,
        entry_type VARCHAR(32) NOT NULL,
        category VARCHAR(64) NOT NULL,
        amount_paise BIGINT NOT NULL,
        reference_no VARCHAR(128),
        description TEXT NOT NULL,
        reason TEXT NOT NULL,
        created_by_staff_id VARCHAR(64) NOT NULL,
        created_by_name VARCHAR(128) NOT NULL,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
    `);

    // 13. Schema Migrations Tracking
    await pool.query(`
      CREATE TABLE IF NOT EXISTS _schema_migrations (
        id SERIAL PRIMARY KEY,
        migration_name VARCHAR(255) UNIQUE NOT NULL,
        applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
    `);

    // 14. Product Audit History (for Administrator inventory edits)
    await pool.query(`
      CREATE TABLE IF NOT EXISTS product_audit_history (
        id SERIAL PRIMARY KEY,
        product_id INTEGER NOT NULL REFERENCES products(id) ON DELETE CASCADE,
        admin_id BIGINT,
        admin_name VARCHAR(150),
        admin_username VARCHAR(100),
        changed_fields JSONB NOT NULL,
        previous_values JSONB NOT NULL,
        new_values JSONB NOT NULL,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
      CREATE INDEX IF NOT EXISTS idx_prod_audit_product ON product_audit_history(product_id);
      CREATE INDEX IF NOT EXISTS idx_prod_audit_created ON product_audit_history(created_at);
    `);

    // Incremental non-destructive column migrations
    await pool.query(`
      ALTER TABLE products ADD COLUMN IF NOT EXISTS gst_mode VARCHAR(20) NOT NULL DEFAULT 'INCLUSIVE';
      ALTER TABLE products ADD COLUMN IF NOT EXISTS category VARCHAR(100);
      ALTER TABLE products ADD COLUMN IF NOT EXISTS description TEXT;
      ALTER TABLE products ADD COLUMN IF NOT EXISTS pack_size NUMERIC(15, 4) NOT NULL DEFAULT 1.0;
      ALTER TABLE products ADD COLUMN IF NOT EXISTS is_deleted BOOLEAN NOT NULL DEFAULT FALSE;
      ALTER TABLE products ADD COLUMN IF NOT EXISTS deleted_at TIMESTAMP WITH TIME ZONE;
      ALTER TABLE invoices ADD COLUMN IF NOT EXISTS place_of_supply VARCHAR(50) DEFAULT 'INTRA_STATE';
      ALTER TABLE invoices ADD COLUMN IF NOT EXISTS cgst_total INTEGER DEFAULT 0;
      ALTER TABLE invoices ADD COLUMN IF NOT EXISTS sgst_total INTEGER DEFAULT 0;
      ALTER TABLE invoices ADD COLUMN IF NOT EXISTS igst_total INTEGER DEFAULT 0;
      ALTER TABLE invoices ADD COLUMN IF NOT EXISTS client_txn_id TEXT UNIQUE;
      ALTER TABLE invoice_items ADD COLUMN IF NOT EXISTS default_selling_price INTEGER DEFAULT 0;
      ALTER TABLE invoice_items ADD COLUMN IF NOT EXISTS is_price_overridden BOOLEAN DEFAULT FALSE;
      ALTER TABLE invoice_items ADD COLUMN IF NOT EXISTS price_override_reason TEXT;
      ALTER TABLE invoice_items ADD COLUMN IF NOT EXISTS cgst INTEGER DEFAULT 0;
      ALTER TABLE invoice_items ADD COLUMN IF NOT EXISTS sgst INTEGER DEFAULT 0;
      ALTER TABLE invoice_items ADD COLUMN IF NOT EXISTS igst INTEGER DEFAULT 0;
      ALTER TABLE expenses ADD COLUMN IF NOT EXISTS expense_date DATE DEFAULT CURRENT_DATE;
      ALTER TABLE cash_closings ADD COLUMN IF NOT EXISTS closing_date DATE;
      ALTER TABLE cash_closings ADD COLUMN IF NOT EXISTS shift_date DATE;
      ALTER TABLE cash_closings ADD COLUMN IF NOT EXISTS next_day_date DATE;
      ALTER TABLE cash_closings ADD COLUMN IF NOT EXISTS next_day_opening_balance BIGINT;
      ALTER TABLE cash_closings ADD COLUMN IF NOT EXISTS overnight_cash_taken_out_paise BIGINT DEFAULT 0;
      ALTER TABLE cash_closings ADD COLUMN IF NOT EXISTS audit_trail JSONB DEFAULT '[]'::jsonb;
    `);

    // Indexes
    await pool.query(`
      CREATE UNIQUE INDEX IF NOT EXISTS idx_products_sku_active ON products(sku) WHERE is_deleted = FALSE;
      CREATE INDEX IF NOT EXISTS idx_products_is_deleted ON products(is_deleted);
      CREATE INDEX IF NOT EXISTS idx_products_sku ON products(sku);
      CREATE INDEX IF NOT EXISTS idx_products_name ON products(name);
      CREATE INDEX IF NOT EXISTS idx_invoices_created_at ON invoices(created_at);
      CREATE INDEX IF NOT EXISTS idx_invoices_invoice_no ON invoices(invoice_no);
      CREATE INDEX IF NOT EXISTS idx_invoice_payments_date ON invoice_payments(payment_date);
      CREATE INDEX IF NOT EXISTS idx_stock_movements_product ON stock_movements(product_id);
      CREATE INDEX IF NOT EXISTS idx_stock_movements_date ON stock_movements(created_at);
      CREATE INDEX IF NOT EXISTS idx_cash_closings_date ON cash_closings(closing_date);
      CREATE INDEX IF NOT EXISTS idx_expenses_date ON expenses(date_time);
      CREATE INDEX IF NOT EXISTS idx_accounting_adjustments_date ON accounting_adjustments(entry_date);
    `);

    console.log('✅ PostgreSQL schema verified successfully: all 12 core tables ready.');
  } catch (err) {
    if (err.code === '42501') {
      console.error('❌ PostgreSQL Permission Denied (42501) on public schema.');
      console.error('💡 To fix, grant full permissions in PostgreSQL as postgres superuser:');
      console.error('   ALTER DATABASE onam_pos OWNER TO onam_user;');
      console.error('   GRANT ALL ON SCHEMA public TO onam_user;');
    } else {
      console.warn('Direct DDL check warning:', err.message);
    }
    throw err;
  } finally {
    isInitializingSchema = false;
  }
}

async function getClient() {
  if (shouldUseLocalDemoDb()) {
    return localDemoDb.getClient();
  }
  if (isDirectPgAvailable) {
    try {
      return await pool.connect();
    } catch (e) {
      isDirectPgAvailable = false;
    }
  }
  if (process.env.DATABASE_URL && !isPlaceholder(process.env.DATABASE_URL)) {
    try {
      const client = await pool.connect();
      isDirectPgAvailable = true;
      return client;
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
  isLocalDemoMode: () => shouldUseLocalDemoDb(),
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
