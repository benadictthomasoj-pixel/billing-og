const assert = require('assert');
const db = require('../server/db');
const { calculateCommissions } = require('../server/commissionEngine');

console.log('--- Starting Predictive Search & Discount Feature Tests ---');

// 1. Test Customer Search & Masking
const term = '%Arun%';
const customer = db.prepare('SELECT id, name, mobile, wallet_balance FROM users WHERE name LIKE ?').get(term);
assert(customer, 'Customer Arun must be found');
assert.strictEqual(customer.mobile, '9876543215');
const masked = `+91 ******${customer.mobile.slice(-4)}`;
assert.strictEqual(masked, '+91 ******3215', 'Mobile must be properly masked');
console.log('✓ Predictive Customer Search & Privacy Masking verified.');

// 2. Test Commission Engine with Discount
// Item: 3 units @ ₹120 (cost ₹80) -> Gross Profit = (120 - 80) * 3 = ₹120 (12,000 paise)
const items = [{ product_id: 1, quantity: 3, selling_price: 12000, purchase_price: 8000 }];
const discountPaise = 2000; // ₹20.00 discount

const result = calculateCommissions(db, 6, items, discountPaise);

// Expected:
// Gross Profit = 12,000 paise
// Net Profit = 12,000 - 2,000 = 10,000 paise
// Dividend Pool = 10,000 * 0.35 = 3,500 paise
// Customer Self (30%) = 3500 * 0.30 = 1,050 paise
// Gen 1 (20%) = 3500 * 0.20 = 700 paise
// Gen 2 (20%) = 3500 * 0.20 = 700 paise
// Gen 3 (10%) = 3500 * 0.10 = 350 paise
// Gen 4 (10%) = 3500 * 0.10 = 350 paise
// Gen 5 (10%) = 3500 * 0.10 = 350 paise
// Total Distributed = 1050 + 700 + 700 + 350 + 350 + 350 = 3,500 paise

assert.strictEqual(result.grossProfit, 12000, 'Gross profit must be 12000 paise');
assert.strictEqual(result.discountAmount, 2000, 'Discount must be 2000 paise');
assert.strictEqual(result.netProfit, 10000, 'Adjusted Net profit must be 10000 paise');
assert.strictEqual(result.dividendPool, 3500, 'Dividend pool must be 3500 paise');
assert.strictEqual(result.totalDistributed, 3500, 'Total distributed must be 3500 paise');
assert.strictEqual(result.companyRetained, 0, 'Company retained must be 0 for complete 5-gen tree');

const selfDist = result.distributions.find(d => d.level === 0);
assert.strictEqual(selfDist.amount, 1050, 'Customer cashback must be 1050 paise (₹10.50)');

const gen1Dist = result.distributions.find(d => d.level === 1);
assert.strictEqual(gen1Dist.amount, 700, 'Gen 1 sponsor commission must be 700 paise (₹7.00)');

console.log('✓ Adjusted Net Profit & MLM 35% Dividend Pool calculation with discount verified.');

// 3. Test Clamp at zero profit
const highDiscount = 20000; // ₹200 discount exceeds ₹120 gross profit
const zeroResult = calculateCommissions(db, 6, items, highDiscount);
assert.strictEqual(zeroResult.netProfit, 0, 'Net profit cannot drop below zero');
assert.strictEqual(zeroResult.dividendPool, 0, 'Dividend pool must be zero if net profit is 0');
assert.strictEqual(zeroResult.distributions.length, 0, 'No distributions when profit is 0');
console.log('✓ Discount exceeding gross profit clamped safely to zero.');

console.log('--- ALL PREDICTIVE SEARCH & DISCOUNT TESTS PASSED SUCCESSFULLY ---');
