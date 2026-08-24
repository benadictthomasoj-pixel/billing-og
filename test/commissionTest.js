const assert = require('assert');
const db = require('../server/db');
const { calculateCommissions, getSponsorLineage } = require('../server/commissionEngine');

console.log('--- Starting MLM Dividend & Commission Tests ---');

// Test 1: Full 5-Generation Lineage
const customer = db.prepare('SELECT id, name, mobile FROM users WHERE mobile = ?').get('9876543215'); // Arun Kumar
assert(customer, 'Demo customer must exist');

const lineage = getSponsorLineage(db, customer.id);
console.log(`✓ Lineage for ${customer.name}: found ${lineage.length} levels (Customer + ${lineage.length - 1} uplines)`);
assert.strictEqual(lineage.length, 6, 'Should have 6 levels (Self + 5 uplines)');

// Test 2: Commission Math on ₹1000 Net Profit
// In Paise: Net Profit = 100000 paise (₹1000.00)
// Dividend Pool = 35% of 100000 = 35000 paise (₹350.00)
// Self (30%) = 10500 paise (₹105.00)
// Gen 1 (20%) = 7000 paise (₹70.00)
// Gen 2 (20%) = 7000 paise (₹70.00)
// Gen 3 (10%) = 3500 paise (₹35.00)
// Gen 4 (10%) = 3500 paise (₹35.00)
// Gen 5 (10%) = 3500 paise (₹35.00)
// Total Distributed = 10500 + 7000 + 7000 + 3500 + 3500 + 3500 = 35000 paise (₹350.00)
// Company Retained = 0 paise

const dummyItems = [
  { product_id: 1, quantity: 1, selling_price: 150000, purchase_price: 50000 } // Net profit = 100000 paise
];

const result = calculateCommissions(db, customer.id, dummyItems);
assert.strictEqual(result.netProfit, 100000, 'Net profit should be 100000 paise');
assert.strictEqual(result.dividendPool, 35000, 'Dividend pool should be 35000 paise');
assert.strictEqual(result.totalDistributed, 35000, 'Total distributed should be 35000 paise');
assert.strictEqual(result.companyRetained, 0, 'Company retained should be 0 paise for full 5 generations');

const selfComm = result.distributions.find(d => d.level === 0);
assert.strictEqual(selfComm.amount, 10500, 'Self cashback should be 10500 paise (₹105.00)');

const gen1Comm = result.distributions.find(d => d.level === 1);
assert.strictEqual(gen1Comm.amount, 7000, 'Gen 1 commission should be 7000 paise (₹70.00)');

const gen3Comm = result.distributions.find(d => d.level === 3);
assert.strictEqual(gen3Comm.amount, 3500, 'Gen 3 commission should be 3500 paise (₹35.00)');

console.log('✓ 5-Generation Commission calculations verified accurately in integer paise.');

// Test 3: Partial / Broken chain retention
// Customer Deepak Mehta (9123456789) is sponsored directly by Root (Suresh Sharma) -> Only 1 upline
const deepak = db.prepare('SELECT id FROM users WHERE mobile = ?').get('9123456789');
const partialResult = calculateCommissions(db, deepak.id, dummyItems);
// Self (30%) = 10500, Gen 1 (20%) = 7000. Total Distributed = 17500.
// Company Retained = 35000 - 17500 = 17500 paise (50% of pool)
assert.strictEqual(partialResult.totalDistributed, 17500, 'Partial chain distribution should be 17500 paise');
assert.strictEqual(partialResult.companyRetained, 17500, 'Company should retain 17500 paise for missing uplines');
console.log('✓ Broken chain company retention verified (17500 paise retained).');

// Test 4: Circular Loop Detection
const userA = db.prepare('INSERT INTO users (name, mobile, sponsor_id) VALUES (?, ?, ?)').run('Loop User A', '9000000001', null);
const userB = db.prepare('INSERT INTO users (name, mobile, sponsor_id) VALUES (?, ?, ?)').run('Loop User B', '9000000002', userA.lastInsertRowid);
// Make circular loop: A sponsored by B
db.prepare('UPDATE users SET sponsor_id = ? WHERE id = ?').run(userB.lastInsertRowid, userA.lastInsertRowid);

let loopDetected = false;
try {
  getSponsorLineage(db, userA.lastInsertRowid);
} catch (e) {
  if (e.message.includes('Circular sponsor loop')) {
    loopDetected = true;
  }
}
assert(loopDetected, 'Circular loop must be detected and throw an error');
console.log('✓ Circular sponsor loop detection verified.');

// Clean up test loop users
db.prepare('DELETE FROM users WHERE mobile IN (?, ?)').run('9000000001', '9000000002');

console.log('--- ALL COMMISSION & LINEAGE TESTS PASSED SUCCESSFULLY ---');
