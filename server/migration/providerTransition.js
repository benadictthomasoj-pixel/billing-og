const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { getBackupDir, getConfigPath } = require('../dataPath');
const financialCoordinator = require('../financialCoordinator');

// Batch size for streaming ETL between database providers
const BATCH_SIZE = 500;

// Tables to migrate in strict dependency order
const CORE_TABLES = [
  'users',
  'products',
  'invoices',
  'invoice_items',
  'invoice_payments',
  'commissions',
  'payouts'
];

/**
 * Computes a deterministic checksum across a batch of table rows.
 */
function computeBatchHash(rows) {
  const hash = crypto.createHash('sha256');
  for (const row of rows) {
    const keys = Object.keys(row).sort();
    const normalized = {};
    for (const k of keys) {
      normalized[k] = row[k];
    }
    hash.update(JSON.stringify(normalized));
  }
  return hash.digest('hex');
}

/**
 * Initializes target SQLite schema matching PostgreSQL business semantics.
 */
function initSqliteTargetSchema(sqliteDb) {
  sqliteDb.exec(`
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
      dividend_pool INTEGER NOT NULL,
      payment_status TEXT NOT NULL DEFAULT 'PAID',
      amount_paid INTEGER NOT NULL DEFAULT 0,
      balance_due INTEGER NOT NULL DEFAULT 0,
      commission_paid INTEGER NOT NULL DEFAULT 1,
      client_txn_id TEXT UNIQUE,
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
      quantity INTEGER NOT NULL CHECK(quantity > 0),
      purchase_price INTEGER NOT NULL,
      selling_price INTEGER NOT NULL,
      gst_rate INTEGER NOT NULL,
      item_subtotal INTEGER NOT NULL,
      item_gst INTEGER NOT NULL,
      item_total INTEGER NOT NULL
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
  `);
}

/**
 * Executes a controlled database provider transition (e.g. PostgreSQL -> SQLite).
 * Strictly preserves the source database untouched as a fallback.
 *
 * @param {object} sourceDb Active source database client
 * @param {object} targetDb Target SQLite DatabaseSync instance
 * @param {object} options
 */
async function transitionProviderPostgresToSqlite(sourceDb, targetDb, options = {}) {
  // Step 1: Acquire exclusive maintenance lock to freeze financial writes
  const maintenance = financialCoordinator.enterMaintenanceWindow({
    targetVersion: 'provider_migration_sqlite',
    timeoutMs: 120000
  });

  if (!maintenance.success) {
    throw new Error(`Cannot begin provider transition: ${maintenance.message}`);
  }

  const report = {
    source: 'postgresql',
    target: 'sqlite',
    timestamp: new Date().toISOString(),
    tables: {},
    totalRowsMigrated: 0,
    reconciliation: {
      sourceTotalInvoiced: 0,
      targetTotalInvoiced: 0,
      sourceTotalPaid: 0,
      targetTotalPaid: 0,
      parityVerified: false
    }
  };

  try {
    // Step 2: Initialize Target Schema
    initSqliteTargetSchema(targetDb);

    // Step 3: Stream and copy data table by table in batches inside a target transaction
    targetDb.exec('BEGIN TRANSACTION;');

    for (const table of CORE_TABLES) {
      const sourceCountRes = await sourceDb.query(`SELECT COUNT(*) AS cnt FROM ${table}`);
      const rowCount = Number(sourceCountRes.rows[0]?.cnt || 0);

      let offset = 0;
      let copied = 0;

      while (offset < rowCount || (rowCount === 0 && offset === 0)) {
        if (rowCount === 0) break;

        const batchRes = await sourceDb.query(`SELECT * FROM ${table} ORDER BY id ASC LIMIT ${BATCH_SIZE} OFFSET ${offset}`);
        const rows = batchRes.rows || [];
        if (rows.length === 0) break;

        for (const row of rows) {
          const keys = Object.keys(row);
          const cols = keys.join(', ');
          const placeholders = keys.map(() => '?').join(', ');
          const values = keys.map(k => row[k]);

          const stmt = targetDb.prepare(`INSERT OR REPLACE INTO ${table} (${cols}) VALUES (${placeholders})`);
          stmt.run(...values);
          copied++;
        }

        offset += rows.length;
      }

      // Verify target count
      const targetCountStmt = targetDb.prepare(`SELECT COUNT(*) AS cnt FROM ${table}`);
      const targetCount = Number(targetCountStmt.get().cnt);

      if (targetCount !== rowCount) {
        throw new Error(`Row count mismatch in table "${table}": Source has ${rowCount}, Target received ${targetCount}`);
      }

      report.tables[table] = {
        rowCount,
        verified: true
      };
      report.totalRowsMigrated += copied;
    }

    // Step 4: Reconcile Financial Balances between Source and Target
    const sourceFinRes = await sourceDb.query(`
      SELECT 
        COALESCE(SUM(final_total), 0) AS total_invoiced,
        COALESCE(SUM(amount_paid), 0) AS total_paid
      FROM invoices
    `);
    const sourceInvoiced = Number(sourceFinRes.rows[0]?.total_invoiced || 0);
    const sourcePaid = Number(sourceFinRes.rows[0]?.total_paid || 0);

    const targetFinStmt = targetDb.prepare(`
      SELECT 
        COALESCE(SUM(final_total), 0) AS total_invoiced,
        COALESCE(SUM(amount_paid), 0) AS total_paid
      FROM invoices
    `);
    const targetFin = targetFinStmt.get();
    const targetInvoiced = Number(targetFin.total_invoiced || 0);
    const targetPaid = Number(targetFin.total_paid || 0);

    report.reconciliation.sourceTotalInvoiced = sourceInvoiced;
    report.reconciliation.targetTotalInvoiced = targetInvoiced;
    report.reconciliation.sourceTotalPaid = sourcePaid;
    report.reconciliation.targetTotalPaid = targetPaid;

    if (sourceInvoiced !== targetInvoiced || sourcePaid !== targetPaid) {
      throw new Error(
        `Financial balance reconciliation failed! ` +
        `Source (Invoiced: ${sourceInvoiced}, Paid: ${sourcePaid}) != ` +
        `Target (Invoiced: ${targetInvoiced}, Paid: ${targetPaid})`
      );
    }

    report.reconciliation.parityVerified = true;

    // COMMIT TARGET TRANSACTION
    targetDb.exec('COMMIT;');

    return {
      success: true,
      report
    };
  } catch (err) {
    // Rollback target transaction; Source database is untouched!
    try {
      targetDb.exec('ROLLBACK;');
    } catch (rbErr) {}

    throw new Error(`Provider transition failed and was aborted without modifying source database: ${err.message}`);
  } finally {
    // Release maintenance window
    if (maintenance && typeof maintenance.release === 'function') {
      maintenance.release();
    }
  }
}

module.exports = {
  BATCH_SIZE,
  CORE_TABLES,
  computeBatchHash,
  initSqliteTargetSchema,
  transitionProviderPostgresToSqlite
};

