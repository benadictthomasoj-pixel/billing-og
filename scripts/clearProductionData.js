/**
 * scripts/clearProductionData.js
 *
 * Safely clears all dummy, test, and duplicate business data from PostgreSQL
 * and local application stores, leaving the system in a pristine, production-ready
 * state while keeping application code, database schema, staff logins, and shop
 * configurations 100% functional.
 */

const fs = require('fs');
const path = require('path');
const db = require('../server/db');
const backupEngine = require('../server/services/backupRestoreEngine');
const { getDataDir } = require('../server/dataPath');

async function clearProductionData() {
  console.log('\n========================================================================');
  console.log(' ONAM — System Data Reset & Production Sanitization');
  console.log('========================================================================\n');

  // STEP 1: Create Full Safety Backup
  console.log('[Step 1/5] Creating pre-clear full safety backup...');
  const backupTimestamp = new Date().toISOString().replace(/[:.]/g, '-');
  const backupRes = await backupEngine.createFullBackup({
    customFilename: `PRE_DATA_RESET_BACKUP_${backupTimestamp}.onambackup`
  });
  console.log(`✓ Safety backup created: ${backupRes.filename} (${backupRes.size_formatted})`);
  console.log(`  Path: ${backupRes.filepath}`);

  // STEP 2: Truncate PostgreSQL Business Tables & Restart Sequences
  console.log('\n[Step 2/5] Clearing PostgreSQL business tables and resetting sequences...');
  const tablesToClear = [
    'invoice_payments',
    'invoice_items',
    'commissions',
    'invoices',
    'products',
    'users',
    'accounting_adjustments',
    'cash_closings',
    'expenses'
  ];

  await db.query(`
    TRUNCATE TABLE 
      invoice_payments,
      invoice_items,
      commissions,
      invoices,
      products,
      users,
      accounting_adjustments,
      cash_closings,
      expenses
    RESTART IDENTITY CASCADE;
  `);

  // Explicitly reset all identity sequences to 1
  const sequences = [
    'users_id_seq',
    'products_id_seq',
    'invoices_id_seq',
    'invoice_items_id_seq',
    'invoice_payments_id_seq',
    'commissions_id_seq',
    'accounting_adjustments_id_seq',
    'cash_closings_id_seq',
    'expenses_id_seq'
  ];

  for (const seq of sequences) {
    try {
      await db.query(`ALTER SEQUENCE ${seq} RESTART WITH 1;`);
    } catch (seqErr) {
      console.warn(`  Notice restarting sequence ${seq}:`, seqErr.message);
    }
  }
  console.log('✓ PostgreSQL tables truncated and sequences reset to 1.');

  // STEP 3: Reset Local JSON Stores
  console.log('\n[Step 3/5] Sanitizing local JSON stores...');
  const dataDir = getDataDir();

  // 3a. Cash Closings Store
  const closingStorePath = path.join(dataDir, 'cash_closings_store.json');
  fs.writeFileSync(closingStorePath, JSON.stringify({
    nextId: 1,
    nextShiftId: 1,
    shifts: [],
    closings: []
  }, null, 2), 'utf8');
  console.log('✓ Reset cash_closings_store.json (0 shifts, 0 closings, nextId: 1)');

  // 3b. Expenses Store
  const expenseStorePath = path.join(dataDir, 'expenses_store.json');
  fs.writeFileSync(expenseStorePath, JSON.stringify({
    nextId: 1,
    expenses: []
  }, null, 2), 'utf8');
  console.log('✓ Reset expenses_store.json (0 expenses, nextId: 1)');

  // 3c. Stock Movements Store
  const stockStorePath = path.join(dataDir, 'stock_movements_store.json');
  fs.writeFileSync(stockStorePath, JSON.stringify({
    nextId: 1,
    movements: []
  }, null, 2), 'utf8');
  console.log('✓ Reset stock_movements_store.json (0 movements, nextId: 1)');

  // 3d. Offline Queues
  const offlineQueuePath = path.join(dataDir, 'offline', 'offline_queue.json');
  if (fs.existsSync(path.dirname(offlineQueuePath))) {
    fs.writeFileSync(offlineQueuePath, '[]', 'utf8');
  }
  const replayedPath = path.join(dataDir, 'offline', 'replayed_transactions.json');
  if (fs.existsSync(path.dirname(replayedPath))) {
    fs.writeFileSync(replayedPath, '[]', 'utf8');
  }
  console.log('✓ Reset offline queues (0 queued items)');

  // 3e. Staff Store: keep only core accounts (admin, cashier, priya_pos)
  const staffStorePath = path.join(dataDir, 'staff_store.json');
  if (fs.existsSync(staffStorePath)) {
    try {
      const staffData = JSON.parse(fs.readFileSync(staffStorePath, 'utf8'));
      if (Array.isArray(staffData.users)) {
        const coreUsers = staffData.users.filter(u => 
          ['admin', 'cashier', 'priya_pos'].includes(String(u.username).toLowerCase())
        );
        fs.writeFileSync(staffStorePath, JSON.stringify({
          nextId: coreUsers.length + 1,
          users: coreUsers
        }, null, 2), 'utf8');
        console.log(`✓ Cleaned staff_store.json (retained ${coreUsers.length} authorized staff accounts)`);
      }
    } catch (e) {
      console.warn('  Notice cleaning staff store:', e.message);
    }
  }

  // STEP 4: Verify Table Row Counts
  console.log('\n[Step 4/5] Verifying database tables are clean...');
  for (const table of tablesToClear) {
    const res = await db.query(`SELECT COUNT(*) as count FROM "${table}"`);
    const count = parseInt(res.rows[0].count, 10);
    console.log(`  ${table.padEnd(25)} : ${count} rows`);
    if (count !== 0) {
      throw new Error(`Table ${table} was expected to have 0 rows, but has ${count}`);
    }
  }

  // STEP 5: Verification of Clean Addition Capability
  console.log('\n[Step 5/5] Testing clean record creation (Customer, Product, Inventory, Billing)...');
  
  // 5a. Customer creation
  const testCust = await db.query(`
    INSERT INTO users (name, mobile)
    VALUES ('First Real Customer', '9999999999')
    RETURNING id, name, mobile
  `);
  console.log(`  ✓ Inserted initial customer (Assigned ID: ${testCust.rows[0].id})`);

  // 5b. Product creation
  const testProd = await db.query(`
    INSERT INTO products (name, sku, selling_price, mrp, purchase_price, stock, gst_rate, gst_mode)
    VALUES ('Initial Catalog Product', 'INIT-001', 10000, 12000, 7000, 50, 18, 'INCLUSIVE')
    RETURNING id, name, sku, stock
  `);
  console.log(`  ✓ Inserted initial product (Assigned ID: ${testProd.rows[0].id})`);

  // 5c. Invoice creation
  const testInv = await db.query(`
    INSERT INTO invoices (invoice_no, user_id, subtotal, gst_total, discount_amount, final_total, net_profit, dividend_pool, amount_paid, balance_due, payment_status)
    VALUES ('INV-20261109-0001', $1, 8475, 1525, 0, 10000, 1475, 0, 10000, 0, 'PAID')
    RETURNING id, invoice_no, final_total, payment_status
  `, [testCust.rows[0].id]);
  console.log(`  ✓ Inserted initial invoice (Assigned ID: ${testInv.rows[0].id}, No: ${testInv.rows[0].invoice_no})`);

  // Clean up the verification records
  await db.query(`
    TRUNCATE TABLE invoice_payments, invoice_items, commissions, invoices, products, users RESTART IDENTITY CASCADE;
    ALTER SEQUENCE users_id_seq RESTART WITH 1;
    ALTER SEQUENCE products_id_seq RESTART WITH 1;
    ALTER SEQUENCE invoices_id_seq RESTART WITH 1;
  `);
  console.log('  ✓ Verification records removed and sequences reset to 1.');

  console.log('\n========================================================================');
  console.log(' 🎉 SYSTEM PURGE COMPLETE: System is 100% pristine and production ready!');
  console.log('========================================================================\n');
}

if (require.main === module) {
  clearProductionData()
    .then(() => process.exit(0))
    .catch(err => {
      console.error('\n❌ Data reset error:', err);
      process.exit(1);
    });
}

module.exports = { clearProductionData };
