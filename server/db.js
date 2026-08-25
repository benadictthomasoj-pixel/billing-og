const path = require('path');
const dbPath = path.join(__dirname, '..', 'pos_store.db');

let db;

try {
  const Database = require('better-sqlite3');
  db = new Database(dbPath);
  db.pragma('journal_mode = WAL');
  db.pragma('foreign_keys = ON');
} catch (e) {
  // Use Node.js built-in zero-dependency SQLite engine (Node 22+)
  const { DatabaseSync } = require('node:sqlite');
  db = new DatabaseSync(dbPath);
  db.exec('PRAGMA journal_mode = WAL;');
  db.exec('PRAGMA foreign_keys = ON;');

  // Attach db.transaction wrapper compatible with better-sqlite3
  db.transaction = function (fn) {
    return function (...args) {
      db.exec('BEGIN IMMEDIATE;');
      try {
        const result = fn(...args);
        db.exec('COMMIT;');
        return result;
      } catch (err) {
        try { db.exec('ROLLBACK;'); } catch (rbErr) {}
        throw err;
      }
    };
  };
}

function initDatabase() {
  // 1. users table
  db.exec(`
    CREATE TABLE IF NOT EXISTS users (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      mobile TEXT UNIQUE NOT NULL,
      sponsor_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
      wallet_balance INTEGER NOT NULL DEFAULT 0,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP
    );
  `);

  // 2. products table
  db.exec(`
    CREATE TABLE IF NOT EXISTS products (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      sku TEXT UNIQUE NOT NULL,
      company_name TEXT,
      chemical_name TEXT,
      hsn_code TEXT,
      mfg_date TEXT,
      exp_date TEXT,
      measurement_unit TEXT DEFAULT 'PCS',
      stock INTEGER NOT NULL DEFAULT 0 CHECK(stock >= 0),
      purchase_price INTEGER NOT NULL, -- in paise
      mrp INTEGER NOT NULL,            -- in paise
      selling_price INTEGER NOT NULL,  -- in paise
      gst_rate INTEGER NOT NULL DEFAULT 0, -- percentage (0, 5, 12, 18, 28)
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP
    );
  `);

  // Migrations for products table
  const productCols = [
    { name: 'company_name', def: 'TEXT' },
    { name: 'chemical_name', def: 'TEXT' },
    { name: 'hsn_code', def: 'TEXT' },
    { name: 'mfg_date', def: 'TEXT' },
    { name: 'exp_date', def: 'TEXT' },
    { name: 'measurement_unit', def: "TEXT DEFAULT 'PCS'" }
  ];

  for (const col of productCols) {
    try {
      db.exec(`ALTER TABLE products ADD COLUMN ${col.name} ${col.def};`);
    } catch (e) {
      // Column already exists
    }
  }

  // Populate standard sample HSN codes for seeded products
  try {
    const hsnMapping = [
      { sku: '890103000101', hsn: '10063020', company: 'Daawat Foods', unit: 'KG' },
      { sku: '890103000102', hsn: '15121110', company: 'Fortune', unit: 'Litre' },
      { sku: '890103000103', hsn: '33061020', company: 'Colgate-Palmolive', unit: 'PCS' },
      { sku: '890103000104', hsn: '34022010', company: 'Surf Excel', unit: 'KG' },
      { sku: '890103000105', hsn: '09021020', company: 'Tata Tea', unit: 'Box' },
      { sku: '890103000106', hsn: '18063200', company: 'Cadbury', unit: 'PCS' },
      { sku: '890103000107', hsn: '11010000', company: 'ITC Limited', unit: 'Bag' },
      { sku: '890103000108', hsn: '25010010', company: 'Tata Consumer', unit: 'KG' }
    ];

    for (const m of hsnMapping) {
      db.prepare(`
        UPDATE products 
        SET hsn_code = COALESCE(NULLIF(hsn_code, ''), ?),
            company_name = COALESCE(NULLIF(company_name, ''), ?),
            measurement_unit = COALESCE(NULLIF(measurement_unit, ''), ?)
        WHERE sku = ?
      `).run(m.hsn, m.company, m.unit, m.sku);
    }
  } catch (e) {
    // Ignore
  }

  // 3. invoices table
  db.exec(`
    CREATE TABLE IF NOT EXISTS invoices (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      invoice_no TEXT UNIQUE NOT NULL,
      user_id INTEGER REFERENCES users(id),
      subtotal INTEGER NOT NULL,       -- in paise
      gst_total INTEGER NOT NULL,      -- in paise
      discount_amount INTEGER NOT NULL DEFAULT 0, -- in paise
      final_total INTEGER NOT NULL,    -- in paise (subtotal + gst_total - discount_amount - wallet_deducted)
      wallet_deducted INTEGER NOT NULL DEFAULT 0, -- in paise
      net_profit INTEGER NOT NULL,     -- in paise
      dividend_pool INTEGER NOT NULL,  -- in paise (net_profit * 0.35)
      payment_status TEXT NOT NULL DEFAULT 'PAID', -- 'PAID', 'PARTIAL', 'UNPAID'
      amount_paid INTEGER NOT NULL DEFAULT 0,      -- in paise
      balance_due INTEGER NOT NULL DEFAULT 0,      -- in paise
      commission_paid INTEGER NOT NULL DEFAULT 1,  -- 1 if MLM commissions distributed, 0 if delayed
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP
    );
  `);

  // Migration for existing databases
  const invoiceCols = [
    { name: 'discount_amount', def: "INTEGER NOT NULL DEFAULT 0" },
    { name: 'payment_status', def: "TEXT NOT NULL DEFAULT 'PAID'" },
    { name: 'amount_paid', def: "INTEGER NOT NULL DEFAULT 0" },
    { name: 'balance_due', def: "INTEGER NOT NULL DEFAULT 0" },
    { name: 'commission_paid', def: "INTEGER NOT NULL DEFAULT 1" }
  ];
  for (const col of invoiceCols) {
    try {
      db.exec(`ALTER TABLE invoices ADD COLUMN ${col.name} ${col.def};`);
    } catch (e) {
      // Column already exists
    }
  }

  // Ensure legacy paid invoices have amount_paid set to final_total
  try {
    db.exec(`UPDATE invoices SET amount_paid = final_total WHERE payment_status = 'PAID' AND amount_paid = 0;`);
  } catch (e) {
    // Ignore
  }

  // 4. invoice_payments table (Ledger for installments and collections)
  db.exec(`
    CREATE TABLE IF NOT EXISTS invoice_payments (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      invoice_id INTEGER NOT NULL REFERENCES invoices(id) ON DELETE CASCADE,
      user_id INTEGER NOT NULL REFERENCES users(id),
      amount_received INTEGER NOT NULL, -- in paise
      payment_note TEXT,
      payment_date DATETIME DEFAULT CURRENT_TIMESTAMP
    );
  `);

  // 4. invoice_items table
  db.exec(`
    CREATE TABLE IF NOT EXISTS invoice_items (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      invoice_id INTEGER NOT NULL REFERENCES invoices(id) ON DELETE CASCADE,
      product_id INTEGER NOT NULL REFERENCES products(id),
      product_name TEXT NOT NULL,
      sku TEXT NOT NULL,
      quantity INTEGER NOT NULL CHECK(quantity > 0),
      purchase_price INTEGER NOT NULL, -- in paise
      selling_price INTEGER NOT NULL,  -- in paise
      gst_rate INTEGER NOT NULL,       -- percentage
      item_subtotal INTEGER NOT NULL,  -- selling_price * quantity (in paise)
      item_gst INTEGER NOT NULL,       -- in paise
      item_total INTEGER NOT NULL      -- in paise
    );
  `);

  // 5. commissions table
  db.exec(`
    CREATE TABLE IF NOT EXISTS commissions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      invoice_id INTEGER NOT NULL REFERENCES invoices(id) ON DELETE CASCADE,
      user_id INTEGER NOT NULL REFERENCES users(id),
      generation_level INTEGER NOT NULL, -- 0 = Self (Customer), 1 = Gen 1, ..., 5 = Gen 5
      percentage INTEGER NOT NULL,       -- e.g., 30 for 30%, 20 for 20%, 10 for 10%
      amount INTEGER NOT NULL,           -- in paise
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP
    );
  `);

  // 6. payouts table (Bank/UPI Withdrawals)
  db.exec(`
    CREATE TABLE IF NOT EXISTS payouts (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL REFERENCES users(id),
      requested_amount INTEGER NOT NULL, -- in paise
      service_fee INTEGER NOT NULL DEFAULT 500, -- in paise (₹5 fixed)
      net_transfer_amount INTEGER NOT NULL, -- in paise (requested_amount - service_fee)
      payout_method TEXT NOT NULL DEFAULT 'UPI',
      payout_address TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'PENDING', -- 'PENDING', 'COMPLETED', 'REJECTED'
      transaction_ref TEXT,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      processed_at DATETIME
    );
  `);

  seedInitialData();
}

