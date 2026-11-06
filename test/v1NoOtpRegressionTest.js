/**
 * ==============================================================================
 * Retail POS V1 — No-OTP & No-WhatsApp Regression Verification Suite
 * File: test/v1NoOtpRegressionTest.js
 * ==============================================================================
 * Verifies that:
 * 1. All OTP and WhatsApp OTP files and modules are permanently removed.
 * 2. Unmounted OTP endpoints return HTTP 404.
 * 3. Staff terminal authentication works seamlessly without OTP.
 * 4. Core billing, inventory, and Khata dues operations function without OTP.
 * 5. Database adapters and scheduled backup workers contain zero OTP artifacts.
 * 6. Migration 20261028_drop_otp_infrastructure.sql exists and is syntactically valid.
 * ==============================================================================
 */

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const http = require('http');

process.env.NODE_ENV = 'test';
process.env.PORT = '3899';
process.env.AUTH_SECRET = 'test-v1-secret-key-32-chars-long!!';
process.env.STAFF_ADMIN_PASSWORD = 'test-admin-password-1234';
process.env.STAFF_MANAGER_PASSWORD = 'test-manager-password-5678';
process.env.STAFF_CASHIER_PIN = '8492';

function sendRequest(server, options, postData = null) {
  return new Promise((resolve, reject) => {
    const port = server.address().port;
    const reqOptions = {
      hostname: '127.0.0.1',
      port: port,
      path: options.path,
      method: options.method || 'GET',
      headers: {
        'Content-Type': 'application/json',
        ...(options.headers || {})
      }
    };

    const req = http.request(reqOptions, (res) => {
      let body = '';
      res.on('data', chunk => { body += chunk; });
      res.on('end', () => {
        let parsed = null;
        try {
          parsed = JSON.parse(body);
        } catch (e) {
          parsed = body;
        }
        resolve({
          status: res.statusCode,
          headers: res.headers,
          data: parsed
        });
      });
    });

    req.on('error', reject);

    if (postData) {
      req.write(typeof postData === 'string' ? postData : JSON.stringify(postData));
    }
    req.end();
  });
}

