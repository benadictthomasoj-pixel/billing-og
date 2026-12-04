/**
 * Local Zero-Dependency Demo Database Engine (Built on Node.js native node:sqlite)
 *
 * Activates automatically when neither DATABASE_URL (PostgreSQL) nor SUPABASE_URL
 * is configured (e.g. Vercel preview/production or standalone web evaluation),
 * providing a full local relational database pre-seeded with realistic retail data
 * that executes all ONAM billing, reverse GST, Khata FIFO, inventory variant,
 * cash closing, and accounting workflows.
 */

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { getDataDir, getConfigPath } = require('./dataPath');

let DatabaseSync = null;
try {
  ({ DatabaseSync } = require('node:sqlite'));
} catch (err) {
  console.warn('[LocalDemoDB] node:sqlite unavailable:', err.message);
}

let sqliteInstance = null;
let inTransaction = false;
let initialized = false;

function getDemoDbPath() {
  try {
    const dir = getDataDir();
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }
    return path.join(dir, 'onam_local_demo.db');
  } catch (_) {
    return ':memory:';
  }
}

function getSqliteInstance() {
  if (!DatabaseSync) {
    throw new Error('Built-in node:sqlite module is not available in this Node.js runtime.');
  }
  if (!sqliteInstance) {
    const dbPath = getDemoDbPath();
    try {
      sqliteInstance = new DatabaseSync(dbPath);
    } catch (err) {
      console.warn(`[LocalDemoDB] Falling back to :memory: database (${err.message})`);
      sqliteInstance = new DatabaseSync(':memory:');
    }
    try {
      sqliteInstance.exec('PRAGMA journal_mode = WAL;');
    } catch (_) {}
    sqliteInstance.exec('PRAGMA foreign_keys = ON;');
  }
  return sqliteInstance;
}

/**
 * Translates PostgreSQL parameterized queries ($1, $2, ILIKE, ANY($1), ::casts, IS NOT TRUE, NOW())
 * into SQLite-compatible SQL + flat parameter values.
 */
function translateSqlAndParams(rawSql, rawParams = []) {
  let sql = String(rawSql || '').trim();
  const params = Array.isArray(rawParams) ? rawParams : [];

  // Strip PostgreSQL explicit type casts (e.g. ::bigint, ::int, ::date, ::numeric, ::text, ::jsonb)
  sql = sql.replace(/::(?:bigint|int|integer|smallint|numeric|real|double\s+precision|date|timestamptz|timestamp|text|varchar|boolean|jsonb|json)\b/gi, '');

  // Replace PostgreSQL boolean checks (SQLite NULL != 1 evaluates to NULL/falsy, whereas PG NULL IS NOT TRUE is true)
  sql = sql.replace(/([a-zA-Z0-9_.]+)\s+IS\s+NOT\s+TRUE\b/gi, 'COALESCE($1, 0) != 1');
  sql = sql.replace(/([a-zA-Z0-9_.]+)\s+IS\s+TRUE\b/gi, 'COALESCE($1, 0) = 1');

  // Boolean literals in SQL
  sql = sql.replace(/\bTRUE\b/gi, '1').replace(/\bFALSE\b/gi, '0');

  // ILIKE -> LIKE (SQLite LIKE is case-insensitive for ASCII)
  sql = sql.replace(/\bILIKE\b/gi, 'LIKE');

  // NOW() -> ISO-8601 UTC timestamp with Z suffix so JS Date parses identically to PG TIMESTAMPTZ
  sql = sql.replace(/\bNOW\s*\(\s*\)/gi, "strftime('%Y-%m-%dT%H:%M:%SZ', 'now')");

  // Normalize parameter values for node:sqlite (rejects JS booleans & undefined)
  const normalizeVal = (v) => {
    if (v === undefined) return null;
    if (typeof v === 'boolean') return v ? 1 : 0;
    if (v instanceof Date) return v.toISOString();
    if (v !== null && typeof v === 'object' && !Buffer.isBuffer(v)) {
      return JSON.stringify(v);
    }
    return v;
  };

  // Expand `= ANY($N)` clauses cleanly (array parameters) and convert `$N` -> `?` in order of appearance
  const outParams = [];
  sql = sql.replace(/([a-zA-Z0-9_.]+)\s*=\s*ANY\s*\(\s*\$(\d+)\s*\)|\$(\d+)/gi, (match, anyCol, anyIdx, singleIdx) => {
    if (anyIdx !== undefined) {
      const arr = params[parseInt(anyIdx, 10) - 1];
      if (!Array.isArray(arr) || arr.length === 0) {
        return '1 = 0';
      }
      const placeholders = arr.map(item => {
        outParams.push(normalizeVal(item));
        return '?';
      });
      return `${anyCol} IN (${placeholders.join(', ')})`;
    }
    const val = params[parseInt(singleIdx, 10) - 1];
    outParams.push(normalizeVal(val));
    return '?';
  });

  return { sql, params: outParams };
}

