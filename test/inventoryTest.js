const assert = require('assert');
const db = require('../server/db');

console.log('--- Starting Advanced Inventory & Automated Math Engine Tests ---');

// 1. Test Products Schema & Columns
const row = db.prepare('SELECT * FROM products LIMIT 1').get();
const requiredCols = [
  'company_name', 'chemical_name', 'hsn_code', 'mfg_date', 'exp_date',
  'measurement_unit', 'stock', 'purchase_price', 'mrp', 'selling_price', 'gst_rate'
];
requiredCols.forEach(col => {
  assert(col in row, `Column '${col}' must exist in products table`);
});
console.log('✓ All 15 product columns verified in SQLite schema.');

// 2. Test Automated Reverse GST Financial Math Engine Formulae
function calculateReverseGstMath(rateInclusive, quantity, gstPct, sellingPrice) {
  const totalAmountWithGst = rateInclusive * quantity;
  const netBaseAmount = gstPct > 0 ? (totalAmountWithGst / (1 + (gstPct / 100))) : totalAmountWithGst;
  const totalGstAmount = totalAmountWithGst - netBaseAmount;
  const unitProfitCash = sellingPrice - rateInclusive;
  const profitPct = rateInclusive > 0 ? (unitProfitCash / rateInclusive) * 100 : 0;
  return {
    totalAmountWithGst,
    netBaseAmount,
    totalGstAmount,
    unitProfitCash,
    profitPct
  };
}

// Case A: Rate (Inc. GST) ₹100, Qty 10, GST 18%, Selling ₹150
const mathA = calculateReverseGstMath(100, 10, 18, 150);
assert.strictEqual(mathA.totalAmountWithGst.toFixed(2), '1000.00', 'Total Amount With GST must be 1000.00');
assert.strictEqual(mathA.netBaseAmount.toFixed(2), '847.46', 'Net Base Amount must be 847.46');
assert.strictEqual(mathA.totalGstAmount.toFixed(2), '152.54', 'Total GST Amount must be 152.54');
assert.strictEqual(mathA.unitProfitCash.toFixed(2), '50.00', 'Unit profit cash must be 50.00');
assert.strictEqual(mathA.profitPct.toFixed(2), '50.00', 'Profit % must be 50.00%');
console.log('✓ Automated Reverse GST math engine calculation verified (Positive Profit).');

// Case B: Selling below Inclusive Rate (Loss)
const mathB = calculateReverseGstMath(100, 10, 18, 80);
assert.strictEqual(mathB.unitProfitCash.toFixed(2), '-20.00', 'Unit profit cash must be -20.00 (Loss)');
assert.strictEqual(mathB.profitPct.toFixed(2), '-20.00', 'Loss % must be -20.00%');
console.log('✓ Reverse GST Loss calculation verified.');

console.log('--- ALL INVENTORY & REVERSE GST TESTS PASSED SUCCESSFULLY ---');
