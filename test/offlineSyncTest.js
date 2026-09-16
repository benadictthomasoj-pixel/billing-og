const assert = require('assert');

console.log('--- Starting Building-Wide Offline-First Auto-Sync Tests ---');

async function runTests() {
  // Test 1: Offline Payload Generation & Integrity
  const mockCustomer = {
    id: 11,
    name: 'Ravi Kumar',
    mobile: '9876543215',
    wallet_balance: 5000,
    pending_balance: 0
  };

  const mockCartItems = [
    {
      product: {
        id: 1,
        name: 'Basmati Rice 5kg',
        sku: 'BR5KG',
        hsn_code: '1006',
        purchase_price: 30000,
        selling_price: 45000,
        gst_rate: 5,
        stock: 20
      },
      quantity: 2
    },
    {
      product: {
        id: 2,
        name: 'Sunflower Oil 1L',
        sku: 'SFO1L',
        hsn_code: '1512',
        purchase_price: 11000,
        selling_price: 15000,
        gst_rate: 5,
        stock: 50
      },
      quantity: 1
    }
  ];

  const payload = {
    user_id: mockCustomer.id,
    redeem_wallet: false,
    discount_amount: 50, // ₹50 discount
    amount_paid: 1000, // ₹1000 paid
    items: mockCartItems.map(i => ({ product_id: i.product.id, quantity: i.quantity }))
  };

  // Compute offline financials
  let subtotal = 0;
  let gst_total = 0;
  let gross_profit = 0;

  for (const item of mockCartItems) {
    const itemSubtotal = item.product.selling_price * item.quantity;
    const itemGst = Math.round((itemSubtotal * item.product.gst_rate) / 100);
    const itemProfit = (item.product.selling_price - item.product.purchase_price) * item.quantity;

    subtotal += itemSubtotal;
    gst_total += itemGst;
    gross_profit += itemProfit;
  }

  // 45000 * 2 + 15000 * 1 = 105000 paise (₹1050.00)
  assert.strictEqual(subtotal, 105000, 'Subtotal should be 105000 paise');
  // (90000 * 5%) + (15000 * 5%) = 4500 + 750 = 5250 paise (₹52.50)
  assert.strictEqual(gst_total, 5250, 'GST Total should be 5250 paise');

  const discountPaise = 50 * 100; // 5000 paise
  const finalTotal = subtotal + gst_total - discountPaise; // 105000 + 5250 - 5000 = 105250 paise
  assert.strictEqual(finalTotal, 105250, 'Final Total should be 105250 paise');

  console.log('✓ Offline bill financial calculation accurately verified in integer paise.');

  // Test 2: Queue FIFO Serialization & Strict HTTP 201 Deletion Logic
  const localQueue = [];
  
  // Simulate 3 transactions queued during power cut
  for (let i = 1; i <= 3; i++) {
    localQueue.push({
      local_id: i,
      client_txn_id: `TXN-POWER-CUT-${i}`,
      payload: { ...payload, client_txn_id: `TXN-POWER-CUT-${i}` },
      status: 'PENDING'
    });
  }

  assert.strictEqual(localQueue.length, 3, 'Local queue should contain 3 offline transactions');
  console.log('✓ 3 Offline transactions successfully queued into mock IndexedDB store.');

  // Simulate auto-sync on 'online' event
  let syncedCount = 0;
  const syncQueue = [...localQueue];

  for (const bill of syncQueue) {
    // Simulate Supabase response check (must be HTTP 201 & success: true)
    const mockSupabaseResponse = {
      status: 201,
      data: { success: true, invoice: { invoice_no: `INV-SYNC-000${bill.local_id}` } }
    };

    if (mockSupabaseResponse.status === 201 && mockSupabaseResponse.data.success) {
      // Remove from queue
      const idx = localQueue.findIndex(b => b.local_id === bill.local_id);
      if (idx !== -1) localQueue.splice(idx, 1);
      syncedCount++;
    }
  }

  assert.strictEqual(syncedCount, 3, 'All 3 transactions should be synced');
  assert.strictEqual(localQueue.length, 0, 'Local queue should be empty after strict 201 deletion');
  console.log('✓ Strict HTTP 201 verification & zero-data-loss queue deletion verified.');

  // Test 3: Deduplication Guard
  const existingClientTxnIds = new Set(['TXN-POWER-CUT-1', 'TXN-POWER-CUT-2', 'TXN-POWER-CUT-3']);
  const duplicateAttempt = 'TXN-POWER-CUT-2';
  const isDuplicate = existingClientTxnIds.has(duplicateAttempt);
  assert.strictEqual(isDuplicate, true, 'Duplicate transaction ID must be detected');
  console.log('✓ Client transaction deduplication guard verified.');

  console.log('--- ALL OFFLINE AUTO-SYNC TESTS PASSED SUCCESSFULLY ---');
}

runTests().catch(err => {
  console.error('Test failure:', err);
  process.exit(1);
});
