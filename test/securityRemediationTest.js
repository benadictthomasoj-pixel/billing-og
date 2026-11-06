/**
 * Security Remediation Test Suite — Access Control & Authorization Hardening
 * Verifies:
 * 1. Unauthenticated callers are rejected with HTTP 401 across all protected endpoints.
 * 2. Customer portal tokens are blocked from staff operations with HTTP 403 (privilege escalation prevention).
 * 3. Role-based access control enforces least-privilege: Cashier vs Manager vs Admin.
 * 4. Directory traversal and unsafe filename attempts on export downloads are rejected with HTTP 400.
 * 5. Payout state transitions are strictly enforced (cannot complete/reject already settled payouts).
 * 6. Input validation on customer IDs, payment amounts, and payment methods.
 * 7. Legitimate authorized staff requests succeed with expected responses.
 */

const assert = require('assert');
const http = require('http');
const express = require('express');

const crypto = require('crypto');
const exportRouter = require('../server/routes/export');
const reportsRouter = require('../server/routes/reports');
const payoutsRouter = require('../server/routes/payouts');
const customersRouter = require('../server/routes/customers');
const productsRouter = require('../server/routes/products');
const billingRouter = require('../server/routes/billing');
const setupRouter = require('../server/routes/setup');
const authRouter = require('../server/routes/auth');
const portalAPI = require('../server/routes/portalAPI');
const { validateStartupConfig } = require('../server');
const db = require('../server/db');

console.log('================================================================');
console.log(' Running Complete Security Remediation & Access Control Suite   ');
console.log('================================================================');

const { createStaffToken, ROLES, AUTH_SECRET, resolveAuthSecret, authenticateStaff, requireRole } = require('../server/middleware/auth');
const { getStaffCredentials, constantTimeCompare } = authRouter;

// Generate test tokens with distinct roles
const adminToken = createStaffToken({ userId: 1, username: 'store_admin', role: ROLES.ADMIN });
const managerToken = createStaffToken({ userId: 2, username: 'store_mgr', role: ROLES.STORE_MANAGER });
const cashierToken = createStaffToken({ userId: 3, username: 'store_cashier', role: ROLES.CASHIER });

// Properly signed customer portal token
const customerPayload = JSON.stringify({ userId: 37, mobile: '9965817037', role: 'CUSTOMER', type: 'customer', iat: Date.now(), exp: Date.now() + 3600000 });
const b64Cust = Buffer.from(customerPayload).toString('base64url');
const custSig = crypto.createHmac('sha256', AUTH_SECRET).update(b64Cust).digest('base64url');
const customerToken = `${b64Cust}.${custSig}`;

const app = express();
app.use(express.json());
app.use('/api/v1/export', exportRouter);
app.use('/api/v1/backups', exportRouter);
app.use('/api/reports', reportsRouter);
app.use('/api/v1/reports', reportsRouter);
app.use('/api/payouts', payoutsRouter);
app.use('/api/v1/payouts', payoutsRouter);
app.use('/api/customers', customersRouter);
app.use('/api/v1/customers', customersRouter);
app.use('/api/products', productsRouter);
app.use('/api/v1/products', productsRouter);
app.use('/api/inventory', productsRouter);
app.use('/api/v1/inventory', productsRouter);
app.use('/api/billing', billingRouter);
app.use('/api/v1/billing', billingRouter);
app.use('/api/setup', setupRouter);
app.use('/api/v1/setup', setupRouter);
app.use('/api/auth', authRouter);
app.use('/api/v1/auth', authRouter);
app.use('/api/v1/portal', portalAPI);

app.get('/api/v1/reconnect-db', authenticateStaff, requireRole([ROLES.ADMIN]), (req, res) => {
  res.json({ success: true, message: 'Supabase connection forcefully reset.' });
});

// Helper for HTTP requests
function sendRequest(server, options, postData) {
  return new Promise((resolve, reject) => {
    const port = server.address().port;
    const reqOptions = {
      hostname: '127.0.0.1',
      port,
      path: options.path,
      method: options.method || 'GET',
      headers: options.headers || {}
    };

    if (postData) {
      const dataStr = typeof postData === 'string' ? postData : JSON.stringify(postData);
      reqOptions.headers['Content-Type'] = 'application/json';
      reqOptions.headers['Content-Length'] = Buffer.byteLength(dataStr);
    }

    const req = http.request(reqOptions, (res) => {
      let body = '';
      res.on('data', chunk => body += chunk);
      res.on('end', () => {
        let parsed = null;
        try { parsed = JSON.parse(body); } catch (e) { parsed = body; }
        resolve({ status: res.statusCode, data: parsed });
      });
    });
    req.on('error', reject);
    if (postData) {
      req.write(typeof postData === 'string' ? postData : JSON.stringify(postData));
    }
    req.end();
  });
}

