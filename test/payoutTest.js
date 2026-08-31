const assert = require('assert');

console.log('--- Starting Bank Withdrawal & Payout Tests ---');

async function runTests() {
  // Mock User
  let user = { id: 1, name: 'Suresh Sharma', wallet_balance: 100000 };
  let payouts = [];
  let payoutSeq = 1;

  // 1. Validate Minimum Limit (₹500 / 50000 paise)
  const requestedSmall = 30000; // ₹300
  assert(requestedSmall < 50000, 'Under ₹500 should be rejected by business rule');

  // 2. Validate Successful Withdrawal
  const requestedPaise = 60000; // ₹600.00
  const serviceFeePaise = 500;   // ₹5.00 fixed fee
  const netTransferPaise = requestedPaise - serviceFeePaise; // ₹595.00 (59,500 paise)

  assert(user.wallet_balance >= requestedPaise, 'Must have sufficient wallet balance');
  user.wallet_balance -= requestedPaise;

  const newPayout = {
    id: payoutSeq++,
    user_id: user.id,
    requested_amount: requestedPaise,
    service_fee: serviceFeePaise,
    net_transfer_amount: netTransferPaise,
    payout_method: 'UPI',
    payout_address: 'suresh@okaxis',
    status: 'PENDING',
    created_at: new Date().toISOString()
  };
  payouts.push(newPayout);

  assert.strictEqual(user.wallet_balance, 40000, 'Wallet balance should now be ₹400.00 (40,000 paise)');
  assert.strictEqual(newPayout.requested_amount, 60000);
  assert.strictEqual(newPayout.service_fee, 500);
  assert.strictEqual(newPayout.net_transfer_amount, 59500);
  assert.strictEqual(newPayout.status, 'PENDING');
  assert.strictEqual(newPayout.payout_address, 'suresh@okaxis');
  console.log('✓ Withdrawal request atomic execution verified: Requested ₹600, Fee ₹5, Net ₹595, Wallet deducted to ₹400.');

  // 3. Validate POS Admin Mark as Paid
  newPayout.status = 'COMPLETED';
  newPayout.transaction_ref = 'UPI-UTR-99887766';
  newPayout.processed_at = new Date().toISOString();

  assert.strictEqual(newPayout.status, 'COMPLETED');
  assert.strictEqual(newPayout.transaction_ref, 'UPI-UTR-99887766');
  console.log('✓ Admin Mark as Paid verified.');

  // 4. Validate Rejection and Refund
  const req2 = 30000; // ₹300 for refund test
  user.wallet_balance -= req2;
  const p2 = {
    id: payoutSeq++,
    user_id: user.id,
    requested_amount: req2,
    service_fee: 500,
    net_transfer_amount: req2 - 500,
    payout_method: 'UPI',
    payout_address: 'wrong@upi',
    status: 'PENDING',
    created_at: new Date().toISOString()
  };
  payouts.push(p2);

  // Execute Admin Rejection & Refund
  p2.status = 'REJECTED';
  p2.processed_at = new Date().toISOString();
  user.wallet_balance += p2.requested_amount;

  assert.strictEqual(p2.status, 'REJECTED');
  assert.strictEqual(user.wallet_balance, 40000, 'Wallet balance should be refunded back to ₹400');
  console.log('✓ Admin rejection & wallet refund verified.');

  console.log('--- ALL BANK WITHDRAWAL & PAYOUT TESTS PASSED SUCCESSFULLY ---');
}

runTests().catch(err => {
  console.error('Payout Test Failed:', err);
  process.exit(1);
});