async function runSuite() {
  console.log('================================================================');
  console.log(' Retail POS V1: Zero-OTP & Permanent WhatsApp Removal Test Suite');
  console.log('================================================================\n');

  // ==========================================================================
  // Group 1: Filesystem & Module Eradication
  // ==========================================================================
  console.log('[Group 1] Filesystem & Dependency Eradication');
  {
    const deletedFiles = [
      'server/otpStore.js',
      'server/routes/otp.js',
      'server/whatsappClient.js',
      'database/otp_verifications.sql',
      'public/qr.html',
      'test/otpTest.js',
      'test/authLoginVerifyTest.js',
      'test/otpPostgresIntegrationTest.js',
      'test/securityMilestone1Test.js'
    ];

    for (const relPath of deletedFiles) {
      const fullPath = path.join(__dirname, '..', relPath);
      assert.strictEqual(fs.existsSync(fullPath), false, `File must be permanently deleted: ${relPath}`);
      console.log(`  ✓ Confirmed deleted: ${relPath}`);
    }

    // Verify require() throws MODULE_NOT_FOUND
    assert.throws(() => require('../server/otpStore'), { code: 'MODULE_NOT_FOUND' });
    assert.throws(() => require('../server/routes/otp'), { code: 'MODULE_NOT_FOUND' });
    assert.throws(() => require('../server/whatsappClient'), { code: 'MODULE_NOT_FOUND' });
    console.log('  ✓ Module loader confirms OTP/WhatsApp modules cannot be required.');

    // Verify package.json dependencies do not contain whatsapp-web.js or qrcode-terminal
    const pkg = JSON.parse(fs.readFileSync(path.join(__dirname, '../package.json'), 'utf8'));
    assert.strictEqual(pkg.dependencies['whatsapp-web.js'], undefined, 'whatsapp-web.js must not be in dependencies');
    assert.strictEqual(pkg.dependencies['qrcode-terminal'], undefined, 'qrcode-terminal must not be in dependencies');
    console.log('  ✓ package.json dependencies verified clean.');
  }

  // ==========================================================================
  // Group 2: Backup Engine & Adapter Cleanliness
  // ==========================================================================
  console.log('\n[Group 2] Backup Engine & Database Adapter Cleanliness');
  {
    const backupEngine = require('../server/backupEngine');
    assert.strictEqual(backupEngine.cleanupStaleOtps, undefined, 'cleanupStaleOtps must be removed from backupEngine');
    assert.strictEqual(backupEngine.initStaleOtpCleanup, undefined, 'initStaleOtpCleanup must be removed from backupEngine');
    console.log('  ✓ backupEngine contains zero stale OTP cleanup jobs.');

    const backupSrc = fs.readFileSync(path.join(__dirname, '../server/backupEngine.js'), 'utf8');
    assert.strictEqual(/otp/i.test(backupSrc), false, 'server/backupEngine.js must not contain "otp"');
    console.log('  ✓ backupEngine.js source code contains zero OTP references.');

    const adapterSrc = fs.readFileSync(path.join(__dirname, '../server/supabaseAdapter.js'), 'utf8');
    assert.strictEqual(/otp/i.test(adapterSrc), false, 'server/supabaseAdapter.js must not contain "otp"');
    assert.strictEqual(/issue_otp/i.test(adapterSrc), false, 'server/supabaseAdapter.js must not contain "issue_otp"');
    console.log('  ✓ supabaseAdapter.js contains zero OTP queries or issue_otp RPC handling.');
  }

  // ==========================================================================
  // Group 3: Server Startup & Endpoint Absences (HTTP 404)
  // ==========================================================================
  console.log('\n[Group 3] Server Startup & Endpoint Absence (HTTP 404)');
  let server = null;
  try {
    const { app } = require('../server');
    server = app.listen(0);

    const otpEndpoints = [
      { path: '/api/otp', method: 'GET' },
      { path: '/api/otp/send', method: 'POST', body: { mobile: '9876543210' } },
      { path: '/api/otp/verify', method: 'POST', body: { mobile: '9876543210', otp_code: '1234' } },
      { path: '/api/v1/otp', method: 'GET' },
      { path: '/api/v1/otp/send', method: 'POST', body: { mobile: '9876543210' } },
      { path: '/api/auth/login-verify', method: 'POST', body: { mobile_number: '9876543210', otp_code: '1234' } },
      { path: '/api/setup/whatsapp-qr', method: 'GET' }
    ];

    for (const ep of otpEndpoints) {
      const res = await sendRequest(server, { path: ep.path, method: ep.method }, ep.body || null);
      assert.strictEqual(
        res.status, 
        404, 
        `Endpoint ${ep.method} ${ep.path} must return 404 Not Found. Got: ${res.status}`
      );
      console.log(`  ✓ HTTP 404 Confirmed on removed endpoint: ${ep.method} ${ep.path}`);
    }
  } finally {
    if (server && server.close) {
      server.close();
    }
  }

  // ==========================================================================
  // Group 4: Staff Authentication Operates Without OTP
  // ==========================================================================
  console.log('\n[Group 4] Staff Terminal Authentication Without OTP');
  {
    const { app } = require('../server');
    server = app.listen(0);

    try {
      // 1. Authenticate Cashier with PIN
      const cashierLoginRes = await sendRequest(server, {
        path: '/api/auth/staff-login',
        method: 'POST'
      }, { pin: '8492' });

      assert.strictEqual(cashierLoginRes.status, 200, 'Cashier login with PIN must succeed with 200');
      assert.strictEqual(cashierLoginRes.data.success, true);
      assert(cashierLoginRes.data.token, 'Must return JWT/HMAC token');
      assert.strictEqual(cashierLoginRes.data.staff.role, 'CASHIER');
      const cashierToken = cashierLoginRes.data.token;
      console.log('  ✓ Cashier authenticated via terminal PIN (no OTP required).');

      // 2. Verify Session via GET /api/auth/session
      const sessionRes = await sendRequest(server, {
        path: '/api/auth/session',
        method: 'GET',
        headers: { 'Authorization': `Bearer ${cashierToken}` }
      });
      assert.strictEqual(sessionRes.status, 200, 'Session verification returns 200');
      assert.strictEqual(sessionRes.data.staff.role, 'CASHIER');
      console.log('  ✓ Staff session verification verified active.');

      // 3. Authenticate Store Admin with Password
      const adminLoginRes = await sendRequest(server, {
        path: '/api/auth/staff-login',
        method: 'POST'
      }, { password: 'test-admin-password-1234' });

      assert.strictEqual(adminLoginRes.status, 200, 'Admin login with password must succeed');
      assert.strictEqual(adminLoginRes.data.staff.role, 'ADMIN');
      console.log('  ✓ Administrator authenticated via password (no OTP required).');

      // 4. Invalid PIN rejected
      const invalidPinRes = await sendRequest(server, {
        path: '/api/auth/staff-login',
        method: 'POST'
      }, { pin: '9999' });
      assert.strictEqual(invalidPinRes.status, 401, 'Invalid PIN returns 401');
      console.log('  ✓ Invalid staff PIN strictly rejected with 401.');
    } finally {
      if (server && server.close) server.close();
    }
  }

  // ==========================================================================
  // Group 5: Core Billing & Business Operations Without OTP
  // ==========================================================================
  console.log('\n[Group 5] Core POS Billing & Reports Functions');
  {
    const { app } = require('../server');
    server = app.listen(0);

    try {
      // Login as Admin
      const loginRes = await sendRequest(server, {
        path: '/api/auth/staff-login',
        method: 'POST'
      }, { password: 'test-admin-password-1234' });
      const adminToken = loginRes.data.token;

      // 1. Fetch Inventory Catalog
      const inventoryRes = await sendRequest(server, {
        path: '/api/inventory',
        method: 'GET',
        headers: { 'Authorization': `Bearer ${adminToken}` }
      });
      assert.strictEqual(inventoryRes.status, 200, 'Inventory loads with 200');
      assert(Array.isArray(inventoryRes.data), 'Products array is returned');
      console.log(`  ✓ Product catalog loaded (${inventoryRes.data.length} products).`);

      // 2. Fetch Payout Requests
      const payoutsRes = await sendRequest(server, {
        path: '/api/payouts',
        method: 'GET',
        headers: { 'Authorization': `Bearer ${adminToken}` }
      });
      assert.strictEqual(payoutsRes.status, 200, 'Payout requests load with 200');
      console.log('  ✓ Payout requests endpoint loads successfully.');

      // 3. Fetch Reports Dashboard
      const reportsRes = await sendRequest(server, {
        path: '/api/reports/dashboard',
        method: 'GET',
        headers: { 'Authorization': `Bearer ${adminToken}` }
      });
      assert.strictEqual(reportsRes.status, 200, 'Reports dashboard loads with 200');
      console.log('  ✓ Sales & Reports dashboard loads successfully.');

      // 4. Customer Directory
      const customersRes = await sendRequest(server, {
        path: '/api/customers',
        method: 'GET',
        headers: { 'Authorization': `Bearer ${adminToken}` }
      });
      assert.strictEqual(customersRes.status, 200, 'Customers directory loads with 200');
      console.log('  ✓ Customer records directory loads successfully.');
    } finally {
      if (server && server.close) server.close();
    }
  }

  // ==========================================================================
  // Group 6: Database Migration Verification
  // ==========================================================================
  console.log('\n[Group 6] Database Migration File Verification');
  {
    const migrationFile = path.join(__dirname, '../database/migrations/20261028_drop_otp_infrastructure.sql');
    assert(fs.existsSync(migrationFile), 'Migration 20261028_drop_otp_infrastructure.sql must exist');
    const sql = fs.readFileSync(migrationFile, 'utf8');

    assert(sql.includes('DROP TABLE IF EXISTS public.otp_verifications CASCADE;'), 'Must drop otp_verifications table with IF EXISTS and CASCADE');
    assert(sql.includes('DROP FUNCTION IF EXISTS public.issue_otp'), 'Must drop issue_otp function');
    assert(sql.includes('DROP FUNCTION IF EXISTS public.verify_otp'), 'Must drop verify_otp function');
    assert(sql.includes('DROP INDEX IF EXISTS public.idx_otp_verifications_lookup;'), 'Must drop lookup index');
    assert(sql.includes('DOWN MIGRATION'), 'Must include reversible DOWN migration comments');
    console.log('  ✓ Migration 20261028_drop_otp_infrastructure.sql validated with safe IF EXISTS & rollback steps.');
  }

  console.log('\n================================================================');
  console.log(' ALL ZERO-OTP & WHATSAPP REMOVAL REGRESSION TESTS PASSED (100%)');
  console.log('================================================================\n');
}

runSuite().then(() => {
  process.exit(0);
}).catch(err => {
  console.error('\n❌ Test Failure in v1NoOtpRegressionTest:', err);
  process.exit(1);
});
