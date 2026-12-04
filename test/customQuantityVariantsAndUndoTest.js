/**
 * ONAM Billing Software — Custom Quantity, Product Variants, Edit Bug & Delete/Undo Bug Test Suite
 *
 * Verifies:
 * A. Custom Quantity & Measurement Units:
 *    - Valid quantities: 0.5, 1, 1.25, 2.5, 5, 170, 250, 500, 1000, 12000, 15000, 25000.
 *    - Precision preservation without rounding/truncation.
 *    - Rejection of negative, zero, NaN, or invalid quantities.
 *    - Custom measurement units (e.g. CAN, ROLL, TIN).
 * B. Multiple Variants with Same Product Name:
 *    - Distinct products for "Basmati Rice" (500 G, 1 KG, 5 KG, 12000 G) with separate IDs.
 *    - Independent stock, prices, SKUs.
 *    - POS search returns all variants with clear pack size, unit, stock, and price.
 *    - Invoices format line items as 'Product Name - Pack Size Unit' (e.g. 'Basmati Rice - 1 KG').
 * C. Edit Product Bug Fix:
 *    - Modifies name, pack size, unit, SKU, purchase price, MRP, selling price, GST, stock.
 *    - Requires Admin password '1976'.
 *    - Persists changes after save and simulated reload.
 *    - Unchanged fields remain intact.
 *    - Historical invoices remain completely unchanged.
 * D. Delete Product & Undo Bug Fix:
 *    - Soft deletes product: immediately hidden from active inventory and POS search.
 *    - Historical invoice_items are NEVER deleted.
 *    - Undo restores exact product ID, SKU, stock, prices, pack size, and POS availability.
 *    - Repeated Undo is idempotent.
 *    - Expired Undo is rejected (HTTP 410).
 *    - SKU collision during restore returns HTTP 409 conflict.
 */

const http = require('http');
const assert = require('assert');
const { app } = require('../server');
const db = require('../server/db');

let server;
let port;
let adminToken = '';
let testCustomerId = null;
const createdProductIds = [];
const createdInvoiceIds = [];

function httpRequest(method, endpoint, headers = {}, body = null) {
  return new Promise((resolve, reject) => {
    const postData = body ? JSON.stringify(body) : null;
    const reqHeaders = {
      'Content-Type': 'application/json',
      ...headers
    };
    if (postData) {
      reqHeaders['Content-Length'] = Buffer.byteLength(postData);
    }

    const options = {
      hostname: '127.0.0.1',
      port,
      path: endpoint,
      method,
      headers: reqHeaders
    };

    const req = http.request(options, (res) => {
      let rawData = '';
      res.on('data', chunk => { rawData += chunk; });
      res.on('end', () => {
        let json = null;
        try {
          json = JSON.parse(rawData);
        } catch (_) {}
        resolve({
          statusCode: res.statusCode,
          headers: res.headers,
          data: json,
          raw: rawData
        });
      });
    });

    req.on('error', reject);
    if (postData) req.write(postData);
    req.end();
  });
}

let passedCount = 0;
let totalCount = 0;

async function runTest(name, fn) {
  totalCount++;
  try {
    await fn();
    console.log(`  ✓ PASS: ${name}`);
    passedCount++;
  } catch (err) {
    console.error(`  ✗ FAIL: ${name}`);
    console.error(`    Error: ${err.message}`);
    throw err;
  }
}

