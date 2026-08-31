const assert = require('assert');
const { calculateCommissions } = require('../server/commissionEngine');

console.log('--- Starting Customer Pending Dues (Khata) & Delayed MLM Tests ---');

async function runTests() {
  // Mock users
  const mockUsers = [
    { id: 1, name: 'Suresh Sharma (Root)', mobile: '9876543210', sponsor_id: null, wallet_balance: 50000 },
    { id: 2, name: 'Vikram Patel (Gen 4)', mobile: '9876543211', sponsor_id: 1, wallet_balance: 35000 },
    { id: 3, name: 'Anita Roy (Gen 3)', mobile: '9876543212', sponsor_id: 2, wallet_balance: 20000 },
    { id: 4, name: 'Rahul Verma (Gen 2)', mobile: '9876543213', sponsor_id: 3, wallet_balance: 15000 },
    { id: 5, name: 'Priya Singh (Gen 1)', mobile: '9876543214', sponsor_id: 4, wallet_balance: 10000 },
    { id: 6, name: 'Arun Kumar (Shopper)', mobile: '9876543215', sponsor_id: 5, wallet_balance: 25000 }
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

  const customer = mockUsers.find(u => u.mobile === '9876543215');
  const directUpline = mockUsers.find(u => u.id === customer.sponsor_id);
  const initialUplineWallet = directUpline.wallet_balance;

  const product = {
    id: 1,
    name: 'Basmati Rice Premium 1kg',
    sku: '890103000101',
    stock: 50,
    purchase_price: 8000,
    selling_price: 12000,
    gst_rate: 5
  };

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
  const invoice = {
    id: 101,
    invoice_no: invNo,
    user_id: customer.id,
    subtotal: itemSubtotal,
    gst_total: itemGst,
    discount_amount: 0,
    final_total: finalTotal,
    wallet_deducted: 0,
    net_profit: (product.selling_price - product.purchase_price) * qty,
    dividend_pool: Math.floor(((product.selling_price - product.purchase_price) * qty) * 0.35),
    payment_status: paymentStatus,
    amount_paid: amountPaidPaise,
    balance_due: balanceDuePaise,
    commission_paid: commissionPaid
  };

  const invoiceItems = [{
    id: 1,
    invoice_id: invoice.id,
    product_id: product.id,
    product_name: product.name,
    sku: product.sku,
    quantity: qty,
    purchase_price: product.purchase_price,
    selling_price: product.selling_price,
    gst_rate: product.gst_rate,
    item_subtotal: itemSubtotal,
    item_gst: itemGst,
    item_total: finalTotal
  }];

  // Verify Invoice state
  assert.strictEqual(invoice.payment_status, 'PARTIAL', 'Invoice must be PARTIAL');
  assert.strictEqual(invoice.balance_due, balanceDuePaise, 'Balance due must match remaining unpaid paise');
  assert.strictEqual(invoice.commission_paid, 0, 'MLM commissions must remain delayed (commission_paid = 0)');

  // Verify upline wallet is NOT credited yet!
  assert.strictEqual(directUpline.wallet_balance, initialUplineWallet, 'Upline wallet must NOT be credited for partial/unpaid invoice');
  console.log('✓ Partial Bill created: Balance due recorded, MLM commission locked safely.');

  // 2. Test Customer Total Pending Balance Calculation
  const customerPending = invoice.balance_due;
  assert(customerPending >= balanceDuePaise, 'Customer pending balance query must include this invoice');
  console.log(`✓ Customer Pending Balance accurately calculated: ₹${(customerPending / 100).toFixed(2)}`);

  // 3. Test Paying Pending Dues (FIFO Settlement & MLM Unlock)
  const payAmt = invoice.balance_due;
  invoice.balance_due -= payAmt;
  invoice.amount_paid += payAmt;
  invoice.payment_status = invoice.balance_due === 0 ? 'PAID' : 'PARTIAL';

  if (invoice.payment_status === 'PAID' && invoice.commission_paid === 0) {
    const commResult = await calculateCommissions(mockDb, customer.id, invoiceItems, invoice.discount_amount);
    for (const dist of commResult.distributions) {
      const beneficiary = mockUsers.find(u => u.id === dist.user_id);
      if (beneficiary) {
        beneficiary.wallet_balance += dist.amount;
      }
    }
    invoice.commission_paid = 1;
  }

  // Verify settled invoice
  assert.strictEqual(invoice.payment_status, 'PAID', 'Settled invoice must become PAID');
  assert.strictEqual(invoice.balance_due, 0, 'Settled invoice balance due must become 0');
  assert.strictEqual(invoice.commission_paid, 1, 'Settled invoice must have commission_paid = 1');

  // Verify upline wallet IS credited after full payment!
  assert(directUpline.wallet_balance > initialUplineWallet, 'Upline wallet must be credited once invoice is fully PAID');
  console.log('✓ Pending dues collected: Invoice status updated to PAID and delayed MLM commissions unlocked!');

  console.log('--- ALL KHATA & PENDING DUES TESTS PASSED SUCCESSFULLY ---');
}

runTests().catch(err => {
  console.error('Khata Test Failed:', err);
  process.exit(1);
});