function seedInitialData() {
  const userCount = db.prepare('SELECT COUNT(*) as count FROM users').get().count;
  if (userCount === 0) {
    const insertUser = db.prepare(`
      INSERT INTO users (name, mobile, sponsor_id, wallet_balance)
      VALUES (?, ?, ?, ?)
    `);

    // Create a 5-generation sponsor tree for demo
    const u1 = insertUser.run('Suresh Sharma (Root)', '9876543210', null, 50000);
    const u2 = insertUser.run('Vikram Patel (Gen 4)', '9876543211', Number(u1.lastInsertRowid), 35000);
    const u3 = insertUser.run('Anita Roy (Gen 3)', '9876543212', Number(u2.lastInsertRowid), 20000);
    const u4 = insertUser.run('Rahul Verma (Gen 2)', '9876543213', Number(u3.lastInsertRowid), 15000);
    const u5 = insertUser.run('Priya Singh (Gen 1)', '9876543214', Number(u4.lastInsertRowid), 10000);
    insertUser.run('Arun Kumar (Shopper)', '9876543215', Number(u5.lastInsertRowid), 25000);
    insertUser.run('Deepak Mehta (Direct)', '9123456789', Number(u1.lastInsertRowid), 0);
  }

  const productCount = db.prepare('SELECT COUNT(*) as count FROM products').get().count;
  if (productCount === 0) {
    const insertProduct = db.prepare(`
      INSERT INTO products (name, sku, stock, purchase_price, mrp, selling_price, gst_rate)
      VALUES (?, ?, ?, ?, ?, ?, ?)
    `);

    insertProduct.run('Basmati Rice Premium 1kg', '890103000101', 50, 8000, 14000, 12000, 5);
    insertProduct.run('Organic Sunflower Oil 1L', '890103000102', 40, 11000, 18000, 16000, 5);
    insertProduct.run('Colgate MaxFresh Toothpaste 150g', '890103000103', 100, 6500, 11000, 9500, 18);
    insertProduct.run('Detergent Powder Ultra 1kg', '890103000104', 35, 12000, 22000, 19000, 18);
    insertProduct.run('Green Tea Classic 25 Bags', '890103000105', 60, 9000, 16000, 14000, 12);
    insertProduct.run('Cadbury Dairy Milk Silk 150g', '890103000106', 80, 11000, 18000, 16500, 18);
    insertProduct.run('Aashirvaad Whole Wheat Atta 5kg', '890103000107', 25, 19000, 29000, 26000, 5);
    insertProduct.run('Tata Salt Iodized 1kg', '890103000108', 120, 1800, 2800, 2500, 0);
  }
}

initDatabase();

module.exports = db;
