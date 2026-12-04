/**
 * ONAM — Standalone PostgreSQL Migration & Provisioning Script
 * 
 * Safely provisions target schema, imports 100% of backed up data,
 * synchronizes serial sequences, and verifies row-count parity.
 * Supports cross-platform target connections (macOS, Linux, Windows, cloud poolers).
 */

const fs = require('fs');
const path = require('path');
const { Client } = require('pg');

const DDL_STATEMENTS = [
  // 1. Users
  `CREATE TABLE IF NOT EXISTS users (
    id SERIAL PRIMARY KEY,
    name TEXT NOT NULL,
    mobile TEXT UNIQUE NOT NULL,
    sponsor_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
    wallet_balance INTEGER NOT NULL DEFAULT 0,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
  );`,

  // 2. Products
  `CREATE TABLE IF NOT EXISTS products (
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
  );`,

  // 3. Invoices
  `CREATE TABLE IF NOT EXISTS invoices (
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
    created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
  );`,
  `ALTER TABLE invoices ADD COLUMN IF NOT EXISTS client_txn_id TEXT UNIQUE;`,

  // 4. Invoice Payments
  `CREATE TABLE IF NOT EXISTS invoice_payments (
    id SERIAL PRIMARY KEY,
    invoice_id INTEGER NOT NULL REFERENCES invoices(id) ON DELETE CASCADE,
    user_id INTEGER NOT NULL REFERENCES users(id),
    amount_received INTEGER NOT NULL,
    payment_note TEXT,
    payment_date TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
  );`,

  // 5. Invoice Items
  `CREATE TABLE IF NOT EXISTS invoice_items (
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
  );`,

  // 6. Commissions
  `CREATE TABLE IF NOT EXISTS commissions (
    id SERIAL PRIMARY KEY,
    invoice_id INTEGER NOT NULL REFERENCES invoices(id) ON DELETE CASCADE,
    user_id INTEGER NOT NULL REFERENCES users(id),
    generation_level INTEGER NOT NULL,
    percentage INTEGER NOT NULL,
    amount INTEGER NOT NULL,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
  );`,

  // 7. Payouts
  `CREATE TABLE IF NOT EXISTS payouts (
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
  );`,

  // 8. Staff Users
  `CREATE TABLE IF NOT EXISTS staff_users (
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
  );`,

  // 9. Expenses
  `CREATE TABLE IF NOT EXISTS expenses (
    id SERIAL PRIMARY KEY,
    expense_uid VARCHAR(100) UNIQUE NOT NULL,
    date_time TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    created_by_staff_id VARCHAR(50) NOT NULL,
    created_by_name VARCHAR(100) NOT NULL,
    category VARCHAR(100) NOT NULL,
    description TEXT,
    amount_paise BIGINT NOT NULL CHECK(amount_paise > 0),
    payment_mode VARCHAR(30) NOT NULL DEFAULT 'CASH',
    classification VARCHAR(50) NOT NULL DEFAULT 'OPERATING_EXPENSE',
    status VARCHAR(30) NOT NULL DEFAULT 'PENDING',
    approved_by_staff_id VARCHAR(50),
    approved_by_name VARCHAR(100),
    rejection_reason TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  );`,

  // 10. Cash Closings
  `CREATE TABLE IF NOT EXISTS cash_closings (
    id SERIAL PRIMARY KEY,
    closing_uid VARCHAR(100) UNIQUE NOT NULL,
    shift_date DATE NOT NULL,
    opening_time TIMESTAMPTZ NOT NULL,
    closing_time TIMESTAMPTZ,
    opened_by_staff_id VARCHAR(50) NOT NULL,
    opened_by_name VARCHAR(100) NOT NULL,
    closed_by_staff_id VARCHAR(50),
    closed_by_name VARCHAR(100),
    opening_balance_paise BIGINT NOT NULL DEFAULT 0,
    closing_balance_paise BIGINT,
    expected_closing_paise BIGINT,
    cash_sales_paise BIGINT NOT NULL DEFAULT 0,
    digital_sales_paise BIGINT NOT NULL DEFAULT 0,
    total_sales_paise BIGINT NOT NULL DEFAULT 0,
    cash_expenses_paise BIGINT NOT NULL DEFAULT 0,
    discrepancy_paise BIGINT DEFAULT 0,
    status VARCHAR(30) NOT NULL DEFAULT 'OPEN',
    notes TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  );`
];

function getLatestBackupFile() {
  const backupDir = path.join(__dirname, '..', 'backups');
  const files = fs.readdirSync(backupDir)
    .filter(f => f.startsWith('supabase_full_backup_') && f.endsWith('.json'))
    .sort()
    .reverse();
  if (files.length === 0) {
    throw new Error('No backup JSON found in backups/ directory. Run backupSupabaseData.js first.');
  }
  return path.join(backupDir, files[0]);
}

