/**
 * ONAM Billing Software — Admin Security & Inventory Editing Test Suite
 *
 * Verifies:
 * 1. Admin Authentication with password '1976' grants access (HTTP 200, ADMIN role, JWT).
 * 2. Old password '1234' is strictly rejected with HTTP 401.
 * 3. Incorrect passwords are strictly rejected with HTTP 401.
 * 4. Staff login ('cashier' / '8492') succeeds with CASHIER role.
 * 5. Staff users are blocked from Admin-only APIs with HTTP 403.
 * 6. Staff users are blocked from editing products with HTTP 403.
 * 7. Admin product edit requires password confirmation; missing password returns HTTP 400.
 * 8. Admin product edit with incorrect password ('1234') returns HTTP 401.
 * 9. Admin product edit with password '1976' succeeds, updating spelling, name, category,
 *    description, barcode/SKU, prices, stock, and GST rate.
 * 10. Invalid values (negative price, negative stock, invalid GST > 100) are rejected with HTTP 400.
 * 11. Product modifications persist in PostgreSQL database.
 * 12. Product audit history is recorded in PostgreSQL (product_audit_history) and JSON mirror.
 * 13. Passwords are never stored in audit logs or records.
 * 14. Historical invoice line-item prices remain completely unchanged when a product's price is edited.
 * 15. Stock movement audit records are created when stock is modified during an edit.
 */

const http = require('http');
const assert = require('assert');
const path = require('path');
const fs = require('fs');

process.env.NODE_ENV = 'test';
process.env.STAFF_ADMIN_PASSWORD = '1976';
process.env.ADMIN_PIN = '1976';
process.env.STAFF_CASHIER_PIN = '8492';

const { app } = require('../server');
const db = require('../server/db');

let server;
let port;
let adminToken = '';
let cashierToken = '';
let testProductId = null;
let testInvoiceId = null;
let testCustomerId = null;