/**
 * Converts null-prototype SQLite row objects into plain JS objects and normalizes boolean flags.
 */
function normalizeRow(row) {
  if (!row || typeof row !== 'object') return row;
  const obj = { ...row };
  for (const boolCol of ['is_deleted', 'is_price_overridden', 'is_active', 'must_change_pin']) {
    if (boolCol in obj && obj[boolCol] !== null && obj[boolCol] !== undefined) {
      obj[boolCol] = Boolean(obj[boolCol]);
    }
  }
  return obj;
}

function initDemoSchemaAndSeed() {
  if (initialized) return;
  const db = getSqliteInstance();

  db.exec(`
    CREATE TABLE IF NOT EXISTS users (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      mobile TEXT UNIQUE NOT NULL,
      sponsor_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
      wallet_balance INTEGER NOT NULL DEFAULT 0,
      created_at TEXT DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS products (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      sku TEXT NOT NULL,
      company_name TEXT,
      chemical_name TEXT,
      category TEXT,
      description TEXT,
      hsn_code TEXT,
      mfg_date TEXT,
      exp_date TEXT,
      pack_size REAL NOT NULL DEFAULT 1.0,
      measurement_unit TEXT DEFAULT 'PCS',
      stock INTEGER NOT NULL DEFAULT 0 CHECK(stock >= 0),
      purchase_price INTEGER NOT NULL,
      mrp INTEGER NOT NULL,
      selling_price INTEGER NOT NULL,
      gst_rate INTEGER NOT NULL DEFAULT 0,
      gst_mode TEXT NOT NULL DEFAULT 'INCLUSIVE',
      is_deleted INTEGER NOT NULL DEFAULT 0,
      deleted_at TEXT,
      created_at TEXT DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS invoices (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      invoice_no TEXT UNIQUE NOT NULL,
      user_id INTEGER REFERENCES users(id),
      subtotal INTEGER NOT NULL,
      gst_total INTEGER NOT NULL,
      discount_amount INTEGER NOT NULL DEFAULT 0,
      final_total INTEGER NOT NULL,
      wallet_deducted INTEGER NOT NULL DEFAULT 0,
      net_profit INTEGER NOT NULL,
      dividend_pool INTEGER NOT NULL DEFAULT 0,
      payment_status TEXT NOT NULL DEFAULT 'PAID',
      amount_paid INTEGER NOT NULL DEFAULT 0,
      balance_due INTEGER NOT NULL DEFAULT 0,
      commission_paid INTEGER NOT NULL DEFAULT 1,
      client_txn_id TEXT UNIQUE,
      place_of_supply TEXT DEFAULT 'INTRA_STATE',
      cgst_total INTEGER DEFAULT 0,
      sgst_total INTEGER DEFAULT 0,
      igst_total INTEGER DEFAULT 0,
      created_at TEXT DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS invoice_payments (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      invoice_id INTEGER NOT NULL REFERENCES invoices(id) ON DELETE CASCADE,
      user_id INTEGER NOT NULL REFERENCES users(id),
      amount_received INTEGER NOT NULL,
      payment_note TEXT,
      payment_date TEXT DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS invoice_items (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      invoice_id INTEGER NOT NULL REFERENCES invoices(id) ON DELETE CASCADE,
      product_id INTEGER NOT NULL REFERENCES products(id),
      product_name TEXT NOT NULL,
      sku TEXT NOT NULL,
      hsn_code TEXT DEFAULT 'N/A',
      quantity INTEGER NOT NULL CHECK(quantity > 0),
      purchase_price INTEGER NOT NULL,
      selling_price INTEGER NOT NULL,
      gst_rate INTEGER NOT NULL,
      item_subtotal INTEGER NOT NULL,
      item_gst INTEGER NOT NULL,
      item_total INTEGER NOT NULL,
      default_selling_price INTEGER DEFAULT 0,
      is_price_overridden INTEGER DEFAULT 0,
      price_override_reason TEXT,
      cgst INTEGER DEFAULT 0,
      sgst INTEGER DEFAULT 0,
      igst INTEGER DEFAULT 0
    );

    CREATE TABLE IF NOT EXISTS commissions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      invoice_id INTEGER NOT NULL REFERENCES invoices(id) ON DELETE CASCADE,
      user_id INTEGER NOT NULL REFERENCES users(id),
      generation_level INTEGER NOT NULL,
      percentage INTEGER NOT NULL,
      amount INTEGER NOT NULL,
      created_at TEXT DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS payouts (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL REFERENCES users(id),
      requested_amount INTEGER NOT NULL,
      service_fee INTEGER NOT NULL DEFAULT 500,
      net_transfer_amount INTEGER NOT NULL,
      payout_method TEXT NOT NULL DEFAULT 'UPI',
      payout_address TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'PENDING',
      transaction_ref TEXT,
      created_at TEXT DEFAULT (datetime('now')),
      processed_at TEXT
    );

    CREATE TABLE IF NOT EXISTS staff_users (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      username TEXT UNIQUE NOT NULL,
      name TEXT NOT NULL,
      role TEXT NOT NULL DEFAULT 'STAFF',
      pin_hash TEXT NOT NULL,
      salt TEXT NOT NULL,
      must_change_pin INTEGER NOT NULL DEFAULT 0,
      is_active INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS expenses (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      expense_uid TEXT UNIQUE NOT NULL,
      date_time TEXT NOT NULL DEFAULT (datetime('now')),
      expense_date TEXT DEFAULT (date('now')),
      created_by INTEGER,
      created_by_staff_id TEXT NOT NULL DEFAULT 'SYSTEM',
      created_by_name TEXT NOT NULL DEFAULT 'System Staff',
      category TEXT NOT NULL,
      description TEXT,
      amount_paise INTEGER NOT NULL CHECK(amount_paise > 0),
      payment_mode TEXT NOT NULL DEFAULT 'CASH',
      classification TEXT NOT NULL DEFAULT 'OPERATING_EXPENSE',
      status TEXT NOT NULL DEFAULT 'PENDING',
      approved_by INTEGER,
      approved_by_staff_id TEXT,
      approved_by_name TEXT,
      approved_at TEXT,
      rejection_reason TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS cash_closings (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      closing_date TEXT NOT NULL,
      shift_date TEXT,
      opened_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')),
      closed_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')),
      opening_balance INTEGER NOT NULL DEFAULT 0,
      opening_balance_paise INTEGER NOT NULL DEFAULT 0,
      cash_sales INTEGER NOT NULL DEFAULT 0,
      cash_payments_received INTEGER NOT NULL DEFAULT 0,
      cash_refunds INTEGER NOT NULL DEFAULT 0,
      cash_expenses_paid INTEGER NOT NULL DEFAULT 0,
      other_cash_withdrawals INTEGER NOT NULL DEFAULT 0,
      expected_closing_balance INTEGER NOT NULL DEFAULT 0,
      expected_closing_balance_paise INTEGER NOT NULL DEFAULT 0,
      actual_closing_balance INTEGER NOT NULL DEFAULT 0,
      actual_closing_balance_paise INTEGER NOT NULL DEFAULT 0,
      closing_balance_paise INTEGER NOT NULL DEFAULT 0,
      discrepancy INTEGER NOT NULL DEFAULT 0,
      notes TEXT,
      closed_by INTEGER,
      closed_by_name TEXT,
      status TEXT NOT NULL DEFAULT 'CLOSED',
      next_day_date TEXT,
      next_day_opening_balance INTEGER,
      overnight_cash_taken_out_paise INTEGER DEFAULT 0,
      audit_trail TEXT DEFAULT '[]',
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS stock_movements (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      product_id INTEGER NOT NULL,
      product_name TEXT NOT NULL,
      movement_type TEXT NOT NULL,
      quantity_changed INTEGER NOT NULL,
      previous_stock INTEGER NOT NULL,
      new_stock INTEGER NOT NULL,
      purchase_price INTEGER DEFAULT 0,
      supplier_name TEXT,
      notes TEXT,
      created_by INTEGER,
      created_by_name TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS accounting_adjustments (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      adjustment_uid TEXT NOT NULL UNIQUE,
      entry_date TEXT NOT NULL,
      entry_type TEXT NOT NULL,
      category TEXT NOT NULL,
      amount_paise INTEGER NOT NULL,
      reference_no TEXT,
      description TEXT NOT NULL,
      reason TEXT NOT NULL,
      created_by_staff_id TEXT NOT NULL,
      created_by_name TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS _schema_migrations (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      migration_name TEXT UNIQUE NOT NULL,
      applied_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS product_audit_history (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      product_id INTEGER NOT NULL REFERENCES products(id) ON DELETE CASCADE,
      admin_id INTEGER,
      admin_name TEXT,
      admin_username TEXT,
      changed_fields TEXT NOT NULL,
      previous_values TEXT NOT NULL,
      new_values TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE UNIQUE INDEX IF NOT EXISTS idx_products_sku_active ON products(sku) WHERE is_deleted = 0;
  `);

  const countRow = db.prepare('SELECT COUNT(*) AS cnt FROM products').get();
  if (!countRow || countRow.cnt === 0) {
    seedDemoRetailData(db);
  }

  ensureDemoLocalStores();
  initialized = true;
}