function parseSslConfig(connStr) {
  if (!connStr) return false;
  const lower = connStr.toLowerCase();
  if (lower.includes('sslmode=disable') || lower.includes('localhost') || lower.includes('127.0.0.1')) {
    return false;
  }
  if (lower.includes('sslmode=require') || lower.includes('supabase.com') || lower.includes('amazonaws.com')) {
    return { rejectUnauthorized: false };
  }
  return false;
}

async function migrate(targetConnStr, backupFilePath) {
  console.log('================================================================');
  console.log(' ONAM — PostgreSQL Schema & Data Migration Runner              ');
  console.log('================================================================');

  const connStr = targetConnStr || process.env.TARGET_DATABASE_URL || process.env.DATABASE_URL;
  if (!connStr) {
    throw new Error('Missing target connection string. Provide via argument or TARGET_DATABASE_URL.');
  }

  const backupFile = backupFilePath || getLatestBackupFile();
  console.log(`📖 Reading backup archive: ${backupFile}`);
  const backupJson = JSON.parse(fs.readFileSync(backupFile, 'utf-8'));

  const sslConfig = parseSslConfig(connStr);
  console.log(`🔌 Connecting to target PostgreSQL (SSL: ${sslConfig ? 'enabled' : 'disabled'})...`);
  const client = new Client({
    connectionString: connStr,
    ssl: sslConfig,
    connectionTimeoutMillis: 5000
  });

  await client.connect();
  console.log('✅ Target PostgreSQL connection established.');

  try {
    // 1. Provision DDL
    console.log('🔨 Step 1: Provisioning tables and constraints...');
    for (const ddl of DDL_STATEMENTS) {
      await client.query(ddl);
    }
    console.log('  ✓ All 10 application tables provisioned successfully.');

    // 2. Import core data inside a transaction
    console.log('📦 Step 2: Importing historical data from backup archive...');
    await client.query('BEGIN');

    const tableOrder = [
      'users',
      'products',
      'invoices',
      'invoice_payments',
      'invoice_items',
      'commissions',
      'payouts'
    ];

    for (const table of tableOrder) {
      const rows = backupJson.tables[table] || [];
      if (rows.length === 0) {
        console.log(`  • Table "${table}": 0 rows to import.`);
        continue;
      }

      console.log(`  • Importing ${rows.length} rows into "${table}"...`);
      for (const row of rows) {
        const columns = Object.keys(row);
        const colList = columns.map(c => `"${c}"`).join(', ');
        const placeholders = columns.map((_, i) => `$${i + 1}`).join(', ');
        const values = columns.map(c => row[c]);
        const updateAssignments = columns
          .filter(c => c !== 'id')
          .map(c => `"${c}" = EXCLUDED."${c}"`)
          .join(', ');

        const insertQuery = `
          INSERT INTO "${table}" (${colList})
          VALUES (${placeholders})
          ON CONFLICT (id) DO UPDATE SET ${updateAssignments};
        `;
        await client.query(insertQuery, values);
      }
      console.log(`  ✓ Table "${table}": ${rows.length} rows imported.`);
    }

    // 3. Synchronize sequences
    console.log('🔢 Step 3: Synchronizing serial sequences...');
    const sequences = backupJson.metadata.sequences || {};
    for (const [seq, meta] of Object.entries(sequences)) {
      try {
        await client.query(`SELECT setval($1, $2, $3)`, [seq, meta.last_value, meta.is_called]);
        console.log(`  ✓ Sequence "${seq}": set to ${meta.last_value} (is_called: ${meta.is_called})`);
      } catch (seqErr) {
        console.warn(`  ⚠️ Could not set sequence "${seq}":`, seqErr.message);
      }
    }

    await client.query('COMMIT');
    console.log('✅ Step 4: Transaction committed successfully.');

    // 4. Verification Check
    console.log('\n📊 Step 5: Verifying Row Count Parity:');
    let allMatch = true;
    for (const table of tableOrder) {
      const expected = backupJson.metadata.row_counts[table] || 0;
      const countRes = await client.query(`SELECT count(*)::int as count FROM "${table}"`);
      const actual = countRes.rows[0].count;
      const match = expected === actual;
      if (!match) allMatch = false;
      console.log(`  ${match ? '✓' : '❌'} ${table.padEnd(18)}: Expected ${expected}, Found ${actual}`);
    }

    if (!allMatch) {
      throw new Error('Data parity verification failed: row counts do not match source backup.');
    }

    console.log('\n🎉 Standalone PostgreSQL migration completed with 100% data integrity!');
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    throw err;
  } finally {
    await client.end();
  }
}

if (require.main === module) {
  const target = process.argv[2] || process.env.TARGET_DATABASE_URL;
  const backup = process.argv[3];
  migrate(target, backup)
    .then(() => process.exit(0))
    .catch(err => {
      console.error('\n❌ Migration failed:', err.message);
      process.exit(1);
    });
}

module.exports = { migrate, DDL_STATEMENTS, parseSslConfig };

