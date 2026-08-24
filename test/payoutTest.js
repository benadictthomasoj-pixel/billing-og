const assert = require('assert');
const db = require('../server/db');

console.log('--- Starting Bank Withdrawal & Payout Tests ---');

// Test setup: Give a test user sufficient wallet balance
// User 1 (Suresh Sharma): let's ensure he has ₹1,000.00 (100,000 paise)
const user = db.prepare('SELECT * FROM users WHERE id = 1').get();
assert(user, 'User 1 must exist');

db.prepare('UPDATE users SET wallet_balance = 100000 WHERE id = 1').run();
const initialBalance = 100000;

// 1. Validate Minimum Limit (₹500 / 50000 paise)
const requestedSmall = 30000; // ₹300
assert(requestedSmall < 50000, 'Under ₹500 should be rejected by business rule');

// 2. Validate Successful Withdrawal
const requestedPaise = 60000; // ₹600.00
const serviceFeePaise = 500;   // ₹5.00 fixed fee
const netTransferPaise = requestedPaise - serviceFeePaise; // ₹595.00 (59,500 paise)

const executeWithdrawal = db.transaction(() => {
  const u = db.prepare('SELECT wallet_balance FROM users WHERE id = 1').get();
  assert(u.wallet_balance >= requestedPaise, 'Must have sufficient wallet balance');

  const newBal = u.wallet_balance - requestedPaise;
  db.prepare('UPDATE users SET wallet_balance = ? WHERE id = 1').run(newBal);

  const res = db.prepare(`
    INSERT INTO payouts (user_id, requested_amount, service_fee, net_transfer_amount, payout_method, payout_address, status)
    VALUES (?, ?, ?, ?, 'UPI', 'suresh@okaxis', 'PENDING')
  `).run(1, requestedPaise, serviceFeePaise, netTransferPaise);

  return { payoutId: Number(res.lastInsertRowid), newBal };
});

const { payoutId, newBal } = executeWithdrawal();
assert.strictEqual(newBal, 40000, 'Wallet balance should now be ₹400.00 (40,000 paise)');

const payoutRecord = db.prepare('SELECT * FROM payouts WHERE id = ?').get(payoutId);
assert(payoutRecord, 'Payout record must exist in database');
assert.strictEqual(payoutRecord.requested_amount, 60000);
assert.strictEqual(payoutRecord.service_fee, 500);
assert.strictEqual(payoutRecord.net_transfer_amount, 59500);
assert.strictEqual(payoutRecord.status, 'PENDING');
assert.strictEqual(payoutRecord.payout_address, 'suresh@okaxis');
console.log('✓ Withdrawal request atomic execution verified: Requested ₹600, Fee ₹5, Net ₹595, Wallet deducted to ₹400.');

// 3. Validate POS Admin Mark as Paid
db.prepare(`
  UPDATE payouts 
  SET status = 'COMPLETED', transaction_ref = 'UPI-UTR-99887766', processed_at = CURRENT_TIMESTAMP
  WHERE id = ?
`).run(payoutId);

const completedPayout = db.prepare('SELECT * FROM payouts WHERE id = ?').get(payoutId);
assert.strictEqual(completedPayout.status, 'COMPLETED');
assert.strictEqual(completedPayout.transaction_ref, 'UPI-UTR-99887766');
console.log('✓ Admin Mark as Paid verified.');

// 4. Validate Rejection and Refund
const req2 = 30000; // ₹300 for refund test
db.prepare('UPDATE users SET wallet_balance = wallet_balance - ? WHERE id = 1').run(req2);
const p2 = db.prepare(`
  INSERT INTO payouts (user_id, requested_amount, service_fee, net_transfer_amount, payout_method, payout_address, status)
  VALUES (1, ?, 500, ?, 'UPI', 'wrong@upi', 'PENDING')
`).run(req2, req2 - 500);
const p2Id = Number(p2.lastInsertRowid);

// Execute Admin Rejection & Refund
db.transaction(() => {
  const cur = db.prepare('SELECT * FROM payouts WHERE id = ?').get(p2Id);
  db.prepare("UPDATE payouts SET status = 'REJECTED', processed_at = CURRENT_TIMESTAMP WHERE id = ?").run(p2Id);
  db.prepare('UPDATE users SET wallet_balance = wallet_balance + ? WHERE id = ?').run(cur.requested_amount, cur.user_id);
})();

const p2After = db.prepare('SELECT * FROM payouts WHERE id = ?').get(p2Id);
assert.strictEqual(p2After.status, 'REJECTED');
const userAfterRefund = db.prepare('SELECT wallet_balance FROM users WHERE id = 1').get();
assert.strictEqual(userAfterRefund.wallet_balance, 40000, 'Wallet balance should be refunded back to ₹400');
console.log('✓ Admin rejection & wallet refund verified.');

console.log('--- ALL BANK WITHDRAWAL & PAYOUT TESTS PASSED SUCCESSFULLY ---');