async function runSecurityRemediationSuite() {
  const server = http.createServer(app);
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));

  try {
    // ========================================================================
    // Group 1: Unauthorized Access Verification (Unauthenticated -> HTTP 401)
    // ========================================================================
    console.log('\n[Suite 1] Unauthenticated Callers Denied (HTTP 401 Unauthorized)');
    {
      const unauthEndpoints = [
        { path: '/api/v1/export/excel', method: 'GET', name: 'Export Excel' },
        { path: '/api/v1/export/json', method: 'GET', name: 'Export JSON' },
        { path: '/api/v1/export/download/backup_test.json', method: 'GET', name: 'Export Download' },
        { path: '/api/customers', method: 'GET', name: 'Customer Directory' },
        { path: '/api/customers/37', method: 'GET', name: 'Customer Profile' },
        { path: '/api/customers/37/pay-dues', method: 'POST', name: 'Collect Khata Dues' },
        { path: '/api/reports/dashboard', method: 'GET', name: 'Financial Dashboard' },
        { path: '/api/reports/sales', method: 'GET', name: 'Sales Margin Report' },
        { path: '/api/payouts', method: 'GET', name: 'Payout Requests List' },
        { path: '/api/payouts/1/complete', method: 'POST', name: 'Complete Payout' },
        { path: '/api/payouts/1/reject', method: 'POST', name: 'Reject Payout' },
        { path: '/api/billing/checkout', method: 'POST', name: 'POS Checkout' },
        { path: '/api/billing/invoices', method: 'GET', name: 'Billing Invoices List' },
        { path: '/api/billing/invoices/1', method: 'GET', name: 'Invoice Details' },
        { path: '/api/products', method: 'GET', name: 'Product Catalog List' },
        { path: '/api/products/search?q=rice', method: 'GET', name: 'Product Search' },
        { path: '/api/products', method: 'POST', name: 'Add Product' },
        { path: '/api/products/1', method: 'PUT', name: 'Update Product' },
        { path: '/api/products/1/adjust-stock', method: 'POST', name: 'Adjust Stock' },
        { path: '/api/products/1', method: 'DELETE', name: 'Delete Product' },
        { path: '/api/setup/bill-design', method: 'GET', name: 'Get Bill Design' },
        { path: '/api/setup/bill-design', method: 'POST', name: 'Save Bill Design' },
        { path: '/api/setup/bill-design/reset', method: 'POST', name: 'Reset Bill Design' },
        { path: '/api/v1/backups/excel', method: 'GET', name: 'Backups Excel Alias' },
        { path: '/api/inventory', method: 'GET', name: 'Inventory Alias List' },
        { path: '/api/v1/inventory', method: 'GET', name: 'V1 Inventory Alias' },
        { path: '/api/v1/reconnect-db', method: 'GET', name: 'Emergency Reconnect DB' }
      ];

      for (const ep of unauthEndpoints) {
        const res = await sendRequest(server, { path: ep.path, method: ep.method }, ep.method === 'POST' || ep.method === 'PUT' ? {} : null);
        assert.strictEqual(
          res.status, 
          401, 
          `Unauthenticated request to ${ep.method} ${ep.path} must return 401. Got: ${res.status}`
        );
        assert.strictEqual(res.data.success, false);
        console.log(`  ✓ 401 Unauthorized confirmed on ${ep.name} (${ep.method} ${ep.path})`);
      }
    }

    // ========================================================================
    // Group 2: Privilege Escalation Prevention (Customer Token -> HTTP 403)
    // ========================================================================
    console.log('\n[Suite 2] Customer Token Privilege Escalation Blocked (HTTP 403 Forbidden)');
    {
      const customerForbiddenEndpoints = [
        { path: '/api/v1/export/excel', method: 'GET' },
        { path: '/api/customers', method: 'GET' },
        { path: '/api/reports/dashboard', method: 'GET' },
        { path: '/api/payouts', method: 'GET' },
        { path: '/api/billing/checkout', method: 'POST' },
        { path: '/api/billing/invoices', method: 'GET' },
        { path: '/api/products', method: 'GET' },
        { path: '/api/products', method: 'POST' },
        { path: '/api/setup/bill-design', method: 'POST' },
        { path: '/api/v1/reconnect-db', method: 'GET' },
        { path: '/api/v1/backups/excel', method: 'GET' },
        { path: '/api/inventory', method: 'GET' }
      ];

      for (const ep of customerForbiddenEndpoints) {
        const res = await sendRequest(server, {
          path: ep.path,
          method: ep.method,
          headers: { 'Authorization': `Bearer ${customerToken}` }
        }, ep.method === 'POST' ? {} : null);
        assert.strictEqual(
          res.status, 
          403, 
          `Customer token calling staff endpoint ${ep.path} must be denied with 403. Got: ${res.status}`
        );
        console.log(`  ✓ 403 Forbidden verified: Customer token blocked from ${ep.path}`);
      }
    }

    // ========================================================================
    // Group 3: Role-Based Access Control (RBAC Hierarchy)
    // ========================================================================
    console.log('\n[Suite 3] Role-Based Access Control (Cashier vs Manager vs Admin)');
    {
      // 3.1: Cashier cannot export database dumps (Requires ADMIN)
      const cashierExport = await sendRequest(server, {
        path: '/api/v1/export/excel',
        method: 'GET',
        headers: { 'Authorization': `Bearer ${cashierToken}` }
      });
      assert.strictEqual(cashierExport.status, 403, 'Cashier must be forbidden from downloading database export');
      console.log('  ✓ PASS: Cashier role blocked from export operations (HTTP 403).');

      // 3.2: Cashier cannot view profit margin dashboard (Requires STORE_MANAGER or ADMIN)
      const cashierReports = await sendRequest(server, {
        path: '/api/reports/dashboard',
        method: 'GET',
        headers: { 'Authorization': `Bearer ${cashierToken}` }
      });
      assert.strictEqual(cashierReports.status, 403, 'Cashier must be forbidden from accessing store reports');
      console.log('  ✓ PASS: Cashier role blocked from reports dashboard (HTTP 403).');

      // 3.3: Store Manager cannot approve financial payouts (Requires ADMIN)
      const managerPayout = await sendRequest(server, {
        path: '/api/payouts/1/complete',
        method: 'POST',
        headers: { 'Authorization': `Bearer ${managerToken}` }
      }, { transaction_ref: 'TEST' });
      assert.strictEqual(managerPayout.status, 403, 'Store Manager must be forbidden from approving payouts');
      console.log('  ✓ PASS: Store Manager blocked from financial payout completion (HTTP 403).');

      // 3.4: Cashier product catalog addition (Permitted under Staff Portal specification; deletion strictly ADMIN only)
      const cashierAddProduct = await sendRequest(server, {
        path: '/api/products',
        method: 'POST',
        headers: { 'Authorization': `Bearer ${cashierToken}` }
      }, { name: 'Unauthorized Item', sku: 'UNAUTH-1' });
      assert.ok([201, 400, 409].includes(cashierAddProduct.status), 'Cashier authorized to perform product management in Staff Portal');
      console.log('  ✓ PASS: Cashier authorized for product management (HTTP ' + cashierAddProduct.status + ').');

      // 3.5: Cashier cannot delete products (Requires ADMIN)
      const cashierDeleteProduct = await sendRequest(server, {
        path: '/api/products/1',
        method: 'DELETE',
        headers: { 'Authorization': `Bearer ${cashierToken}` }
      });
      assert.strictEqual(cashierDeleteProduct.status, 403, 'Cashier must be forbidden from deleting products');
      console.log('  ✓ PASS: Cashier blocked from deleting products (HTTP 403).');

      // 3.6: Store Manager cannot delete products (Requires ADMIN)
      const managerDeleteProduct = await sendRequest(server, {
        path: '/api/products/1',
        method: 'DELETE',
        headers: { 'Authorization': `Bearer ${managerToken}` }
      });
      assert.strictEqual(managerDeleteProduct.status, 403, 'Store Manager must be forbidden from deleting products');
      console.log('  ✓ PASS: Store Manager blocked from deleting products (HTTP 403).');

      // 3.7: Cashier cannot update store bill design (Requires STORE_MANAGER or ADMIN)
      const cashierBillDesign = await sendRequest(server, {
        path: '/api/setup/bill-design',
        method: 'POST',
        headers: { 'Authorization': `Bearer ${cashierToken}` }
      }, { shop_name: 'Hacked Store' });
      assert.strictEqual(cashierBillDesign.status, 403, 'Cashier must be forbidden from modifying bill design');
      console.log('  ✓ PASS: Cashier blocked from updating bill design (HTTP 403).');

      // 3.8: Store Manager CAN view reports (Permitted)
      const managerReports = await sendRequest(server, {
        path: '/api/reports/dashboard',
        method: 'GET',
        headers: { 'Authorization': `Bearer ${managerToken}` }
      });
      assert.ok(managerReports.status !== 401 && managerReports.status !== 403, 'Manager must be authorized for reports');
      console.log('  ✓ PASS: Store Manager authorized to access reports dashboard.');

      // 3.9: Cashier CAN search/view customer profile (Permitted)
      const cashierCustomer = await sendRequest(server, {
        path: '/api/customers/search?q=test',
        method: 'GET',
        headers: { 'Authorization': `Bearer ${cashierToken}` }
      });
      assert.ok(cashierCustomer.status !== 401 && cashierCustomer.status !== 403, 'Cashier must be authorized for customer search');
      console.log('  ✓ PASS: Cashier authorized for customer search operations.');

      // 3.10: Cashier CAN view products list (Permitted)
      const cashierProducts = await sendRequest(server, {
        path: '/api/products',
        method: 'GET',
        headers: { 'Authorization': `Bearer ${cashierToken}` }
      });
      assert.ok(cashierProducts.status !== 401 && cashierProducts.status !== 403, 'Cashier must be authorized to view products');
      console.log('  ✓ PASS: Cashier authorized to view product catalog.');

      // 3.11: Cashier and Store Manager cannot reconnect database (Requires ADMIN)
      const cashierReconnect = await sendRequest(server, {
        path: '/api/v1/reconnect-db',
        method: 'GET',
        headers: { 'Authorization': `Bearer ${cashierToken}` }
      });
      assert.strictEqual(cashierReconnect.status, 403, 'Cashier must be forbidden from database reconnect');

      const managerReconnect = await sendRequest(server, {
        path: '/api/v1/reconnect-db',
        method: 'GET',
        headers: { 'Authorization': `Bearer ${managerToken}` }
      });
      assert.strictEqual(managerReconnect.status, 403, 'Manager must be forbidden from database reconnect');

      const adminReconnect = await sendRequest(server, {
        path: '/api/v1/reconnect-db',
        method: 'GET',
        headers: { 'Authorization': `Bearer ${adminToken}` }
      });
      assert.strictEqual(adminReconnect.status, 200, 'Admin must be authorized for database reconnect');
      console.log('  ✓ PASS: Emergency DB reconnect restricted strictly to ADMIN (Cashier & Manager blocked with 403).');

      // 3.12: Cashier cannot download from /api/v1/backups/excel (Requires STORE_MANAGER or ADMIN)
      const cashierBackup = await sendRequest(server, {
        path: '/api/v1/backups/excel',
        method: 'GET',
        headers: { 'Authorization': `Bearer ${cashierToken}` }
      });
      assert.strictEqual(cashierBackup.status, 403, 'Cashier must be forbidden from backup alias');
      console.log('  ✓ PASS: Cashier role blocked from backup alias endpoint (HTTP 403).');
    }

    // ========================================================================
    // Group 4: Path Traversal & Unsafe Filename Guards
    // ========================================================================
    console.log('\n[Suite 4] Path Traversal and Download Security Verification');
    {
      const maliciousFilenames = [
        '../../etc/passwd',
        '..%2F..%2Fetc%2Fpasswd',
        'sub/nested_backup.json',
        'evil_script.sh',
        'malware.exe'
      ];

      for (const badFile of maliciousFilenames) {
        const res = await sendRequest(server, {
          path: `/api/v1/export/download/${encodeURIComponent(badFile)}`,
          method: 'GET',
          headers: { 'Authorization': `Bearer ${adminToken}` }
        });
        assert.strictEqual(
          res.status, 
          400, 
          `Unsafe or traversal filename "${badFile}" must be rejected with 400. Got: ${res.status}`
        );
        console.log(`  ✓ Unsafe filename rejected cleanly (HTTP 400): ${badFile}`);
      }
    }

    // ========================================================================
    // Group 5: Payout State Transition Enforcement & Audit Trails
    // ========================================================================
    console.log('\n[Suite 5] Payout State Transition & Duplicate Prevention');
    {
      const ff = require('../server/featureFlags');
      await ff.updateCustomiseSettings({ CUSTOMER_NETWORK_ENABLED: true, MLM_FEATURE_ENABLED: true }, { role: 'ADMIN' });

      // Mock db queries specifically for payout state test
      const originalQuery = db.query;
      db.query = async (text, params) => {
        if (text.includes('FROM payouts WHERE id = $1')) {
          return {
            rows: [{
              id: 99,
              user_id: 37,
              requested_amount: 50000,
              service_fee: 500,
              net_transfer_amount: 49500,
              status: 'COMPLETED', // Already completed!
              payout_address: 'test@upi'
            }]
          };
        }
        return originalQuery(text, params);
      };

      try {
        // Attempt to re-complete an already completed payout
        const dupComplete = await sendRequest(server, {
          path: '/api/payouts/99/complete',
          method: 'POST',
          headers: { 'Authorization': `Bearer ${adminToken}` }
        }, { transaction_ref: 'DUP-TEST' });

        assert.strictEqual(dupComplete.status, 400, 'Re-completing an already completed payout must return 400');
        assert.ok(dupComplete.data.message.includes('already marked as COMPLETED'));
        console.log('  ✓ PASS: Duplicate payout completion rejected with HTTP 400 and state transition error.');
      } finally {
        // Restore original DB query and disable MLM by default
        db.query = originalQuery;
        await ff.updateCustomiseSettings({ MLM_FEATURE_ENABLED: false, CUSTOMER_NETWORK_ENABLED: false }, { role: 'ADMIN' });
      }
    }

    // ========================================================================
    // Group 6: Input Validation on Customer ID and Payment Method
    // ========================================================================
    console.log('\n[Suite 6] Input Validation on Customer ID and Khata Payment');
    {
      // 6.1: Invalid customer ID string
      const invalidIdRes = await sendRequest(server, {
        path: '/api/customers/not-a-number',
        method: 'GET',
        headers: { 'Authorization': `Bearer ${cashierToken}` }
      });
      assert.strictEqual(invalidIdRes.status, 400, 'Non-numeric customer ID must return HTTP 400');
      console.log('  ✓ PASS: Non-numeric customer ID rejected with HTTP 400.');

      // 6.2: Invalid payment amount in pay-dues
      const invalidAmtRes = await sendRequest(server, {
        path: '/api/customers/37/pay-dues',
        method: 'POST',
        headers: { 'Authorization': `Bearer ${cashierToken}` }
      }, { amount_received: -50 });
      assert.strictEqual(invalidAmtRes.status, 400, 'Negative payment amount must return HTTP 400');
      console.log('  ✓ PASS: Negative payment amount rejected with HTTP 400.');

      // 6.3: Invalid payment method in pay-dues
      const invalidMethodRes = await sendRequest(server, {
        path: '/api/customers/37/pay-dues',
        method: 'POST',
        headers: { 'Authorization': `Bearer ${cashierToken}` }
      }, { amount_received: 100, payment_method: 'CRYPTO_UNSUPPORTED' });
      assert.strictEqual(invalidMethodRes.status, 400, 'Unsupported payment method must return HTTP 400');
      console.log('  ✓ PASS: Unsupported payment method rejected with HTTP 400.');

      // 6.4: Invalid stock adjustment delta (non-numeric / missing)
      const badStockRes = await sendRequest(server, {
        path: '/api/products/1/adjust-stock',
        method: 'POST',
        headers: { 'Authorization': `Bearer ${managerToken}` }
      }, { delta: 'not-a-number' });
      assert.strictEqual(badStockRes.status, 400, 'Non-numeric stock adjustment must return HTTP 400');
      console.log('  ✓ PASS: Non-numeric stock adjustment rejected with HTTP 400.');

      // 6.5: Missing required fields on customer creation
      const badCustRes = await sendRequest(server, {
        path: '/api/customers',
        method: 'POST',
        headers: { 'Authorization': `Bearer ${cashierToken}` }
      }, { name: 'Customer Without Mobile' });
      assert.strictEqual(badCustRes.status, 400, 'Customer creation without mobile must return HTTP 400');
      console.log('  ✓ PASS: Customer creation without mobile rejected with HTTP 400.');
    }

    // ========================================================================
    // Group 7: Query Parameter Token Rejection (Transport Security)
    // ========================================================================
    console.log('\n[Suite 7] Query Parameter Token Rejection (Disallowed URL Credentials)');
    {
      const queryTokenRes = await sendRequest(server, {
        path: `/api/products?token=${adminToken}`,
        method: 'GET'
      });
      assert.strictEqual(
        queryTokenRes.status, 
        401, 
        'Token supplied exclusively in query parameter must be rejected with 401 Unauthorized'
      );
      console.log('  ✓ PASS: Query parameter token strictly rejected with HTTP 401 (log & referrer leakage prevented).');
    }

    // ========================================================================
    // Group 8: Credential Hardening & Fail-Closed Production Enforcement
    // ========================================================================
    console.log('\n[Suite 8] Credential Hardening & Fail-Closed Production Enforcement');
    {
      // 8.1: Constant-time comparison verification
      assert.strictEqual(constantTimeCompare('secret123', 'secret123'), true, 'Identical strings must return true');
      assert.strictEqual(constantTimeCompare('secret123', 'wrong456'), false, 'Different strings must return false');
      assert.strictEqual(constantTimeCompare('short', 'much_longer_string'), false, 'Different lengths must return false safely');
      console.log('  ✓ PASS: Constant-time comparison correctly verifies matching and non-matching secrets.');

      // 8.2: Production mode fail-closed simulation for AUTH_SECRET
      const origNodeEnv = process.env.NODE_ENV;
      const origAuthSec = process.env.AUTH_SECRET;

      try {
        process.env.NODE_ENV = 'production';
        delete process.env.AUTH_SECRET;
        delete process.env.STAFF_AUTH_SECRET;

        // Missing secret in production must throw
        assert.throws(
          () => resolveAuthSecret(),
          /SECURITY FATAL/,
          'Missing AUTH_SECRET in production must throw fatal security error'
        );

        // Weak secret in production must throw
        process.env.AUTH_SECRET = 'weak-placeholder';
        assert.throws(
          () => resolveAuthSecret(),
          /SECURITY FATAL/,
          'Weak or short AUTH_SECRET in production must throw fatal security error'
        );

        // Strong secret in production must succeed
        process.env.AUTH_SECRET = 'a_very_strong_cryptographically_secure_random_key_of_32_bytes!';
        const validSecret = resolveAuthSecret();
        assert.strictEqual(validSecret, 'a_very_strong_cryptographically_secure_random_key_of_32_bytes!');
        console.log('  ✓ PASS: Production mode strictly fails closed on missing or weak AUTH_SECRET.');

        // 8.3: Production mode fail-closed simulation for staff credentials
        delete process.env.STAFF_ADMIN_PASSWORD;
        delete process.env.ADMIN_PIN;
        assert.throws(
          () => getStaffCredentials(),
          /SECURITY FATAL/,
          'Missing staff credentials in production must throw fatal security error'
        );

        process.env.ADMIN_PIN = '1234'; // Weak PIN
        assert.throws(
          () => getStaffCredentials(),
          /SECURITY FATAL/,
          'Default placeholder PIN in production must throw fatal security error'
        );
        console.log('  ✓ PASS: Production mode strictly fails closed on default or missing staff credentials.');

        // 8.4: Production mode fail-closed simulation for PORTAL_SECRET
        delete process.env.PORTAL_SECRET;
        delete process.env.CUSTOMER_PORTAL_SECRET;
        assert.throws(
          () => portalAPI.resolvePortalSecret(),
          /SECURITY FATAL/,
          'Missing PORTAL_SECRET in production must throw fatal security error'
        );

        process.env.PORTAL_SECRET = 'weak-portal-secret';
        assert.throws(
          () => portalAPI.resolvePortalSecret(),
          /SECURITY FATAL/,
          'Weak PORTAL_SECRET in production must throw fatal security error'
        );

        process.env.PORTAL_SECRET = 'a_very_strong_cryptographically_secure_portal_key_32_bytes!';
        const validPortalSec = portalAPI.resolvePortalSecret();
        assert.strictEqual(validPortalSec, 'a_very_strong_cryptographically_secure_portal_key_32_bytes!');
        console.log('  ✓ PASS: Production mode strictly fails closed on missing or weak PORTAL_SECRET.');

        // 8.5: Cross-purpose secret sharing prevention (AUTH_SECRET === PORTAL_SECRET)
        process.env.AUTH_SECRET = 'identical_secret_used_for_both_auth_and_portal_which_is_bad!';
        process.env.PORTAL_SECRET = 'identical_secret_used_for_both_auth_and_portal_which_is_bad!';
        process.env.STAFF_ADMIN_PASSWORD = 'strong_admin_pass_123';
        process.env.STAFF_MANAGER_PASSWORD = 'strong_manager_pass_123';
        process.env.STAFF_CASHIER_PASSWORD = 'strong_cashier_pass_123';
        process.env.DATABASE_URL = 'postgresql://user:pass@localhost:5432/db';

        assert.throws(
          () => validateStartupConfig(),
          /AUTH_SECRET and PORTAL_SECRET must not be identical in production/,
          'Identical AUTH_SECRET and PORTAL_SECRET in production must throw fatal security error'
        );
        console.log('  ✓ PASS: Cross-purpose secret reuse between AUTH_SECRET and PORTAL_SECRET blocked in production.');

        // 8.6: Missing database configuration in production throws fatal error
        process.env.AUTH_SECRET = 'distinct_strong_auth_secret_key_32_bytes_long_here!';
        delete process.env.DATABASE_URL;
        delete process.env.SUPABASE_URL;
        delete process.env.SUPABASE_SERVICE_ROLE_KEY;

        assert.throws(
          () => validateStartupConfig(),
          /Production database configuration missing/,
          'Missing database configuration in production must throw fatal security error'
        );
        console.log('  ✓ PASS: Production mode fails closed when database connection configuration is missing.');

        // 8.7: Valid production configuration passes startup validation
        process.env.DATABASE_URL = 'postgresql://postgres:secret@localhost:5432/pos_db';
        const validConfig = validateStartupConfig();
        assert.strictEqual(validConfig.isProd, true);
        assert.strictEqual(validConfig.authSecretValid, true);
        assert.strictEqual(validConfig.portalSecretValid, true);
        assert.strictEqual(validConfig.staffCredentialsValid, true);
        console.log('  ✓ PASS: Valid production environment passes startup security validation.');

      } finally {
        process.env.NODE_ENV = origNodeEnv;
        if (origAuthSec !== undefined) {
          process.env.AUTH_SECRET = origAuthSec;
        } else {
          delete process.env.AUTH_SECRET;
        }
      }
    }

    // ========================================================================
    // Group 9: Customer Data Isolation & Ownership Tampering Prevention
    // ========================================================================
    console.log('\n[Suite 9] Customer Data Isolation & Ownership Tampering Prevention');
    {
      const tokenCustomerA = portalAPI.createToken(37, '9965817037');
      const tokenCustomerB = portalAPI.createToken(38, '9965817038');

      // Mock database queries for customer portal isolation
      const origQuery = db.query;
      let queriedUserId = null;

      db.query = async (text, params) => {
        if (text.includes('FROM users') && (text.includes('WHERE u.id = $1') || text.includes('WHERE id = $1'))) {
          queriedUserId = params[0];
          return {
            rows: [{
              id: params[0],
              name: params[0] === 37 ? 'Customer A' : 'Customer B',
              mobile: params[0] === 37 ? '9965817037' : '9965817038',
              sponsor_id: null,
              wallet_balance: 5000,
              created_at: new Date().toISOString()
            }]
          };
        }
        if (text.includes('SELECT') && text.includes('FROM commissions')) {
          return { rows: [{ total_earned_paise: 0, self_cashback_paise: 0, upline_bonus_paise: 0, total_rewards_count: 0 }] };
        }
        if (text.includes('SELECT') && text.includes('FROM invoices')) {
          return { rows: [{ total_invoices_count: 0, total_spent_paise: 0, total_redeemed_paise: 0 }] };
        }
        if (text.includes('SELECT COUNT(*)::int AS count FROM users WHERE sponsor_id = $1')) {
          return { rows: [{ count: 0 }] };
        }
        return origQuery(text, params);
      };

      try {
        // 9.1: Customer A calls /me -> queries Customer A (id: 37)
        const custARes = await sendRequest(server, {
          path: '/api/v1/portal/me',
          method: 'GET',
          headers: { 'Authorization': `Bearer ${tokenCustomerA}` }
        });
        assert.strictEqual(custARes.status, 200, 'Customer A must successfully access their portal dashboard');
        assert.strictEqual(custARes.data.profile.id, 37, 'Customer A must only receive their own profile ID');
        assert.strictEqual(queriedUserId, 37, 'Database query must bind to authenticated user ID 37');
        console.log('  ✓ PASS: Customer A successfully accesses their own profile data (ID: 37).');

        // 9.2: Customer A attempts IDOR by supplying ?userId=38 in query params
        queriedUserId = null;
        const custATamperQuery = await sendRequest(server, {
          path: '/api/v1/portal/me?userId=38',
          method: 'GET',
          headers: { 'Authorization': `Bearer ${tokenCustomerA}` }
        });
        assert.strictEqual(custATamperQuery.status, 200);
        assert.strictEqual(custATamperQuery.data.profile.id, 37, 'IDOR via query parameter must be ignored; only own profile returned');
        assert.strictEqual(queriedUserId, 37, 'Database query must ignore unverified client query parameter and query authenticated ID 37');
        console.log('  ✓ PASS: Query parameter tampering (IDOR) prevented; Customer B data is not disclosed.');

        // 9.3: Customer token with forged signature (wrong secret) is rejected with 401
        const forgedPayload = Buffer.from(JSON.stringify({ userId: 37, mobile: '9965817037', role: 'CUSTOMER', type: 'customer', exp: Date.now() + 3600000 })).toString('base64url');
        const forgedSig = crypto.createHmac('sha256', 'attacker_secret_key_1234567890123456').update(forgedPayload).digest('base64url');
        const forgedToken = `${forgedPayload}.${forgedSig}`;

        const forgedRes = await sendRequest(server, {
          path: '/api/v1/portal/me',
          method: 'GET',
          headers: { 'Authorization': `Bearer ${forgedToken}` }
        });
        assert.strictEqual(forgedRes.status, 401, 'Forged customer token with invalid signature must return 401');
        console.log('  ✓ PASS: Forged customer token rejected with HTTP 401.');

        // 9.4: Customer token with role privilege escalation payload (tampered role: 'ADMIN') is rejected with 401
        const adminEscalatedToken = `${Buffer.from(JSON.stringify({ userId: 37, mobile: '9965817037', role: 'ADMIN', type: 'customer', exp: Date.now() + 3600000 })).toString('base64url')}.${forgedSig}`;
        const escalatedRes = await sendRequest(server, {
          path: '/api/v1/portal/me',
          method: 'GET',
          headers: { 'Authorization': `Bearer ${adminEscalatedToken}` }
        });
        assert.strictEqual(escalatedRes.status, 401, 'Tampered token payload must fail cryptographic signature check with 401');
        console.log('  ✓ PASS: Client-supplied role tampering rejected with HTTP 401.');

        // 9.5: Customer token cannot access invoice_items via staff billing routes (HTTP 401/403)
        const custInvoiceItemsRes = await sendRequest(server, {
          path: '/api/billing/invoices/1',
          method: 'GET',
          headers: { 'Authorization': `Bearer ${tokenCustomerA}` }
        });
        assert.ok(
          custInvoiceItemsRes.status === 401 || custInvoiceItemsRes.status === 403, 
          `Customer token calling staff invoice endpoint must be denied (401/403). Got: ${custInvoiceItemsRes.status}`
        );
        console.log('  ✓ PASS: Customer token blocked from staff invoice details & invoice_items endpoint (HTTP 401/403).');

        // 9.6: Customer token cannot access customer history invoice items (HTTP 401/403)
        const custHistoryItemsRes = await sendRequest(server, {
          path: '/api/customers/37/history/1',
          method: 'GET',
          headers: { 'Authorization': `Bearer ${tokenCustomerA}` }
        });
        assert.ok(
          custHistoryItemsRes.status === 401 || custHistoryItemsRes.status === 403,
          `Customer token calling staff customer history must be denied (401/403). Got: ${custHistoryItemsRes.status}`
        );
        console.log('  ✓ PASS: Customer token blocked from staff customer history endpoint (HTTP 401/403).');

        // 9.7: Staff cashier CAN retrieve invoice items for store billing/receipts
        db.query = async (text, params) => {
          if (text.includes('FROM invoices i') && text.includes('WHERE i.id = $1')) {
            return {
              rows: [{
                id: 1,
                invoice_no: 'INV-1001',
                user_id: 37,
                customer_name: 'Customer A',
                customer_mobile: '9965817037',
                subtotal: 100,
                final_total: 100
              }]
            };
          }
          if (text.includes('FROM invoice_items WHERE invoice_id = $1')) {
            return {
              rows: [{
                id: 10,
                invoice_id: 1,
                product_id: 5,
                product_name: 'Sample Tea',
                sku: 'TEA-100',
                quantity: 2,
                purchase_price: 30,
                selling_price: 50,
                gst_rate: 0,
                item_subtotal: 100,
                item_gst: 0,
                item_total: 100
              }]
            };
          }
          if (text.includes('FROM commissions c') && text.includes('WHERE c.invoice_id = $1')) {
            return { rows: [] };
          }
          return origQuery(text, params);
        };

        const cashierInvoiceRes = await sendRequest(server, {
          path: '/api/billing/invoices/1',
          method: 'GET',
          headers: { 'Authorization': `Bearer ${cashierToken}` }
        });
        assert.strictEqual(cashierInvoiceRes.status, 200, 'Cashier must be authorized to retrieve invoice and its items');
        assert.strictEqual(cashierInvoiceRes.data.invoice.items.length, 1, 'Invoice items must be returned to authorized cashier');
        assert.strictEqual(cashierInvoiceRes.data.invoice.items[0].sku, 'TEA-100');
        console.log('  ✓ PASS: Authorized staff cashier successfully retrieves invoice items for receipt operations.');

        // 9.8: Customer cross-account invoice access: Customer 37 cannot access Customer 38 invoice in history
        db.query = async (text, params) => {
          if (text.includes('SELECT * FROM invoices WHERE id = $1 AND user_id = $2')) {
            // Invoice 1 belongs to user 37, so querying for user 38 returns 0 rows!
            const [invId, uId] = params;
            if (invId === 1 && uId === 38) {
              return { rows: [] }; // Not found!
            }
            return { rows: [{ id: 1, user_id: 37 }] };
          }
          return origQuery(text, params);
        };

        const crossAccountRes = await sendRequest(server, {
          path: '/api/customers/38/history/1',
          method: 'GET',
          headers: { 'Authorization': `Bearer ${cashierToken}` }
        });
        assert.strictEqual(crossAccountRes.status, 404, 'Invoice belonging to Customer A queried under Customer B must return 404 Not Found');
        console.log('  ✓ PASS: Customer cross-account invoice_items access rejected (HTTP 404 Not Found).');

      } finally {
        db.query = origQuery;
      }
    }

    console.log('\n================================================================');
    console.log(' ALL SECURITY REMEDIATION ACCESS CONTROL TESTS PASSED (100%)    ');
    console.log('================================================================\n');

  } finally {
    await new Promise(resolve => server.close(resolve));
  }
}

runSecurityRemediationSuite().then(() => {
  process.exit(0);
}).catch(err => {
  console.error('\n❌ Security Remediation Test Suite Failure:', err);
  process.exit(1);
});