function seedDemoRetailData(db) {
  console.log('🌱 [LocalDemoDB] Seeding realistic retail demo data (products, customers, invoices, Khata dues, expenses)...');

  const todayIso = new Date().toISOString();
  const todayDate = todayIso.slice(0, 10);
  const yesterdayDate = new Date(Date.now() - 86400000).toISOString().slice(0, 10);
  const twoDaysAgoIso = new Date(Date.now() - 2 * 86400000).toISOString();

  // 1. Customers
  const insertUser = db.prepare(`INSERT INTO users (name, mobile, sponsor_id, created_at) VALUES (?, ?, ?, ?)`);
  insertUser.run('Walk-In Retail Customer', '9999999999', null, twoDaysAgoIso);
  insertUser.run('Rajesh Sharma', '9876543210', null, twoDaysAgoIso);
  insertUser.run('Priya Nair', '9845011223', null, twoDaysAgoIso);
  insertUser.run('Arun Verma', '9739001122', null, twoDaysAgoIso);
  insertUser.run('Meena Krishnan', '9900112233', null, todayIso);

  // 2. Retail Products (including multi-pack variants & custom units)
  const insertProd = db.prepare(`
    INSERT INTO products (
      name, sku, company_name, chemical_name, category, description,
      hsn_code, mfg_date, exp_date, pack_size, measurement_unit,
      stock, purchase_price, mrp, selling_price, gst_rate, gst_mode, is_deleted
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0)
  `);

  const demoProducts = [
    ['Royal Basmati Rice', 'SKU-RICE-1KG', 'India Gate', 'Aged Basmati', 'Grains & Staples', 'Long grain aged basmati rice', '1006', '2026-06', '2027-06', 1, 'KG', 45, 9500, 14000, 12500, 5, 'INCLUSIVE'],
    ['Royal Basmati Rice', 'SKU-RICE-5KG', 'India Gate', 'Aged Basmati', 'Grains & Staples', 'Family pack long grain basmati', '1006', '2026-06', '2027-06', 5, 'KG', 22, 45000, 65000, 59000, 5, 'INCLUSIVE'],
    ['Organic Mustard Oil', 'SKU-OIL-500ML', 'Fortune', 'Kachi Ghani', 'Oils & Ghee', 'Cold pressed mustard oil', '1514', '2026-08', '2027-08', 0.5, 'L', 30, 8800, 13000, 11500, 5, 'INCLUSIVE'],
    ['Organic Mustard Oil', 'SKU-OIL-1L', 'Fortune', 'Kachi Ghani', 'Oils & Ghee', 'Cold pressed mustard oil bottle', '1514', '2026-08', '2027-08', 1, 'L', 18, 17000, 25000, 22000, 5, 'INCLUSIVE'],
    ['Aashirvaad Whole Wheat Atta', 'SKU-ATTA-5KG', 'ITC', 'Whole Wheat', 'Grains & Staples', 'Chakki fresh whole wheat flour', '1101', '2026-09', '2027-02', 5, 'KG', 28, 21000, 29500, 26500, 0, 'INCLUSIVE'],
    ['Tata Salt Iodized', 'SKU-SALT-1KG', 'Tata Consumer', 'Vacuum Evaporated Salt', 'Spices & Essentials', 'Iodized cooking salt', '2501', '2026-07', '2028-07', 1, 'KG', 80, 2000, 2800, 2600, 0, 'INCLUSIVE'],
    ['Brooke Bond Red Label Tea', 'SKU-TEA-250G', 'HUL', 'Assam CTC Leaf', 'Beverages', 'Rich aroma tea blend', '0902', '2026-08', '2027-08', 250, 'G', 34, 11000, 16000, 14500, 5, 'INCLUSIVE'],
    ['Amul Pure Cow Ghee', 'SKU-GHEE-500ML', 'Amul', 'Clarified Butter', 'Oils & Ghee', 'Pure cow ghee pouch', '0405', '2026-09', '2027-06', 500, 'ML', 15, 27500, 36000, 33500, 12, 'INCLUSIVE'],
    ['Paracetamol 500mg Strip', 'SKU-PARA-10', 'Cipla', 'Acetaminophen 500mg', 'Pharmacy & OTC', '10-tablet blister strip', '3004', '2026-05', '2028-05', 10, 'STRIP', 60, 1200, 2500, 2000, 12, 'INCLUSIVE'],
    ['Cold Pressed Coconut Oil', 'SKU-COCO-500ML', 'Parachute', 'Virgin Coconut', 'Oils & Ghee', 'Unrefined edible coconut oil', '1513', '2026-07', '2027-07', 500, 'ML', 8, 14500, 21000, 19000, 5, 'INCLUSIVE'],
    ['Refined Sunflower Oil Can', 'SKU-SUN-15KG', 'Sundrop', 'Refined Sunflower', 'Oils & Ghee', 'Commercial 15 KG bulk tin', '1512', '2026-08', '2027-08', 15, 'KG', 6, 185000, 240000, 215000, 5, 'INCLUSIVE'],
    ['Arabica Filter Coffee', 'SKU-COFFEE-170G', 'Narasus', '80:20 Coffee Chicory', 'Beverages', 'South Indian filter coffee', '0901', '2026-10', '2027-10', 170, 'G', 25, 13500, 19900, 17500, 18, 'INCLUSIVE']
  ];
  for (const p of demoProducts) {
    insertProd.run(...p);
  }

  // 3. Seed Invoices (Today + Yesterday so Dashboard, GST, Profit & Loss, Khata FIFO work right away)
  const insertInv = db.prepare(`
    INSERT INTO invoices (
      invoice_no, user_id, subtotal, gst_total, discount_amount, final_total,
      net_profit, dividend_pool, payment_status, amount_paid, balance_due,
      commission_paid, client_txn_id, place_of_supply, cgst_total, sgst_total, igst_total, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?, 0, ?, 'INTRA_STATE', ?, ?, 0, ?)
  `);
  const insertItem = db.prepare(`
    INSERT INTO invoice_items (
      invoice_id, product_id, product_name, sku, hsn_code, quantity,
      purchase_price, selling_price, gst_rate, item_subtotal, item_gst, item_total,
      default_selling_price, is_price_overridden, cgst, sgst, igst
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, 0)
  `);
  const insertPayment = db.prepare(`
    INSERT INTO invoice_payments (invoice_id, user_id, amount_received, payment_note, payment_date)
    VALUES (?, ?, ?, ?, ?)
  `);

  const yyyymmdd = todayDate.replace(/-/g, '');
  const yestYyyymmdd = yesterdayDate.replace(/-/g, '');

  // Invoice 1 (Yesterday - Arun Verma - UNPAID Khata ₹590.00)
  const inv1 = insertInv.run(
    `INV-${yestYyyymmdd}-0001`, 4, 56190, 2810, 0, 59000, 11190,
    'UNPAID', 0, 59000, 'demo-seed-txn-001', 1405, 1405, `${yesterdayDate}T11:20:00.000Z`
  ).lastInsertRowid;
  insertItem.run(inv1, 2, 'Royal Basmati Rice - 5 KG', 'SKU-RICE-5KG', '1006', 1, 45000, 59000, 5, 56190, 2810, 59000, 59000, 1405, 1405);

  // Invoice 2 (Yesterday - Priya Nair - PAID ₹555.00)
  const inv2 = insertInv.run(
    `INV-${yestYyyymmdd}-0002`, 3, 50869, 4631, 0, 55500, 12369,
    'PAID', 55500, 0, 'demo-seed-txn-002', 2315, 2316, `${yesterdayDate}T16:45:00.000Z`
  ).lastInsertRowid;
  insertItem.run(inv2, 8, 'Amul Pure Cow Ghee - 500 ML', 'SKU-GHEE-500ML', '0405', 1, 27500, 33500, 12, 29911, 3589, 33500, 33500, 1794, 1795);
  insertItem.run(inv2, 4, 'Organic Mustard Oil - 1 L', 'SKU-OIL-1L', '1514', 1, 17000, 22000, 5, 20952, 1048, 22000, 22000, 524, 524);
  insertPayment.run(inv2, 3, 55500, '[TXN:demo-seed-txn-002] Initial Checkout Payment', `${yesterdayDate}T16:45:00.000Z`);

  // Invoice 3 (Today - Rajesh Sharma - PARTIAL Khata: ₹660 total, ₹340 paid, ₹320 due)
  const inv3 = insertInv.run(
    `INV-${yyyymmdd}-0001`, 2, 62857, 3143, 0, 66000, 13857,
    'PARTIAL', 34000, 32000, 'demo-seed-txn-003', 1571, 1572, `${todayDate}T04:30:00.000Z`
  ).lastInsertRowid;
  insertItem.run(inv3, 1, 'Royal Basmati Rice - 1 KG', 'SKU-RICE-1KG', '1006', 2, 9500, 12500, 5, 23810, 1190, 25000, 12500, 595, 595);
  insertItem.run(inv3, 5, 'Aashirvaad Whole Wheat Atta - 5 KG', 'SKU-ATTA-5KG', '1101', 1, 21000, 26500, 0, 26500, 0, 26500, 26500, 0, 0);
  insertItem.run(inv3, 7, 'Brooke Bond Red Label Tea - 250 G', 'SKU-TEA-250G', '0902', 1, 11000, 14500, 5, 13810, 690, 14500, 14500, 345, 345);
  insertPayment.run(inv3, 2, 34000, '[TXN:demo-seed-txn-003] Initial Checkout Payment', `${todayDate}T04:30:00.000Z`);

  // Invoice 4 (Today - Walk-In Retail Customer - PAID ₹221.00)
  const inv4 = insertInv.run(
    `INV-${yyyymmdd}-0002`, 1, 19431, 2669, 0, 22100, 3931,
    'PAID', 22100, 0, 'demo-seed-txn-004', 1334, 1335, `${todayDate}T05:45:00.000Z`
  ).lastInsertRowid;
  insertItem.run(inv4, 12, 'Arabica Filter Coffee - 170 G', 'SKU-COFFEE-170G', '0901', 1, 13500, 17500, 18, 14831, 2669, 17500, 17500, 1334, 1335);
  insertItem.run(inv4, 6, 'Tata Salt Iodized - 1 KG', 'SKU-SALT-1KG', '2501', 1, 2000, 2600, 0, 2600, 0, 2600, 2600, 0, 0);
  insertItem.run(inv4, 9, 'Paracetamol 500mg Strip - 10 STRIP', 'SKU-PARA-10', '3004', 1, 1200, 2000, 12, 1786, 214, 2000, 2000, 107, 107);
  insertPayment.run(inv4, 1, 22100, '[TXN:demo-seed-txn-004] Initial Checkout Payment', `${todayDate}T05:45:00.000Z`);

  // Invoice 5 (Today - Arun Verma - UNPAID Khata ₹190.00)
  const inv5 = insertInv.run(
    `INV-${yyyymmdd}-0003`, 4, 18095, 905, 0, 19000, 3595,
    'UNPAID', 0, 19000, 'demo-seed-txn-005', 452, 453, `${todayDate}T06:15:00.000Z`
  ).lastInsertRowid;
  insertItem.run(inv5, 10, 'Cold Pressed Coconut Oil - 500 ML', 'SKU-COCO-500ML', '1513', 1, 14500, 19000, 5, 18095, 905, 19000, 19000, 452, 453);

  // 4. Expenses
  db.prepare(`
    INSERT INTO expenses (
      expense_uid, date_time, expense_date, created_by, created_by_staff_id, created_by_name,
      category, description, amount_paise, payment_mode, classification, status, approved_by_name, approved_at
    ) VALUES (?, ?, ?, 2, '2', 'Cashier Terminal', ?, ?, ?, ?, 'OPERATING_EXPENSE', ?, ?, ?)
  `).run('EXP-DEMO-001', `${todayDate}T05:00:00.000Z`, todayDate, 'Shop Supplies', 'Thermal paper rolls & carry bags', 25000, 'CASH', 'APPROVED', 'Store Administrator', `${todayDate}T05:10:00.000Z`);

  db.prepare(`
    INSERT INTO expenses (
      expense_uid, date_time, expense_date, created_by, created_by_staff_id, created_by_name,
      category, description, amount_paise, payment_mode, classification, status
    ) VALUES (?, ?, ?, 2, '2', 'Cashier Terminal', ?, ?, ?, ?, 'OPERATING_EXPENSE', 'PENDING')
  `).run('EXP-DEMO-002', `${todayDate}T06:30:00.000Z`, todayDate, 'Cleaning', 'Store floor disinfectant & sanitizer', 15000, 'CASH');

  // 5. Accounting Adjustments
  db.prepare(`
    INSERT INTO accounting_adjustments (
      adjustment_uid, entry_date, entry_type, category, amount_paise,
      reference_no, description, reason, created_by_staff_id, created_by_name
    ) VALUES (?, ?, 'INCOMING', 'CASH_INFLOW', 200000, 'FLOAT-001', 'Morning till coin & small notes float', 'Standard daily opening register cash float', '1', 'Store Administrator')
  `).run('ADJ-DEMO-001', todayDate);

  // 6. Stock Movements
  const insertMove = db.prepare(`
    INSERT INTO stock_movements (
      product_id, product_name, movement_type, quantity_changed, previous_stock, new_stock, purchase_price, notes, created_by_name
    ) VALUES (?, ?, 'ADDITION', ?, 0, ?, ?, 'Initial Opening Inventory Seed', 'Store Administrator')
  `);
  insertMove.run(1, 'Royal Basmati Rice', 45, 45, 9500);
  insertMove.run(2, 'Royal Basmati Rice', 22, 22, 45000);
  insertMove.run(8, 'Amul Pure Cow Ghee', 15, 15, 27500);

  // 7. Staff Users (PINs: admin=1976, cashier=8492)
  const hashPin = (pin) => {
    const salt = crypto.randomBytes(16).toString('hex');
    const hash = crypto.pbkdf2Sync(String(pin), salt, 10000, 64, 'sha512').toString('hex');
    return { salt, hash };
  };
  const adminCreds = hashPin('1976');
  const cashierCreds = hashPin('8492');
  const insertStaff = db.prepare(`
    INSERT INTO staff_users (username, name, role, pin_hash, salt, must_change_pin, is_active)
    VALUES (?, ?, ?, ?, ?, 0, 1)
  `);
  insertStaff.run('admin', 'Store Administrator', 'ADMIN', adminCreds.hash, adminCreds.salt);
  insertStaff.run('cashier', 'Cashier Terminal', 'CASHIER', cashierCreds.hash, cashierCreds.salt);
}

