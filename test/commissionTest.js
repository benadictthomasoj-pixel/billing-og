const assert = require('assert');
const { calculateCommissions, getSponsorLineage } = require('../server/commissionEngine');

console.log('--- Starting MLM Dividend & Commission Tests ---');

async function runTests() {
  // In-memory mock DB implementing db.query(text, params)
  const mockUsers = [
    { id: 1, name: 'Suresh Sharma (Root)', mobile: '9876543210', sponsor_id: null, wallet_balance: 50000 },
    { id: 2, name: 'Vikram Patel (Gen 4)', mobile: '9876543211', sponsor_id: 1, wallet_balance: 35000 },
    { id: 3, name: 'Anita Roy (Gen 3)', mobile: '9876543212', sponsor_id: 2, wallet_balance: 20000 },
    { id: 4, name: 'Rahul Verma (Gen 2)', mobile: '9876543213', sponsor_id: 3, wallet_balance: 15000 },
    { id: 5, name: 'Priya Singh (Gen 1)', mobile: '9876543214', sponsor_id: 4, wallet_balance: 10000 },
    { id: 6, name: 'Arun Kumar (Shopper)', mobile: '9876543215', sponsor_id: 5, wallet_balance: 25000 },
    { id: 7, name: 'Deepak Mehta (Direct)', mobile: '9123456789', sponsor_id: 1, wallet_balance: 0 }
  ];

  const mockDb = {
    query: async (text, params) => {
      if (text.includes('FROM users WHERE id = $1')) {
        const user = mockUsers.find(u => u.id === params[0]);
        return { rows: user ? [user] : [] };
      }
      if (text.includes('FROM users WHERE mobile = $1')) {
        const user = mockUsers.find(u => u.mobile === params[0]);
        return { rows: user ? [user] : [] };
      }
      return { rows: [] };
    }
  };

  // Test 1: Full 5-Generation Lineage
  const customer = mockUsers.find(u => u.mobile === '9876543215');
  assert(customer, 'Demo customer must exist');

  const lineage = await getSponsorLineage(mockDb, customer.id);
  console.log(`✓ Lineage for ${customer.name}: found ${lineage.length} levels (Customer + ${lineage.length - 1} uplines)`);
  assert.strictEqual(lineage.length, 6, 'Should have 6 levels (Self + 5 uplines)');

  // Test 2: Commission Math on ₹1000 Net Profit
  const dummyItems = [
    { product_id: 1, quantity: 1, selling_price: 150000, purchase_price: 50000 } // Net profit = 100000 paise
  ];

  const result = await calculateCommissions(mockDb, customer.id, dummyItems);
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
  const deepak = mockUsers.find(u => u.mobile === '9123456789');
  const partialResult = await calculateCommissions(mockDb, deepak.id, dummyItems);
  assert.strictEqual(partialResult.totalDistributed, 17500, 'Partial chain distribution should be 17500 paise');
  assert.strictEqual(partialResult.companyRetained, 17500, 'Company should retain 17500 paise for missing uplines');
  console.log('✓ Broken chain company retention verified (17500 paise retained).');

  // Test 4: Circular Loop Detection
  const loopUsers = [
    { id: 101, name: 'Loop User A', mobile: '9000000001', sponsor_id: 102 },
    { id: 102, name: 'Loop User B', mobile: '9000000002', sponsor_id: 101 }
  ];
  const loopDb = {
    query: async (text, params) => {
      const user = loopUsers.find(u => u.id === params[0]);
      return { rows: user ? [user] : [] };
    }
  };

  let loopDetected = false;
  try {
    await getSponsorLineage(loopDb, 101);
  } catch (e) {
    if (e.message.includes('Circular sponsor loop')) {
      loopDetected = true;
    }
  }
  assert(loopDetected, 'Circular loop must be detected and throw an error');
  console.log('✓ Circular sponsor loop detection verified.');

  console.log('--- ALL COMMISSION & LINEAGE TESTS PASSED SUCCESSFULLY ---');
}

runTests().catch(err => {
  console.error('Commission Test Failed:', err);
  process.exit(1);
});