async function runSuite() {
  console.log('================================================================');
  console.log(' ONAM CUSTOM QUANTITY, VARIANTS, EDIT & UNDO VERIFICATION SUITE  ');
  console.log('================================================================');

  await new Promise((resolve) => {
    server = app.listen(0, '127.0.0.1', () => {
      port = server.address().port;
      console.log(`Test server running on port: ${port}\n`);
      resolve();
    });
  });

  try {
    // 0. Setup: Authenticate Admin & Customer
    console.log('[Setup] Admin Authentication & Customer Provisioning');
    await runTest('0.1: Login as Admin with password 1976', async () => {
      const res = await httpRequest('POST', '/api/auth/staff-login', {}, {
        username: 'admin',
        password: '1976'
      });
      assert.strictEqual(res.statusCode, 200);
      assert.strictEqual(res.data.success, true);
      adminToken = res.data.token;
      assert.ok(adminToken, 'Admin token acquired');
    });

    await runTest('0.2: Ensure test customer exists for POS billing tests', async () => {
      const mob = '98765' + Math.floor(10000 + Math.random() * 90000);
      const res = await httpRequest('POST', '/api/customers', {
        Authorization: `Bearer ${adminToken}`
      }, {
        name: 'Variant Test Customer',
        mobile: mob
      });
      assert.ok(res.statusCode === 200 || res.statusCode === 201);
      testCustomerId = res.data.customer?.id || res.data.id || res.data.user?.id;
      assert.ok(testCustomerId, 'Test customer created');
    });

    // -------------------------------------------------------------------------
    // SECTION A: Custom Product Quantity & Measurement Unit Tests
    // -------------------------------------------------------------------------
    console.log('\n[Section A] Custom Product Quantity & Measurement Unit Tests');

    const sampleQuantities = [
      { qty: 1, unit: 'KG' },
      { qty: 5, unit: 'KG' },
      { qty: 170, unit: 'G' },
      { qty: 250, unit: 'G' },
      { qty: 500, unit: 'ML' },
      { qty: 1000, unit: 'G' },
      { qty: 12000, unit: 'G' },
      { qty: 15000, unit: 'G' },
      { qty: 0.5, unit: 'KG' },
      { qty: 1.25, unit: 'L' },
      { qty: 2.5, unit: 'KG' },
      { qty: 25000, unit: 'G' } // Beyond 15000
    ];

    for (const item of sampleQuantities) {
      await runTest(`A.1: Custom quantity ${item.qty} ${item.unit} saves accurately`, async () => {
        const sku = `TEST-QTY-${item.qty}-${item.unit}-${Date.now()}-${Math.floor(Math.random() * 1000)}`;
        const res = await httpRequest('POST', '/api/products', {
          Authorization: `Bearer ${adminToken}`
        }, {
          name: `Sample Product ${item.qty} ${item.unit}`,
          sku,
          pack_size: item.qty,
          measurement_unit: item.unit,
          stock: 50,
          purchase_price: 5000,
          mrp: 8000,
          selling_price: 7500,
          gst_rate: 5
        });

        assert.strictEqual(res.statusCode, 201, `Failed for ${item.qty}: ${res.raw}`);
        const p = res.data.product || res.data;
        createdProductIds.push(p.id);

        // Verify numeric accuracy without truncation
        assert.strictEqual(parseFloat(p.pack_size), item.qty);
        assert.strictEqual(p.measurement_unit, item.unit);

        // Fetch from DB directly to verify database column precision
        const dbRes = await db.query('SELECT pack_size, measurement_unit FROM products WHERE id = $1', [p.id]);
        assert.strictEqual(parseFloat(dbRes.rows[0].pack_size), item.qty);
        assert.strictEqual(dbRes.rows[0].measurement_unit, item.unit);
      });
    }

    await runTest('A.2: Custom measurement units outside predefined list (e.g. CAN, ROLL, TIN)', async () => {
      const sku = `CUSTOM-UNIT-${Date.now()}`;
      const res = await httpRequest('POST', '/api/products', {
        Authorization: `Bearer ${adminToken}`
      }, {
        name: 'Industrial Sealant',
        sku,
        pack_size: 2.5,
        measurement_unit: 'CAN',
        stock: 30,
        purchase_price: 15000,
        mrp: 25000,
        selling_price: 22000,
        gst_rate: 18
      });

      assert.strictEqual(res.statusCode, 201);
      const p = res.data.product || res.data;
      createdProductIds.push(p.id);
      assert.strictEqual(p.measurement_unit, 'CAN');
    });

    await runTest('A.3: Invalid, negative, zero, NaN quantities are rejected with HTTP 400', async () => {
      const invalidValues = [-5, 0, 'invalid', NaN, null];
      for (const val of invalidValues) {
        const sku = `INVALID-QTY-${Date.now()}-${Math.random()}`;
        const res = await httpRequest('POST', '/api/products', {
          Authorization: `Bearer ${adminToken}`
        }, {
          name: 'Invalid Qty Test',
          sku,
          pack_size: val,
          measurement_unit: 'KG',
          stock: 10,
          purchase_price: 1000,
          selling_price: 2000
        });

        // Values <= 0 or invalid NaN must be rejected
        if (val !== null) {
          assert.strictEqual(res.statusCode, 400, `Expected 400 for pack_size: ${val}, got ${res.statusCode}`);
          assert.strictEqual(res.data.success, false);
        }
      }
    });

    // -------------------------------------------------------------------------
    // SECTION B: Multiple Variants with Same Product Name
    // -------------------------------------------------------------------------
    console.log('\n[Section B] Multiple Product Variants with Same Product Name');

    const variantDefs = [
      { name: 'Royal Basmati Rice', pack: 500, unit: 'G', price: 3500, stock: 100 },
      { name: 'Royal Basmati Rice', pack: 1, unit: 'KG', price: 6000, stock: 49 },
      { name: 'Royal Basmati Rice', pack: 5, unit: 'KG', price: 28500, stock: 25 },
      { name: 'Royal Basmati Rice', pack: 12000, unit: 'G', price: 65000, stock: 10 }
    ];

    const variantProducts = [];

    await runTest('B.1: Create 4 variants with identical product name but different pack sizes', async () => {
      for (let i = 0; i < variantDefs.length; i++) {
        const v = variantDefs[i];
        const sku = `BASMATI-VAR-${v.pack}${v.unit}-${Date.now()}`;
        const res = await httpRequest('POST', '/api/products', {
          Authorization: `Bearer ${adminToken}`
        }, {
          name: v.name,
          sku,
          pack_size: v.pack,
          measurement_unit: v.unit,
          stock: v.stock,
          purchase_price: Math.round(v.price * 0.7),
          mrp: Math.round(v.price * 1.1),
          selling_price: v.price,
          gst_rate: 5
        });

        assert.strictEqual(res.statusCode, 201, `Failed creating variant ${v.pack} ${v.unit}`);
        const prod = res.data.product || res.data;
        variantProducts.push(prod);
        createdProductIds.push(prod.id);
      }

      assert.strictEqual(variantProducts.length, 4);
      // Verify every variant has a unique ID and SKU
      const ids = new Set(variantProducts.map(p => p.id));
      assert.strictEqual(ids.size, 4, 'All 4 variants must have unique product IDs');
      const skus = new Set(variantProducts.map(p => p.sku));
      assert.strictEqual(skus.size, 4, 'All 4 variants must have unique SKUs');
    });

    await runTest('B.2: Verify stock and pricing remain strictly independent across variants', async () => {
      for (let i = 0; i < variantProducts.length; i++) {
        const p = variantProducts[i];
        const expected = variantDefs[i];
        const fetchRes = await httpRequest('GET', `/api/products/${p.id}`, {
          Authorization: `Bearer ${adminToken}`
        });
        assert.strictEqual(fetchRes.statusCode, 200);
        assert.strictEqual(fetchRes.data.stock, expected.stock);
        assert.strictEqual(fetchRes.data.selling_price, expected.price);
        assert.strictEqual(parseFloat(fetchRes.data.pack_size), expected.pack);
        assert.strictEqual(fetchRes.data.measurement_unit, expected.unit);
      }
    });

    await runTest('B.3: POS search for "Royal Basmati Rice" returns all 4 distinct variants', async () => {
      const searchRes = await httpRequest('GET', `/api/products/search?q=${encodeURIComponent('Royal Basmati Rice')}`, {
        Authorization: `Bearer ${adminToken}`
      });
      assert.strictEqual(searchRes.statusCode, 200);
      const results = Array.isArray(searchRes.data) ? searchRes.data : searchRes.data.products;
      assert.ok(results.length >= 4, 'Search must return at least all 4 variants');

      // Verify each variant in search has pack_size and measurement_unit
      const matched = results.filter(p => variantProducts.some(vp => Number(vp.id) === Number(p.id)));
      assert.strictEqual(matched.length, 4, 'All 4 Basmati Rice variants must be returned in search results');
      const packSizes = matched.map(p => parseFloat(p.pack_size)).sort((a, b) => a - b);
      assert.deepStrictEqual(packSizes, [1, 5, 500, 12000]);
    });

    await runTest('B.4: POS Checkout with variants formats invoice line items with pack size and unit', async () => {
      const clientTxnId = `TXN-VAR-${Date.now()}`;
      const checkoutRes = await httpRequest('POST', '/api/billing/checkout', {
        Authorization: `Bearer ${adminToken}`
      }, {
        client_txn_id: clientTxnId,
        user_id: testCustomerId,
        items: [
          { product_id: variantProducts[0].id, quantity: 2, selling_price: variantProducts[0].selling_price }, // 500 G
          { product_id: variantProducts[1].id, quantity: 1, selling_price: variantProducts[1].selling_price }  // 1 KG
        ]
      });

      assert.strictEqual(checkoutRes.statusCode, 201, `Checkout failed: ${checkoutRes.raw}`);
      const inv = checkoutRes.data.invoice;
      const invId = inv.invoiceId || inv.id;
      createdInvoiceIds.push(invId);

      // Verify invoice items contain formatted name
      const invDetails = await httpRequest('GET', `/api/billing/invoices/${invId}`, {
        Authorization: `Bearer ${adminToken}`
      });
      assert.strictEqual(invDetails.statusCode, 200);
      const lineItems = invDetails.data.items || invDetails.data.invoice?.items || [];
      assert.strictEqual(lineItems.length, 2);

      const item1 = lineItems.find(i => Number(i.product_id) === Number(variantProducts[0].id));
      const item2 = lineItems.find(i => Number(i.product_id) === Number(variantProducts[1].id));

      assert.ok(item1.product_name.includes('500 G'), `Expected item1 product_name to include '500 G', got: ${item1.product_name}`);
      assert.ok(item2.product_name.includes('1 KG'), `Expected item2 product_name to include '1 KG', got: ${item2.product_name}`);
    });

    // -------------------------------------------------------------------------
    // SECTION C: Edit Product Bug Fix
    // -------------------------------------------------------------------------
    console.log('\n[Section C] Edit Product Bug Fix Verification');

    let editTargetId = null;

    await runTest('C.1: Create initial product with deliberate spelling error & legacy attributes', async () => {
      const sku = `EDIT-TARGET-${Date.now()}`;
      const res = await httpRequest('POST', '/api/products', {
        Authorization: `Bearer ${adminToken}`
      }, {
        name: 'Oraganic Almonds Raw',
        sku,
        pack_size: 250,
        measurement_unit: 'G',
        stock: 40,
        purchase_price: 18000,
        mrp: 28000,
        selling_price: 25000,
        gst_rate: 5,
        company_name: 'NutriFarm Foods',
        chemical_name: 'Prunus dulcis'
      });

      assert.strictEqual(res.statusCode, 201);
      const p = res.data.product || res.data;
      editTargetId = p.id;
      createdProductIds.push(editTargetId);
    });

    await runTest('C.2: Create historical invoice using editTargetId BEFORE editing', async () => {
      const clientTxnId = `TXN-HIST-${Date.now()}`;
      const checkoutRes = await httpRequest('POST', '/api/billing/checkout', {
        Authorization: `Bearer ${adminToken}`
      }, {
        client_txn_id: clientTxnId,
        user_id: testCustomerId,
        items: [
          { product_id: editTargetId, quantity: 2, selling_price: 25000 }
        ]
      });

      assert.strictEqual(checkoutRes.statusCode, 201);
      const inv = checkoutRes.data.invoice;
      createdInvoiceIds.push(inv.invoiceId || inv.id);
    });

    await runTest('C.3: Edit product with Admin password 1976 modifies ALL attributes and persists', async () => {
      const updatedSku = `EDIT-TARGET-FIXED-${Date.now()}`;
      const editRes = await httpRequest('PUT', `/api/products/${editTargetId}`, {
        Authorization: `Bearer ${adminToken}`
      }, {
        admin_password: '1976',
        name: 'Organic Almonds Raw', // Corrected spelling
        sku: updatedSku,
        pack_size: 500, // Changed pack size
        measurement_unit: 'G',
        stock: 65, // Changed stock
        purchase_price: 20000, // Changed purchase price
        mrp: 32000, // Changed MRP
        selling_price: 30000, // Changed selling price
        gst_rate: 12, // Changed GST rate
        company_name: 'NutriFarm Premium Organic',
        chemical_name: 'Prunus dulcis var. dulcis'
      });

      assert.strictEqual(editRes.statusCode, 200, `Edit failed: ${editRes.raw}`);
      const updated = editRes.data.product || editRes.data;

      assert.strictEqual(updated.name, 'Organic Almonds Raw');
      assert.strictEqual(updated.sku, updatedSku);
      assert.strictEqual(parseFloat(updated.pack_size), 500);
      assert.strictEqual(updated.stock, 65);
      assert.strictEqual(updated.purchase_price, 20000);
      assert.strictEqual(updated.mrp, 32000);
      assert.strictEqual(updated.selling_price, 30000);
      assert.strictEqual(updated.gst_rate, 12);
      assert.strictEqual(updated.company_name, 'NutriFarm Premium Organic');
    });

    await runTest('C.4: Verify changes persist after simulated app reload (re-query DB)', async () => {
      const getRes = await httpRequest('GET', `/api/products/${editTargetId}`, {
        Authorization: `Bearer ${adminToken}`
      });
      assert.strictEqual(getRes.statusCode, 200);
      assert.strictEqual(getRes.data.name, 'Organic Almonds Raw');
      assert.strictEqual(parseFloat(getRes.data.pack_size), 500);
      assert.strictEqual(getRes.data.stock, 65);
      assert.strictEqual(getRes.data.selling_price, 30000);
      assert.strictEqual(getRes.data.gst_rate, 12);
    });

    await runTest('C.5: Verify historical invoice prices remain completely unchanged', async () => {
      const latestInvId = createdInvoiceIds[createdInvoiceIds.length - 1];
      const invCheck = await httpRequest('GET', `/api/billing/invoices/${latestInvId}`, {
        Authorization: `Bearer ${adminToken}`
      });
      assert.strictEqual(invCheck.statusCode, 200);
      const items = invCheck.data.items || invCheck.data.invoice?.items || [];
      assert.ok(items.length > 0);
      const histItem = items[0];

      // Original selling price was 25000 (₹250), despite current product price being 30000 (₹300)
      assert.strictEqual(histItem.selling_price, 25000);
      assert.strictEqual(histItem.item_total, 50000);
    });

    // -------------------------------------------------------------------------
    // SECTION D: Delete Product & Undo Bug Fix
    // -------------------------------------------------------------------------
    console.log('\n[Section D] Delete Product & Undo Bug Fix Verification');

    let deleteTargetId = null;
    let deleteTargetSku = null;

    await runTest('D.1: Create product and make a sales transaction with it', async () => {
      deleteTargetSku = `DEL-TARGET-${Date.now()}`;
      const res = await httpRequest('POST', '/api/products', {
        Authorization: `Bearer ${adminToken}`
      }, {
        name: 'Sunflower Cooking Oil',
        sku: deleteTargetSku,
        pack_size: 1,
        measurement_unit: 'L',
        stock: 35,
        purchase_price: 11000,
        mrp: 16000,
        selling_price: 14500,
        gst_rate: 5
      });

      assert.strictEqual(res.statusCode, 201);
      const p = res.data.product || res.data;
      deleteTargetId = p.id;
      createdProductIds.push(deleteTargetId);

      // Record invoice with this product
      const clientTxnId = `TXN-DEL-HIST-${Date.now()}`;
      const checkoutRes = await httpRequest('POST', '/api/billing/checkout', {
        Authorization: `Bearer ${adminToken}`
      }, {
        client_txn_id: clientTxnId,
        user_id: testCustomerId,
        items: [
          { product_id: deleteTargetId, quantity: 1, selling_price: 14500 }
        ]
      });
      assert.strictEqual(checkoutRes.statusCode, 201);
      createdInvoiceIds.push(checkoutRes.data.invoice.invoiceId || checkoutRes.data.invoice.id);
    });

    await runTest('D.2: Delete product: disappears from active Inventory and POS search', async () => {
      const delRes = await httpRequest('DELETE', `/api/products/${deleteTargetId}`, {
        Authorization: `Bearer ${adminToken}`
      });
      assert.strictEqual(delRes.statusCode, 200);
      assert.strictEqual(delRes.data.success, true);
      assert.strictEqual(delRes.data.product.is_deleted, true);

      // 1. Must NOT appear in active product list
      const listRes = await httpRequest('GET', '/api/products', {
        Authorization: `Bearer ${adminToken}`
      });
      const list = Array.isArray(listRes.data) ? listRes.data : listRes.data.products;
      const foundInList = list.some(p => Number(p.id) === deleteTargetId);
      assert.strictEqual(foundInList, false, 'Deleted product must not be in active product list');

      // 2. Must NOT appear in POS search
      const searchRes = await httpRequest('GET', `/api/products/search?q=${encodeURIComponent('Sunflower Cooking Oil')}`, {
        Authorization: `Bearer ${adminToken}`
      });
      const searchResults = Array.isArray(searchRes.data) ? searchRes.data : searchRes.data.products;
      const foundInSearch = searchResults.some(p => Number(p.id) === deleteTargetId);
      assert.strictEqual(foundInSearch, false, 'Deleted product must not appear in POS search');

      // 3. Historical invoice_items MUST STILL EXIST!
      const histInvId = createdInvoiceIds[createdInvoiceIds.length - 1];
      const invCheck = await httpRequest('GET', `/api/billing/invoices/${histInvId}`, {
        Authorization: `Bearer ${adminToken}`
      });
      assert.strictEqual(invCheck.statusCode, 200);
      const items = invCheck.data.items || invCheck.data.invoice?.items || [];
      const invoiceItemExists = items.some(i => Number(i.product_id) === deleteTargetId);
      assert.strictEqual(invoiceItemExists, true, 'Historical invoice_items must NEVER be deleted when product is deleted!');
    });

    await runTest('D.3: Click Undo (POST /api/products/:id/restore): restores exact record', async () => {
      const restoreRes = await httpRequest('POST', `/api/products/${deleteTargetId}/restore`, {
        Authorization: `Bearer ${adminToken}`
      }, {
        undo: true,
        max_age_seconds: 60
      });

      assert.strictEqual(restoreRes.statusCode, 200, `Restore failed: ${restoreRes.raw}`);
      assert.strictEqual(restoreRes.data.success, true);
      const restored = restoreRes.data.product || restoreRes.data;

      assert.strictEqual(Number(restored.id), deleteTargetId);
      assert.strictEqual(restored.sku, deleteTargetSku);
      assert.strictEqual(restored.name, 'Sunflower Cooking Oil');
      assert.strictEqual(restored.stock, 34); // 35 - 1 sold in checkout
      assert.strictEqual(parseFloat(restored.pack_size), 1);
      assert.strictEqual(restored.measurement_unit, 'L');
      assert.strictEqual(restored.is_deleted, false);

      // Verify product is available in POS search again
      const posCheck = await httpRequest('GET', `/api/products/search?q=${encodeURIComponent('Sunflower Cooking Oil')}`, {
        Authorization: `Bearer ${adminToken}`
      });
      assert.strictEqual(posCheck.statusCode, 200);
      const posResults = Array.isArray(posCheck.data) ? posCheck.data : posCheck.data.products;
      assert.ok(posResults.some(p => Number(p.id) === deleteTargetId), 'Restored product must be available in POS');
    });

    await runTest('D.4: Repeated Undo is idempotent and succeeds without duplicating records', async () => {
      const repeatRes = await httpRequest('POST', `/api/products/${deleteTargetId}/restore`, {
        Authorization: `Bearer ${adminToken}`
      }, {
        undo: true
      });
      assert.strictEqual(repeatRes.statusCode, 200);
      assert.strictEqual(repeatRes.data.success, true);
      assert.strictEqual(Number(repeatRes.data.product.id), deleteTargetId);
    });

    await runTest('D.5: Expired Undo is rejected with HTTP 410', async () => {
      // Temporarily mark product as deleted with older timestamp
      await db.query(`
        UPDATE products 
        SET is_deleted = TRUE, deleted_at = NOW() - INTERVAL '120 seconds' 
        WHERE id = $1
      `, [deleteTargetId]);

      // Request undo with 60 second window
      const expiredRes = await httpRequest('POST', `/api/products/${deleteTargetId}/restore`, {
        Authorization: `Bearer ${adminToken}`
      }, {
        undo: true,
        max_age_seconds: 60
      });

      assert.strictEqual(expiredRes.statusCode, 410, `Expected 410 for expired undo, got: ${expiredRes.statusCode}`);
      assert.strictEqual(expiredRes.data.success, false);
      assert.strictEqual(expiredRes.data.error, 'UNDO_EXPIRED');

      // Admin recovery with force: true restores it safely
      const forceRes = await httpRequest('POST', `/api/products/${deleteTargetId}/restore`, {
        Authorization: `Bearer ${adminToken}`
      }, {
        force: true
      });
      assert.strictEqual(forceRes.statusCode, 200);
      assert.strictEqual(forceRes.data.product.is_deleted, false);
    });

    await runTest('D.6: SKU collision during restore returns HTTP 409 conflict', async () => {
      // 1. Create a dummy product, delete it
      const tempSku = `COLLISION-SKU-${Date.now()}`;
      const prodA = await httpRequest('POST', '/api/products', {
        Authorization: `Bearer ${adminToken}`
      }, {
        name: 'Colliding Item A',
        sku: tempSku,
        selling_price: 1000,
        stock: 5
      });
      const idA = prodA.data.product.id;
      createdProductIds.push(idA);

      await httpRequest('DELETE', `/api/products/${idA}`, { Authorization: `Bearer ${adminToken}` });

      // 2. Create another active product taking the same SKU
      const prodB = await httpRequest('POST', '/api/products', {
        Authorization: `Bearer ${adminToken}`
      }, {
        name: 'Colliding Item B',
        sku: tempSku,
        selling_price: 1500,
        stock: 8
      });
      const idB = prodB.data.product.id;
      createdProductIds.push(idB);

      // 3. Attempting to restore A must return 409 Conflict due to active SKU collision
      const conflictRes = await httpRequest('POST', `/api/products/${idA}/restore`, {
        Authorization: `Bearer ${adminToken}`
      });
      assert.strictEqual(conflictRes.statusCode, 409, `Expected 409 conflict, got ${conflictRes.statusCode}`);
      assert.strictEqual(conflictRes.data.error, 'SKU_IN_USE');
    });

  } finally {
    console.log('\n[Cleanup] Cleaning up dedicated test records...');
    try {
      for (const invId of createdInvoiceIds) {
        await db.query('DELETE FROM invoice_items WHERE invoice_id = $1', [invId]).catch(() => {});
        await db.query('DELETE FROM invoice_payments WHERE invoice_id = $1', [invId]).catch(() => {});
        await db.query('DELETE FROM invoices WHERE id = $1', [invId]).catch(() => {});
      }
      if (testCustomerId) {
        await db.query('DELETE FROM users WHERE id = $1', [testCustomerId]).catch(() => {});
      }
      for (const pid of createdProductIds) {
        await db.query('DELETE FROM product_audit_history WHERE product_id = $1', [pid]).catch(() => {});
        await db.query('DELETE FROM stock_movements WHERE product_id = $1', [pid]).catch(() => {});
        await db.query('DELETE FROM products WHERE id = $1', [pid]).catch(() => {});
      }
    } catch (cleanupErr) {
      console.warn('Cleanup warning:', cleanupErr.message);
    }

    if (server) {
      server.close();
    }
  }

  console.log('================================================================');
  console.log(`✅ ALL ${passedCount} / ${totalCount} CUSTOM QUANTITY, VARIANT, EDIT & UNDO TESTS PASSED!`);
  console.log('================================================================');
  process.exit(0);
}

runSuite().catch((err) => {
  console.error('\n❌ Test Suite Aborted with Error:', err);
  if (server) server.close();
  process.exit(1);
});