/**
 * Seeds companion local JSON stores in getDataDir() if missing (for Cash Closing, Expenses, Stock Movements)
 * so cashClosingService, expenseService, and accountingService have matching initial demo records.
 */
function ensureDemoLocalStores() {
  const dataDir = getDataDir();
  const todayDate = new Date().toISOString().slice(0, 10);

  try {
    const cfgPath = getConfigPath();
    if (!fs.existsSync(cfgPath)) {
      const rootTemplate = path.join(__dirname, '..', 'config.json');
      if (fs.existsSync(rootTemplate)) {
        fs.copyFileSync(rootTemplate, cfgPath);
      } else {
        fs.writeFileSync(cfgPath, JSON.stringify({
          shopName: 'ONAM Retail Mart',
          ownerName: 'Store Administrator',
          phoneNumber: '9876500000',
          isSetupComplete: true,
          customise: { MLM_FEATURE_ENABLED: false, CUSTOMER_NETWORK_ENABLED: false }
        }, null, 2), 'utf8');
      }
    }
  } catch (_) {}

  try {
    const ccPath = path.join(dataDir, 'cash_closings_store.json');
    if (!fs.existsSync(ccPath)) {
      fs.writeFileSync(ccPath, JSON.stringify({
        nextId: 2,
        shifts: [{
          shift_date: todayDate,
          opened_at: `${todayDate}T03:30:00.000Z`,
          opening_balance: 200000,
          staff_name: 'Cashier Terminal',
          notes: 'Morning opening register float'
        }],
        closings: []
      }, null, 2), 'utf8');
    }
  } catch (_) {}

  try {
    const expPath = path.join(dataDir, 'expenses_store.json');
    if (!fs.existsSync(expPath)) {
      fs.writeFileSync(expPath, JSON.stringify({
        nextId: 3,
        expenses: [
          {
            id: 1,
            expense_uid: 'EXP-DEMO-001',
            date_time: `${todayDate}T05:00:00.000Z`,
            expense_date: `${todayDate}T05:00:00.000Z`,
            created_by: 2,
            created_by_staff_id: '2',
            created_by_name: 'Cashier Terminal',
            category: 'Shop Supplies',
            description: 'Thermal paper rolls & carry bags',
            amount: 25000,
            amount_paise: 25000,
            payment_method: 'CASH',
            payment_mode: 'CASH',
            classification: 'OPERATING_EXPENSE',
            outflow_classification: 'OPERATING_EXPENSE',
            status: 'APPROVED',
            approved_by_name: 'Store Administrator',
            approved_at: `${todayDate}T05:10:00.000Z`
          },
          {
            id: 2,
            expense_uid: 'EXP-DEMO-002',
            date_time: `${todayDate}T06:30:00.000Z`,
            expense_date: `${todayDate}T06:30:00.000Z`,
            created_by: 2,
            created_by_staff_id: '2',
            created_by_name: 'Cashier Terminal',
            category: 'Cleaning',
            description: 'Store floor disinfectant & sanitizer',
            amount: 15000,
            amount_paise: 15000,
            payment_method: 'CASH',
            payment_mode: 'CASH',
            classification: 'OPERATING_EXPENSE',
            outflow_classification: 'OPERATING_EXPENSE',
            status: 'PENDING'
          }
        ]
      }, null, 2), 'utf8');
    }
  } catch (_) {}
}

