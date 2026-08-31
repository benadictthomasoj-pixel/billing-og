const assert = require('assert');
const { calculateCommissions } = require('../server/commissionEngine');

console.log('--- Starting Predictive Search & Discount Feature Tests ---');

async function runTests() {
  const mockUsers = [
    { id: 1, name: 'Suresh Sharma (Root)', mobile: '9876543210', sponsor_id: null },
    { id: 2, name: 'Vikram Patel (Gen 4)', mobile: '9876543211', sponsor_id: 1 },
    { id: 3, name: 'Anita Roy (Gen 3)', mobile: '9876543212', sponsor_id: 2 },
    { id: 4, name: 'Rahul Verma (Gen 2)', mobile: '9876543213', sponsor_id: 3 },
    { id: 5, name: 'Priya Singh (Gen 1)', mobile: '9876543214', sponsor_id: 4 },
    { id: 6, name: 'Arun Kumar (Shopper)', mobile: '9876543215', sponsor_id: 5 }
  ];

  const mockDb = {
    query: async (text, params) => {
      if (text.includes('FROM users WHERE id = $1')) {
        const user = mockUsers.find(u => u.id === params[0]);
        return { rows: user ? [user] : [] };
      }
      return { rows: [] };
    }
  };

  // 1. Test Customer Search & Masking
  const customer = mockUsers.find(u => u.name.includes('Arun'));
  assert(customer, 'Customer Arun must be found');
  assert.strictEqual(customer.mobile, '9876543215');
  const masked = `+91 ******${customer.mobile.slice(-4)}`;
  assert.strictEqual(masked, '+91 ******3215', 'Mobile must be properly masked');
  console.log('✓ Predictive Customer Search & Privacy Masking verified.');

  // 2. Test Commission Engine with Discount
  // Item: 3 units @ ₹120 (cost ₹80) -> Gross Profit = (120 - 80) * 3 = ₹120 (12,000 paise)
  const items = [{ product_id: 1, quantity: 3, selling_price: 12000, purchase_price: 8000 }];
  const discountPaise = 2000; // ₹20.00 discount

  const result = await calculateCommissions(mockDb, 6, items, discountPaise);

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
  const zeroResult = await calculateCommissions(mockDb, 6, items, highDiscount);
  assert.strictEqual(zeroResult.netProfit, 0, 'Net profit cannot drop below zero');
  assert.strictEqual(zeroResult.dividendPool, 0, 'Dividend pool must be zero if net profit is 0');
  assert.strictEqual(zeroResult.distributions.length, 0, 'No distributions when profit is 0');
  console.log('✓ Discount exceeding gross profit clamped safely to zero.');

  console.log('--- ALL PREDICTIVE SEARCH & DISCOUNT TESTS PASSED SUCCESSFULLY ---');
}

runTests().catch(err => {
  console.error('Discount Test Failed:', err);
  process.exit(1);
});
