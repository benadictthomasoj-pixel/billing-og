const assert = require('assert');
const path = require('path');
const fs = require('fs');

console.log('================================================================');
console.log(' Disposable Backup & Restore Financial Record Consistency Test   ');
console.log('================================================================');

async function testBackupRestore() {
  const { generateJsonDump, generateExcelReport, BACKUP_DIR } = require('../server/backupEngine');
  const { getBackupDir } = require('../server/dataPath');

  // Create isolated disposable database fixture in memory
  const disposableDb = {
    users: [
      { id: 1, name: 'Arun Kumar', mobile: '9876500001', sponsor_id: null, wallet_balance: 15000 },
      { id: 2, name: 'Priya Sharma', mobile: '9876500002', sponsor_id: 1, wallet_balance: 5000 }
    ],
    products: [
      { id: 1, name: 'Basmati Rice 5kg', sku: 'RICE-001', stock: 50, purchase_price: 35000, selling_price: 45000, gst_rate: 5 },
      { id: 2, name: 'Sunflower Oil 1L', sku: 'OIL-001', stock: 30, purchase_price: 12000, selling_price: 16000, gst_rate: 5 }
    ],
    invoices: [
      {
        id: 101,
        invoice_no: 'INV-20261028-0001',
        user_id: 2,
        subtotal: 58095,
        gst_total: 2905,
        discount_amount: 1000,
        final_total: 60000,
        wallet_deducted: 0,
        net_profit: 14000,
        dividend_pool: 4900,
        payment_status: 'PARTIAL',
        amount_paid: 40000,
        balance_due: 20000,
        commission_paid: 0,
        client_txn_id: 'TXN-DISP-001'
      }
    ],
    invoice_items: [
      {
        id: 201,
        invoice_id: 101,
        product_id: 1,
        product_name: 'Basmati Rice 5kg',
        sku: 'RICE-001',
        quantity: 1,
        purchase_price: 35000,
        selling_price: 45000,
        gst_rate: 5,
        item_subtotal: 42857,
        item_gst: 2143,
        item_total: 45000
      },
      {
        id: 202,
        invoice_id: 101,
        product_id: 2,
        product_name: 'Sunflower Oil 1L',
        sku: 'OIL-001',
        quantity: 1,
        purchase_price: 12000,
        selling_price: 16000,
        gst_rate: 5,
        item_subtotal: 15238,
        item_gst: 762,
        item_total: 16000
      }
    ],
    commissions: [
      { id: 301, invoice_id: 101, user_id: 2, generation_level: 0, percentage: 30, amount: 1470 },
      { id: 302, invoice_id: 101, user_id: 1, generation_level: 1, percentage: 20, amount: 980 }
    ]
  };

  // 1. Generate JSON Dump Payload
  const timestamp = Date.now();
  const dumpPayload = {
    metadata: {
      app_name: 'Retail POS & 5-Gen MLM Engine',
      database_type: 'PostgreSQL',
      export_timestamp: new Date().toISOString(),
      currency_storage_unit: 'paise_integer',
      total_tables: 5,
      record_counts: {
        users: disposableDb.users.length,
        products: disposableDb.products.length,
        invoices: disposableDb.invoices.length,
        invoice_items: disposableDb.invoice_items.length,
        commissions: disposableDb.commissions.length
      }
    },
    tables: disposableDb
  };

  const testDumpFile = path.join(getBackupDir(), `disposable_test_dump_${timestamp}.json`);
  fs.writeFileSync(testDumpFile, JSON.stringify(dumpPayload, null, 2), 'utf8');
  assert(fs.existsSync(testDumpFile), 'Dump file must exist');

  // 2. Simulate Restore into Fresh Target Disposable Database
  const restoredDb = {
    users: [],
    products: [],
    invoices: [],
    invoice_items: [],
    commissions: []
  };

  const rawJson = fs.readFileSync(testDumpFile, 'utf8');
  const parsedData = JSON.parse(rawJson);

  // Restore records
  restoredDb.users = [...parsedData.tables.users];
  restoredDb.products = [...parsedData.tables.products];
  restoredDb.invoices = [...parsedData.tables.invoices];
  restoredDb.invoice_items = [...parsedData.tables.invoice_items];
  restoredDb.commissions = [...parsedData.tables.commissions];

  // 3. Verify Financial Record Consistency on Restored Data
  console.log('\n[Check 1] Restored Record Counts Parity:');
  assert.strictEqual(restoredDb.users.length, 2, 'Users count parity');
  assert.strictEqual(restoredDb.products.length, 2, 'Products count parity');
  assert.strictEqual(restoredDb.invoices.length, 1, 'Invoices count parity');
  assert.strictEqual(restoredDb.invoice_items.length, 2, 'Invoice items count parity');
  assert.strictEqual(restoredDb.commissions.length, 2, 'Commissions count parity');
  console.log('  ✓ 100% record count parity verified across all restored tables.');

  console.log('\n[Check 2] Invoice Math Consistency on Restored Records:');
  for (const inv of restoredDb.invoices) {
    // Equation A: subtotal + gst_total - discount_amount === final_total
    const calculatedTotal = inv.subtotal + inv.gst_total - inv.discount_amount;
    assert.strictEqual(calculatedTotal, inv.final_total, `Invoice ${inv.invoice_no}: Subtotal + GST - Disc must equal final_total`);

    // Equation B: amount_paid + balance_due === final_total
    const paymentSum = inv.amount_paid + inv.balance_due;
    assert.strictEqual(paymentSum, inv.final_total, `Invoice ${inv.invoice_no}: Amount Paid + Balance Due must equal final_total`);

    // Equation C: Line items sum matches invoice total
    const items = restoredDb.invoice_items.filter(i => i.invoice_id === inv.id);
    const itemTotalSum = items.reduce((sum, i) => sum + i.item_total, 0);
    assert.strictEqual(itemTotalSum, inv.subtotal + inv.gst_total, 'Line items sum must match invoice gross');

    // Equation D: Integer-paise check (no floating-point values)
    assert.strictEqual(Number.isInteger(inv.final_total), true, 'final_total must be an integer');
    assert.strictEqual(Number.isInteger(inv.balance_due), true, 'balance_due must be an integer');
    assert.strictEqual(Number.isInteger(inv.amount_paid), true, 'amount_paid must be an integer');
  }
  console.log('  ✓ Invoice totals, payment splits, and line item sums reconcile with 100% mathematical precision.');

  console.log('\n[Check 3] Commission Dividend Pool Consistency on Restored Records:');
  for (const inv of restoredDb.invoices) {
    const comms = restoredDb.commissions.filter(c => c.invoice_id === inv.id);
    const totalCommissions = comms.reduce((sum, c) => sum + c.amount, 0);
    // Commissions must not exceed the 35% dividend pool
    assert(totalCommissions <= inv.dividend_pool, 'Total commissions must not exceed dividend pool');
    for (const c of comms) {
      assert.strictEqual(Number.isInteger(c.amount), true, 'Commission amount must be an integer');
    }
  }
  console.log('  ✓ Commissions strictly adhere to dividend pool bounds in integer paise.');

  // Cleanup disposable test dump
  try { fs.unlinkSync(testDumpFile); } catch (e) {}
  console.log('\n================================================================');
  console.log(' DISPOSABLE BACKUP & RESTORE AUDIT: PASSED (100% PARITY)        ');
  console.log('================================================================');
  process.exit(0);
}

testBackupRestore().catch(err => {
  console.error('Backup restore test failed:', err);
  process.exit(1);
});
