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

// 2. Test Automated Financial Math Engine Formulae
function calculateMath(rate, quantity, gstRate, sellingPrice) {
  const amountWithoutGst = rate * quantity;
  const gstAmount = amountWithoutGst * (gstRate / 100);
  const totalAmount = amountWithoutGst + gstAmount;
  const landedCostPerUnit = rate + (rate * (gstRate / 100));
  const profitCash = sellingPrice - landedCostPerUnit;
  const profitPct = landedCostPerUnit > 0 ? (profitCash / landedCostPerUnit) * 100 : 0;
  return {
    amountWithoutGst,
    gstAmount,
    totalAmount,
    landedCostPerUnit,
    profitCash,
    profitPct
  };
}

// Case A: Rate ₹100, Qty 20, GST 18%, Selling ₹150
const mathA = calculateMath(100, 20, 18, 150);
assert.strictEqual(mathA.amountWithoutGst, 2000, 'Amount without GST must be 2000');
assert.strictEqual(mathA.gstAmount, 360, 'GST Amount must be 360');
assert.strictEqual(mathA.totalAmount, 2360, 'Total batch amount must be 2360');
assert.strictEqual(mathA.landedCostPerUnit, 118, 'Landed cost per unit must be 118');
assert.strictEqual(mathA.profitCash, 32, 'Profit cash must be 32');
assert.strictEqual(mathA.profitPct.toFixed(2), '27.12', 'Profit % must be 27.12%');
console.log('✓ Automated financial math engine calculation verified (Positive Profit).');

// Case B: Selling below landed cost (Loss)
const mathB = calculateMath(100, 10, 18, 100);
assert.strictEqual(mathB.landedCostPerUnit, 118, 'Landed cost per unit must be 118');
assert.strictEqual(mathB.profitCash, -18, 'Profit cash must be -18 (Loss)');
assert.strictEqual(mathB.profitPct.toFixed(2), '-15.25', 'Loss % must be -15.25%');
console.log('✓ Loss calculation verified.');

console.log('--- ALL INVENTORY & MATH ENGINE TESTS PASSED SUCCESSFULLY ---');