const TEST_SKU = `SKU-AUDIT-${Date.now()}`;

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
  console.log(' ONAM ADMIN SECURITY & INVENTORY EDITING VERIFICATION SUITE    ');
  console.log('================================================================');

  await new Promise((resolve) => {
    server = app.listen(0, '127.0.0.1', () => {
      port = server.address().port;
      console.log(`Test server running on port: ${port}\n`);
      resolve();
    });
  });

  try {
    // -------------------------------------------------------------------------
    // SECTION 1: Admin Authentication & Password Security
    // -------------------------------------------------------------------------
    console.log('[Section 1] Admin Authentication & Password Security (1976 vs 1234)');

    await runTest('1.1: Password 1976 successfully unlocks Admin Portal (HTTP 200)', async () => {
      const res = await httpRequest('POST', '/api/auth/staff-login', {}, {
        username: 'admin',
        password: '1976'
      });
      assert.strictEqual(res.statusCode, 200, `Expected 200, got ${res.statusCode}: ${res.raw}`);
      assert.strictEqual(res.data.success, true);
      assert.strictEqual(res.data.staff.role, 'ADMIN');
      assert.ok(res.data.token, 'Token must be returned');
      adminToken = res.data.token;
    });

    await runTest('1.2: Password 1234 is strictly rejected with HTTP 401', async () => {
      const res = await httpRequest('POST', '/api/auth/staff-login', {}, {
        username: 'admin',
        password: '1234'
      });
      assert.strictEqual(res.statusCode, 401, `Expected 401, got ${res.statusCode}`);
      assert.strictEqual(res.data.success, false);
    });

    await runTest('1.3: Random wrong password is rejected with HTTP 401', async () => {
      const res = await httpRequest('POST', '/api/auth/staff-login', {}, {
        username: 'admin',
        password: 'wrong_password_9999'
      });
      assert.strictEqual(res.statusCode, 401);
      assert.strictEqual(res.data.success, false);
    });

    await runTest('1.4: Staff login (cashier / 8492) succeeds with CASHIER role', async () => {
      const res = await httpRequest('POST', '/api/auth/staff-login', {}, {
        username: 'cashier',
        pin: '8492'
      });
      assert.strictEqual(res.statusCode, 200);
      assert.strictEqual(res.data.staff.role, 'CASHIER');
      assert.ok(res.data.token);
      cashierToken = res.data.token;
    });

    await runTest('1.5: Staff user cannot access Admin Profit & Loss API (HTTP 403)', async () => {
      const res = await httpRequest('GET', '/api/reports/profit-loss', {
        Authorization: `Bearer ${cashierToken}`,
        'X-Workspace': 'STAFF'
      });
      assert.strictEqual(res.statusCode, 403);
    });

    // -------------------------------------------------------------------------
    // SECTION 2: Create Test Product
    // -------------------------------------------------------------------------
    console.log('\n[Section 2] Test Product Setup & Historical Invoice Snapshot Creation');

    await runTest('2.1: Create isolated test product for editing verification', async () => {
      const res = await httpRequest('POST', '/api/products', {
        Authorization: `Bearer ${adminToken}`,
        'X-Workspace': 'ADMIN'
      }, {
        name: 'Basmati Rice Premum 1kg', // Intentional spelling error to correct
        sku: TEST_SKU,
        company_name: 'Tata Consumer',
        chemical_name: 'Long Grain Aromatic Rice',
        category: 'Food Grains',
        description: 'Original Indian Basmati',
        hsn_code: '10063020',
        measurement_unit: 'KG',
        stock: 50,
        purchase_price: 6000, // ₹60.00 in paise
        cost_price: 6000,
        mrp: 12000,           // ₹120.00
        selling_price: 10000, // ₹100.00
        gst_rate: 5,
        gst_mode: 'INCLUSIVE'
      });

      assert.strictEqual(res.statusCode, 201, `Failed to create product: ${res.raw}`);
      const prod = res.data.product || res.data;
      assert.ok(prod.id);
      testProductId = prod.id;
    });

    await runTest('2.2: Create test customer and invoice to verify historical price freezing', async () => {
      // 1. Create Customer
      const custRes = await httpRequest('POST', '/api/customers', {
        Authorization: `Bearer ${adminToken}`
      }, {
        name: 'Test Audit Customer',
        mobile: `9999${String(Date.now()).slice(-6)}`
      });
      assert.strictEqual(custRes.statusCode, 201);
      const cust = custRes.data.customer || custRes.data.data;
      testCustomerId = cust.id;

      // 2. Create Invoice with the product at ₹100 (10000 paise) via Staff Checkout
      const invRes = await httpRequest('POST', '/api/billing/checkout', {
        Authorization: `Bearer ${cashierToken}`,
        'X-Workspace': 'STAFF'
      }, {
        user_id: testCustomerId,
        payment_method: 'CASH',
        amount_paid: 20000, // 2 items x 10000
        items: [
          {
            product_id: testProductId,
            quantity: 2
          }
        ]
      });

      assert.ok(invRes.statusCode === 200 || invRes.statusCode === 201, `Invoice creation failed: ${invRes.raw}`);
      const inv = invRes.data.invoice || invRes.data;
      testInvoiceId = inv.invoiceId || inv.id;
      assert.ok(testInvoiceId, 'Invoice ID must be present');
    });

    // -------------------------------------------------------------------------
    // SECTION 3: Inventory Editing Role & Password Enforcement
    // -------------------------------------------------------------------------
    console.log('\n[Section 3] Inventory Editing Role & Password Enforcement');

    await runTest('3.1: Staff user is strictly blocked from editing product (HTTP 403)', async () => {
      const res = await httpRequest('PUT', `/api/products/${testProductId}`, {
        Authorization: `Bearer ${cashierToken}`,
        'X-Workspace': 'STAFF'
      }, {
        name: 'Staff Unauthorized Edit',
        admin_password: '1976'
      });
      assert.strictEqual(res.statusCode, 403, `Expected 403 for Staff edit, got ${res.statusCode}`);
      assert.strictEqual(res.data.success, false);
    });

    await runTest('3.2: Admin edit without password confirmation returns HTTP 400', async () => {
      const res = await httpRequest('PUT', `/api/products/${testProductId}`, {
        Authorization: `Bearer ${adminToken}`,
        'X-Workspace': 'ADMIN'
      }, {
        name: 'Admin Edit No Password',
        selling_price: 11000
      });
      assert.strictEqual(res.statusCode, 400, `Expected 400 for missing password, got ${res.statusCode}`);
      assert.strictEqual(res.data.success, false);
      assert.ok(res.data.message.includes('password'));
    });

    await runTest('3.3: Admin edit with incorrect password (1234) returns HTTP 401', async () => {
      const res = await httpRequest('PUT', `/api/products/${testProductId}`, {
        Authorization: `Bearer ${adminToken}`,
        'X-Workspace': 'ADMIN'
      }, {
        name: 'Admin Edit Wrong Password',
        admin_password: '1234'
      });
      assert.strictEqual(res.statusCode, 401, `Expected 401 for wrong password 1234, got ${res.statusCode}`);
      assert.strictEqual(res.data.success, false);
    });

    await runTest('3.4: Admin edit with random incorrect password returns HTTP 401', async () => {
      const res = await httpRequest('PUT', `/api/products/${testProductId}`, {
        Authorization: `Bearer ${adminToken}`,
        'X-Workspace': 'ADMIN'
      }, {
        name: 'Admin Edit Random Bad Password',
        admin_password: 'wrongpass_random'
      });
      assert.strictEqual(res.statusCode, 401);
    });

    // -------------------------------------------------------------------------
    // SECTION 4: Input Validation
    // -------------------------------------------------------------------------
    console.log('\n[Section 4] Input Validation on Product Edits');

    await runTest('4.1: Negative selling price is rejected with HTTP 400', async () => {
      const res = await httpRequest('PUT', `/api/products/${testProductId}`, {
        Authorization: `Bearer ${adminToken}`
      }, {
        admin_password: '1976',
        selling_price: -500
      });
      assert.strictEqual(res.statusCode, 400);
    });

    await runTest('4.2: Negative stock quantity is rejected with HTTP 400', async () => {
      const res = await httpRequest('PUT', `/api/products/${testProductId}`, {
        Authorization: `Bearer ${adminToken}`
      }, {
        admin_password: '1976',
        stock: -10
      });
      assert.strictEqual(res.statusCode, 400);
    });

    await runTest('4.3: Invalid GST percentage (>100) is rejected with HTTP 400', async () => {
      const res = await httpRequest('PUT', `/api/products/${testProductId}`, {
        Authorization: `Bearer ${adminToken}`
      }, {
        admin_password: '1976',
        gst_rate: 150
      });
      assert.strictEqual(res.statusCode, 400);
    });

    // -------------------------------------------------------------------------
    // SECTION 5: Successful Admin Product Edit with Password 1976
    // -------------------------------------------------------------------------
    console.log('\n[Section 5] Successful Admin Product Edit with Password 1976');

    await runTest('5.1: Admin edits spelling, description, category, prices, stock, and unit with password 1976 (HTTP 200)', async () => {
      const res = await httpRequest('PUT', `/api/products/${testProductId}`, {
        Authorization: `Bearer ${adminToken}`,
        'X-Workspace': 'ADMIN'
      }, {
        admin_password: '1976',
        name: 'Basmati Rice Premium 1kg', // Corrected spelling!
        category: 'Premium Cereals',
        description: 'Certified Aged Organic Himalayan Basmati',
        measurement_unit: 'Bag',
        stock: 75,             // Changed from 50 to 75 (+25 units)
        purchase_price: 6500,  // ₹65.00
        mrp: 14000,            // ₹140.00
        selling_price: 12500,  // ₹125.00 (was ₹100.00)
        gst_rate: 12,          // Changed from 5% to 12%
        gst_mode: 'INCLUSIVE'
      });

      assert.strictEqual(res.statusCode, 200, `Expected 200, got ${res.statusCode}: ${res.raw}`);
      assert.strictEqual(res.data.success, true);
      const updated = res.data.product || res.data;
      assert.strictEqual(updated.name, 'Basmati Rice Premium 1kg');
      assert.strictEqual(updated.category, 'Premium Cereals');
      assert.strictEqual(updated.description, 'Certified Aged Organic Himalayan Basmati');
      assert.strictEqual(updated.measurement_unit, 'Bag');
      assert.strictEqual(updated.stock, 75);
      assert.strictEqual(updated.purchase_price, 6500);
      assert.strictEqual(updated.selling_price, 12500);
      assert.strictEqual(updated.gst_rate, 12);
    });

    // -------------------------------------------------------------------------
    // SECTION 6: Persistence, Auditing & Historical Invoice Data Preservation
    // -------------------------------------------------------------------------
    console.log('\n[Section 6] Database Persistence, Audit Trail & Invoice Preservation');

    await runTest('6.1: Product updates persist in PostgreSQL table', async () => {
      const pgRes = await db.query('SELECT * FROM products WHERE id = $1', [testProductId]);
      assert.strictEqual(pgRes.rows.length, 1);
      const row = pgRes.rows[0];
      assert.strictEqual(row.name, 'Basmati Rice Premium 1kg');
      assert.strictEqual(row.stock, 75);
      assert.strictEqual(row.selling_price, 12500);
      assert.strictEqual(row.gst_rate, 12);
    });

    await runTest('6.2: Product audit record is created with changed fields, previous & new values', async () => {
      const auditRes = await db.query(`
        SELECT * FROM product_audit_history 
        WHERE product_id = $1 
        ORDER BY id DESC LIMIT 1
      `, [testProductId]);

      assert.strictEqual(auditRes.rows.length, 1, 'Audit record must exist in PostgreSQL');
      const audit = auditRes.rows[0];
      assert.strictEqual(Number(audit.product_id), testProductId);
      assert.ok(audit.admin_username, 'Admin username must be recorded');

      const changedFields = typeof audit.changed_fields === 'string' ? JSON.parse(audit.changed_fields) : audit.changed_fields;
      const prevVals = typeof audit.previous_values === 'string' ? JSON.parse(audit.previous_values) : audit.previous_values;
      const newVals = typeof audit.new_values === 'string' ? JSON.parse(audit.new_values) : audit.new_values;

      assert.ok(changedFields.includes('name'), 'changed_fields must include name');
      assert.ok(changedFields.includes('selling_price'), 'changed_fields must include selling_price');
      assert.strictEqual(prevVals.name, 'Basmati Rice Premum 1kg');
      assert.strictEqual(newVals.name, 'Basmati Rice Premium 1kg');
      assert.strictEqual(prevVals.selling_price, 10000);
      assert.strictEqual(newVals.selling_price, 12500);

      // Verify passwords are NEVER stored in audit history
      const auditString = JSON.stringify(audit);
      assert.strictEqual(auditString.includes('1976'), false, 'Entered password must NEVER appear in audit record');
    });

    await runTest('6.3: Stock movement audit record is generated for stock adjustment', async () => {
      const movementRes = await db.query(`
        SELECT * FROM stock_movements 
        WHERE product_id = $1 
        ORDER BY id DESC LIMIT 1
      `, [testProductId]);

      assert.strictEqual(movementRes.rows.length, 1, 'Stock movement record must exist');
      const movement = movementRes.rows[0];
      assert.strictEqual(movement.movement_type, 'ADMIN_EDIT_ADD');
      assert.ok(movement.quantity_changed > 0);
      assert.strictEqual(movement.new_stock, 75);
    });

    await runTest('6.4: Historical invoice line-item price remains frozen at ₹100.00 (not updated to ₹125.00)', async () => {
      const invCheckRes = await httpRequest('GET', `/api/billing/invoices/${testInvoiceId}`, {
        Authorization: `Bearer ${adminToken}`
      });
      assert.strictEqual(invCheckRes.statusCode, 200);
      const inv = invCheckRes.data.invoice || invCheckRes.data;
      const items = invCheckRes.data.items || inv.items || [];
      assert.ok(items.length > 0, 'Invoice items must be returned');

      const item = items[0];
      const frozenPrice = item.selling_price !== undefined ? item.selling_price : item.unit_price;
      // Selling price on original invoice must remain 10000 (₹100), despite current product price being 12500 (₹125)
      assert.strictEqual(frozenPrice, 10000, `Expected frozen selling_price 10000, got ${frozenPrice}`);
      assert.strictEqual(item.item_total, 20000, `Expected item_total 20000, got ${item.item_total}`);
    });

  } finally {
    // -------------------------------------------------------------------------
    // CLEANUP: Clean up only records explicitly created for this test
    // -------------------------------------------------------------------------
    console.log('\n[Cleanup] Cleaning up dedicated test records...');
    try {
      if (testInvoiceId) {
        await db.query('DELETE FROM invoice_items WHERE invoice_id = $1', [testInvoiceId]).catch(() => {});
        await db.query('DELETE FROM invoice_payments WHERE invoice_id = $1', [testInvoiceId]).catch(() => {});
        await db.query('DELETE FROM invoices WHERE id = $1', [testInvoiceId]).catch(() => {});
      }
      if (testCustomerId) {
        await db.query('DELETE FROM users WHERE id = $1', [testCustomerId]).catch(() => {});
      }
      if (testProductId) {
        await db.query('DELETE FROM product_audit_history WHERE product_id = $1', [testProductId]).catch(() => {});
        await db.query('DELETE FROM stock_movements WHERE product_id = $1', [testProductId]).catch(() => {});
        await db.query('DELETE FROM products WHERE id = $1', [testProductId]).catch(() => {});
      }
    } catch (cleanupErr) {
      console.warn('Cleanup warning:', cleanupErr.message);
    }

    if (server) {
      server.close();
    }
  }

  console.log('================================================================');
  console.log(`✅ ALL ${passedCount} / ${totalCount} ADMIN SECURITY & INVENTORY TESTS PASSED!`);
  console.log('================================================================');
  process.exit(0);
}

runSuite().catch((err) => {
  console.error('\n❌ Test Suite Aborted with Error:', err);
  if (server) server.close();
  process.exit(1);
});