async function query(text, params = []) {
  initDemoSchemaAndSeed();
  const db = getSqliteInstance();
  const trimmed = String(text || '').trim();
  const upper = trimmed.toUpperCase();

  // Transaction control statements
  if (upper === 'BEGIN' || upper === 'BEGIN TRANSACTION') {
    if (!inTransaction) {
      db.exec('BEGIN TRANSACTION');
      inTransaction = true;
    }
    return { rows: [], rowCount: 0 };
  }
  if (upper === 'COMMIT') {
    if (inTransaction) {
      db.exec('COMMIT');
      inTransaction = false;
    }
    return { rows: [], rowCount: 0 };
  }
  if (upper === 'ROLLBACK') {
    if (inTransaction) {
      try { db.exec('ROLLBACK'); } catch (_) {}
      inTransaction = false;
    }
    return { rows: [], rowCount: 0 };
  }

  // Postgres metadata & health compatibility
  if (/^SELECT\s+1\b/i.test(trimmed)) {
    return { rows: [{ '?column?': 1 }], rowCount: 1 };
  }
  if (/pg_database_size\s*\(/i.test(trimmed)) {
    let usedBytes = 65536;
    try {
      const dbPath = getDemoDbPath();
      if (dbPath !== ':memory:' && fs.existsSync(dbPath)) {
        usedBytes = fs.statSync(dbPath).size;
      }
    } catch (_) {}
    return { rows: [{ used_bytes: usedBytes }], rowCount: 1 };
  }
  if (/SELECT\s+current_database\s*\(\)/i.test(trimmed)) {
    return { rows: [{ current_database: 'onam_local_demo', current_user: 'onam_demo' }], rowCount: 1 };
  }
  if (/SELECT\s+pg_try_advisory_lock/i.test(trimmed)) {
    return { rows: [{ acquired: true }], rowCount: 1 };
  }
  if (/SELECT\s+pg_advisory_unlock|SELECT\s+setval/i.test(trimmed)) {
    return { rows: [{ ok: 1 }], rowCount: 1 };
  }

  const { sql, params: bound } = translateSqlAndParams(trimmed, params);
  const stmt = db.prepare(sql);

  const returnsRows =
    /^\s*(SELECT|WITH|PRAGMA)\b/i.test(sql) ||
    /\bRETURNING\b/i.test(sql);

  if (returnsRows) {
    const rawRows = stmt.all(...bound);
    const rows = rawRows.map(normalizeRow);
    return { rows, rowCount: rows.length };
  }

  const info = stmt.run(...bound);
  return {
    rows: [],
    rowCount: Number(info.changes || 0),
    lastInsertRowid: info.lastInsertRowid
  };
}

async function getClient() {
  initDemoSchemaAndSeed();
  return {
    query: (text, params) => query(text, params),
    release: () => {}
  };
}

module.exports = {
  query,
  getClient,
  initDemoSchemaAndSeed,
  translateSqlAndParams
};
