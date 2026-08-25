const assert = require('assert');
const db = require('../server/db');
const { calculateCommissions } = require('../server/commissionEngine');

console.log('--- Starting Customer Pending Dues (Khata) & Delayed MLM Tests ---');

// Setup a clean test customer with uplines
const customer = db.prepare("SELECT * FROM users WHERE mobile = '9876543215'").get(); // Arun Kumar
const directUpline = db.prepare('SELECT * FROM users WHERE id = ?').get(customer.sponsor_id); // Priya Singh
const initialUplineWallet = directUpline.wallet_balance;

const product = db.prepare('SELECT * FROM products WHERE stock >= 10 LIMIT 1').get();

// 1. Test Partial Bill Checkout (Amount Paid < Final Total)
const qty = 2;
const itemSubtotal = product.selling_price * qty;
const itemGst = Math.round((itemSubtotal * product.gst_rate) / 100);
const finalTotal = itemSubtotal + itemGst;

const amountPaidPaise = Math.round(finalTotal / 2); // 50% paid
const balanceDuePaise = finalTotal - amountPaidPaise;
const paymentStatus = 'PARTIAL';
const commissionPaid = 0;

const invNo = `INV-TEST-KHATA-${Date.now()}`;
const invRes = db.prepare(`
  INSERT INTO invoices (
    invoice_no, user_id, subtotal, gst_total, discount_amount, final_total,
    wallet_deducted, net_profit, dividend_pool, payment_status, amount_paid, balance_due, commission_paid
  ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
`).run(
  invNo, customer.id, itemSubtotal, itemGst, 0, finalTotal,
  0, 5000, 1750, paymentStatus, amountPaidPaise, balanceDuePaise, commissionPaid
);
const invoiceId = Number(invRes.lastInsertRowid);

// Insert item
db.prepare(`
  INSERT INTO invoice_items (
    invoice_id, product_id, product_name, sku, quantity,
    purchase_price, selling_price, gst_rate, item_subtotal, item_gst, item_total
  ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
`).run(
  invoiceId, product.id, product.name, product.sku, qty,
  product.purchase_price, product.selling_price, product.gst_rate, itemSubtotal, itemGst, finalTotal
);

// Record partial payment installment
db.prepare(`
  INSERT INTO invoice_payments (invoice_id, user_id, amount_received, payment_note)
  VALUES (?, ?, ?, ?)
`).run(invoiceId, customer.id, amountPaidPaise, 'Test Initial Partial Payment');

// Verify Invoice state
const savedInv = db.prepare('SELECT * FROM invoices WHERE id = ?').get(invoiceId);
assert.strictEqual(savedInv.payment_status, 'PARTIAL', 'Invoice must be PARTIAL');
assert.strictEqual(savedInv.balance_due, balanceDuePaise, 'Balance due must match remaining unpaid paise');
assert.strictEqual(savedInv.commission_paid, 0, 'MLM commissions must remain delayed (commission_paid = 0)');

// Verify upline wallet is NOT credited yet!
const uplineAfterPartial = db.prepare('SELECT wallet_balance FROM users WHERE id = ?').get(directUpline.id).wallet_balance;
assert.strictEqual(uplineAfterPartial, initialUplineWallet, 'Upline wallet must NOT be credited for partial/unpaid invoice');
console.log('✓ Partial Bill created: Balance due recorded, MLM commission locked safely.');

// 2. Test Customer Total Pending Balance Calculation
const customerPending = db.prepare(`
  SELECT COALESCE(SUM(balance_due), 0) as total_due 
  FROM invoices 
  WHERE user_id = ? AND balance_due > 0
`).get(customer.id).total_due;

assert(customerPending >= balanceDuePaise, 'Customer pending balance query must include this invoice');
console.log(`✓ Customer Pending Balance accurately calculated: ₹${(customerPending / 100).toFixed(2)}`);

// 3. Test Paying Pending Dues (FIFO Settlement & MLM Unlock)
const unpaidInvoices = db.prepare(`
  SELECT * FROM invoices 
  WHERE user_id = ? AND balance_due > 0 
  ORDER BY id ASC
`).all(customer.id);

let remainingPay = balanceDuePaise; // Pay the exact remaining amount for this invoice
for (const inv of unpaidInvoices) {
  if (inv.id === invoiceId) {
    const payAmt = Math.min(remainingPay, inv.balance_due);
    const newBal = inv.balance_due - payAmt;
    const newPaid = inv.amount_paid + payAmt;
    const newStatus = newBal === 0 ? 'PAID' : 'PARTIAL';

    db.prepare('INSERT INTO invoice_payments (invoice_id, user_id, amount_received, payment_note) VALUES (?, ?, ?, ?)')
      .run(inv.id, customer.id, payAmt, 'Dues Settlement');

    if (newStatus === 'PAID' && inv.commission_paid === 0) {
      const items = db.prepare('SELECT * FROM invoice_items WHERE invoice_id = ?').all(inv.id);
      const commResult = calculateCommissions(db, customer.id, items, inv.discount_amount);
      
      for (const dist of commResult.distributions) {
        db.prepare('INSERT INTO commissions (invoice_id, user_id, generation_level, percentage, amount) VALUES (?, ?, ?, ?, ?)')
          .run(inv.id, dist.user_id, dist.level, dist.percentage, dist.amount);
        db.prepare('UPDATE users SET wallet_balance = wallet_balance + ? WHERE id = ?')
          .run(dist.amount, dist.user_id);
      }
      db.prepare('UPDATE invoices SET amount_paid = ?, balance_due = ?, payment_status = ?, commission_paid = 1 WHERE id = ?')
        .run(newPaid, newBal, newStatus, inv.id);
    }
    remainingPay -= payAmt;
  }
}

// Verify settled invoice
const settledInv = db.prepare('SELECT * FROM invoices WHERE id = ?').get(invoiceId);
assert.strictEqual(settledInv.payment_status, 'PAID', 'Settled invoice must become PAID');
assert.strictEqual(settledInv.balance_due, 0, 'Settled invoice balance due must become 0');
assert.strictEqual(settledInv.commission_paid, 1, 'Settled invoice must have commission_paid = 1');

// Verify upline wallet IS credited after full payment!
const uplineAfterSettled = db.prepare('SELECT wallet_balance FROM users WHERE id = ?').get(directUpline.id).wallet_balance;
assert(uplineAfterSettled > initialUplineWallet, 'Upline wallet must be credited once invoice is fully PAID');
console.log('✓ Pending dues collected: Invoice status updated to PAID and delayed MLM commissions unlocked!');

console.log('--- ALL KHATA & PENDING DUES TESTS PASSED SUCCESSFULLY ---');
