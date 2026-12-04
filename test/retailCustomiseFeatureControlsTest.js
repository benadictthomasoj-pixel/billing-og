/**
 * Comprehensive Test Suite for Retail Billing Mode + Customise Settings + Feature Controls
 * 
 * Verifies:
 * - Configuration A: Both Features OFF (Default basic retail billing mode)
 * - Configuration B: Customer Network ON, Five-Level OFF
 * - Configuration C: Both Features ON (Full MLM restoration)
 * - Configuration D: Invalid Dependency Enforcement (Backend reject & no silent activation)
 * - Full Switching Cycle (Both OFF -> Network ON -> Both ON -> MLM OFF -> Both OFF)
 * - Role Authorization (Admin vs Cashier vs Unauthenticated)
 * - Audit Logging & Invariant Persistence Across Restarts
 */

const assert = require('assert');
const http = require('http');
const fs = require('fs');
const path = require('path');
const { app } = require('../server');
const db = require('../server/db');
const featureFlags = require('../server/featureFlags');
const { getConfigPath, getLogsDir } = require('../server/dataPath');
const { createStaffToken, ROLES } = require('../server/middleware/auth');

function request(serverOrOptions, optionsOrBody = null, maybeBody = null) {
  let options;
  let body;
  if (serverOrOptions && typeof serverOrOptions.address === 'function') {
    options = optionsOrBody;
    body = maybeBody;
  } else {
    options = serverOrOptions;
    body = optionsOrBody;
  }
  return new Promise((resolve, reject) => {
    const req = http.request(options, (res) => {
      let data = '';
      res.on('data', chunk => data += chunk);
      res.on('end', () => {
        let json = null;
        try { json = JSON.parse(data); } catch (_) {}
        resolve({
          status: res.statusCode,
          headers: res.headers,
          data: json !== null ? json : data
        });
      });
    });
    req.on('error', reject);
    if (body) {
      const payload = typeof body === 'string' ? body : JSON.stringify(body);
      req.setHeader('Content-Type', 'application/json');
      req.setHeader('Content-Length', Buffer.byteLength(payload));
      req.write(payload);
    }
    req.end();
  });
}

async function runCustomiseTestSuite() {
  console.log('================================================================');
  console.log(' ONAM Customise Feature Controls & Retail Billing Test Suite     ');
  console.log('================================================================\n');

  let passed = 0;
  let total = 0;
  function it(desc, fn) {
    total++;
    try {
      fn();
      passed++;
      console.log(`  ✓ ${desc}`);
    } catch (err) {
      console.error(`  ✗ FAIL: ${desc}`);
      console.error(err);
      throw err;
    }
  }

  async function itAsync(desc, fn) {
    total++;
    try {
      await fn();
      passed++;
      console.log(`  ✓ ${desc}`);
    } catch (err) {
      console.error(`  ✗ FAIL: ${desc}`);
      console.error(err);
      throw err;
    }
  }

  const server = http.createServer(app);
  await new Promise(resolve => server.listen(0, resolve));
  const port = server.address().port;
  const baseUrl = { hostname: '127.0.0.1', port };

  const adminToken = createStaffToken({ userId: 1, username: 'admin', role: ROLES.ADMIN, name: 'Store Owner' });
  const cashierToken = createStaffToken({ userId: 2, username: 'cashier1', role: ROLES.CASHIER, name: 'Cashier Staff' });

  const configPath = getConfigPath();
  const originalConfigContent = fs.existsSync(configPath) ? fs.readFileSync(configPath, 'utf8') : null;

  try {
    // --------------------------------------------------------------------------
    // SUITE 1: Authoritative Defaults & System Readiness
    // --------------------------------------------------------------------------
    console.log('[Suite 1] Default State: Basic Retail Billing Mode');

    // Force default clean slate
    await featureFlags.updateCustomiseSettings({
      MLM_FEATURE_ENABLED: false,
      CUSTOMER_NETWORK_ENABLED: false
    }, { role: ROLES.ADMIN, name: 'Test Init' });

    it('1.1 Defaults both features to disabled (false)', () => {
      const settings = featureFlags.getCustomiseSettings();
      assert.strictEqual(settings.MLM_FEATURE_ENABLED, false);
      assert.strictEqual(settings.CUSTOMER_NETWORK_ENABLED, false);
      assert.strictEqual(featureFlags.isMlmEnabled(), false);
      assert.strictEqual(featureFlags.isCustomerNetworkEnabled(), false);
    });

    await itAsync('1.2 Controlled GET /api/v1/settings/customise returns authoritative disabled flags', async () => {
      const res = await request(server, {
        ...baseUrl,
        path: '/api/v1/settings/customise',
        method: 'GET'
      });
      assert.strictEqual(res.status, 200);
      assert.strictEqual(res.data.success, true);
      assert.strictEqual(res.data.settings.MLM_FEATURE_ENABLED, false);
      assert.strictEqual(res.data.settings.CUSTOMER_NETWORK_ENABLED, false);
    });

    // --------------------------------------------------------------------------
    // SUITE 2: Configuration A - Both Features OFF (Retail Billing Only)
    // --------------------------------------------------------------------------
    console.log('\n[Suite 2] Configuration A: Both Features OFF (Full Retail Flow)');

    let retailCustMobile = `98${Math.floor(10000000 + Math.random() * 90000000)}`;
    let testCustomerId = null;

    await itAsync('2.1 Customer creation succeeds without requiring sponsor/referral fields', async () => {
      const res = await request(server, {
        ...baseUrl,
        path: '/api/customers',
        method: 'POST',
        headers: { 'Authorization': `Bearer ${cashierToken}` }
      }, {
        name: 'Retail Customer Test',
        mobile: retailCustMobile,
        sponsor_mobile: '9965817037' // Passed, but should be ignored because network feature is OFF
      });

      assert.strictEqual(res.status, 201);
      assert.strictEqual(res.data.success, true);
      assert.strictEqual(res.data.customer.mobile, retailCustMobile);
      // Sponsor ID must be null when Customer Network is disabled
      assert.strictEqual(res.data.customer.sponsor_id, null);
      assert.strictEqual(res.data.customer.sponsor_name, null);
      testCustomerId = res.data.customer.id;
    });

    await itAsync('2.2 Customer retrieval strictly strips/nullifies sponsor info when network is disabled', async () => {
      const res = await request(server, {
        ...baseUrl,
        path: `/api/customers/${testCustomerId}`,
        method: 'GET',
        headers: { 'Authorization': `Bearer ${cashierToken}` }
      });
      assert.strictEqual(res.status, 200);
      assert.strictEqual(res.data.sponsor_id, null);
      assert.strictEqual(res.data.sponsor_name, null);
    });

    await itAsync('2.3 Direct Lineage API request is rejected with 403 Forbidden', async () => {
      const res = await request(server, {
        ...baseUrl,
        path: `/api/customers/${testCustomerId}/lineage`,
        method: 'GET',
        headers: { 'Authorization': `Bearer ${cashierToken}` }
      });
      assert.strictEqual(res.status, 403);
      assert.strictEqual(res.data.code, 'FEATURE_DISABLED');
    });

    await itAsync('2.4 Direct Customer Commissions API request is rejected with 403 Forbidden', async () => {
      const res = await request(server, {
        ...baseUrl,
        path: `/api/customers/${testCustomerId}/commissions`,
        method: 'GET',
        headers: { 'Authorization': `Bearer ${cashierToken}` }
      });
      assert.strictEqual(res.status, 403);
      assert.strictEqual(res.data.code, 'FEATURE_DISABLED');
    });

    await itAsync('2.5 Direct Reports Commission Logs API request is rejected with 403 Forbidden', async () => {
      const res = await request(server, {
        ...baseUrl,
        path: '/api/reports/commissions',
        method: 'GET',
        headers: { 'Authorization': `Bearer ${adminToken}` }
      });
      assert.strictEqual(res.status, 403);
      assert.strictEqual(res.data.code, 'FEATURE_DISABLED');
    });

    await itAsync('2.6 Direct Payout requests inspection/operations rejected with 403 Forbidden', async () => {
      const inspectRes = await request(server, {
        ...baseUrl,
        path: '/api/v1/payouts/999',
        method: 'GET',
        headers: { 'Authorization': `Bearer ${adminToken}` }
      });
      assert.strictEqual(inspectRes.status, 403);
      assert.strictEqual(inspectRes.data.code, 'FEATURE_DISABLED');

      const completeRes = await request(server, {
        ...baseUrl,
        path: '/api/v1/payouts/999/complete',
        method: 'POST',
        headers: { 'Authorization': `Bearer ${adminToken}` }
      }, { upi_ref: 'UTR123' });
      assert.strictEqual(completeRes.status, 403);
      assert.strictEqual(completeRes.data.code, 'FEATURE_DISABLED');
    });

    let createdInvoiceId = null;
    await itAsync('2.7 Checkout operates purely as standard retail billing (zero commissions, zero dividend pool, stock deducted)', async () => {
      // Fetch a valid product
      const prodRes = await request(server, {
        ...baseUrl,
        path: '/api/products',
        method: 'GET',
        headers: { 'Authorization': `Bearer ${cashierToken}` }
      });
      let prod = (prodRes.data || []).find(p => p.stock >= 5 && p.selling_price > 5000);
      if (!prod) {
        const insertRes = await db.query(
          "INSERT INTO products (name, sku, selling_price, mrp, purchase_price, stock, gst_rate) VALUES ('Retail Test Product ' || floor(random()*10000), 'RETAIL-TEST-' || floor(random()*10000), 10000, 12000, 7000, 100, 18) RETURNING *"
        );
        prod = insertRes.rows[0];
      }
      const initialStock = prod.stock;

      const checkoutRes = await request(server, {
        ...baseUrl,
        path: '/api/billing/checkout',
        method: 'POST',
        headers: { 'Authorization': `Bearer ${cashierToken}` }
      }, {
        customer_id: testCustomerId,
        items: [{ product_id: prod.id, quantity: 2 }],
        discount_amount: 10,
        amount_paid: 50 // partial payment test
      });

      assert.strictEqual(checkoutRes.status, 201);
      assert.strictEqual(checkoutRes.data.success, true);
      const inv = checkoutRes.data.invoice;
      createdInvoiceId = inv.invoiceId;

      // Invariant assertions: Zero MLM dividend pool, zero distributions
      assert.strictEqual(inv.dividend_pool, 0);
      assert.strictEqual(inv.distributions.length, 0);
      assert.strictEqual(inv.payment_status, 'PARTIAL');

      // Verify DB record has dividend_pool = 0 and commission_paid = 0
      const dbInv = await db.query('SELECT dividend_pool, commission_paid, balance_due FROM invoices WHERE id = $1', [createdInvoiceId]);
      assert.strictEqual(parseInt(dbInv.rows[0].dividend_pool, 10), 0);
      assert.strictEqual(parseInt(dbInv.rows[0].commission_paid, 10), 0);
      assert(parseInt(dbInv.rows[0].balance_due, 10) > 0);

      // Verify zero rows in commissions table
      const commRes = await db.query('SELECT * FROM commissions WHERE invoice_id = $1', [createdInvoiceId]);
      assert.strictEqual(commRes.rows.length, 0);

      // Verify stock was deducted exactly by quantity 2
      const updatedProd = await db.query('SELECT stock FROM products WHERE id = $1', [prod.id]);
      assert.strictEqual(updatedProd.rows[0].stock, initialStock - 2);
    });

    await itAsync('2.8 Khata dues settlement in retail mode clears balance without triggering delayed commissions', async () => {
      const invBefore = await db.query('SELECT balance_due FROM invoices WHERE id = $1', [createdInvoiceId]);
      const balanceDue = parseInt(invBefore.rows[0].balance_due, 10);
      assert(balanceDue > 0);

      const payRes = await request(server, {
        ...baseUrl,
        path: `/api/customers/${testCustomerId}/pay-dues`,
        method: 'POST',
        headers: { 'Authorization': `Bearer ${cashierToken}` }
      }, {
        amount_received: balanceDue / 100,
        payment_note: 'Settling remaining retail balance'
      });

      assert.strictEqual(payRes.status, 200);
      assert.strictEqual(payRes.data.success, true);

      // Verify invoice is now PAID, but no commissions unlocked
      const invAfter = await db.query('SELECT payment_status, balance_due FROM invoices WHERE id = $1', [createdInvoiceId]);
      assert.strictEqual(invAfter.rows[0].payment_status, 'PAID');
      assert.strictEqual(parseInt(invAfter.rows[0].balance_due, 10), 0);

      // Verify zero commissions inserted into database
      const commAfter = await db.query('SELECT * FROM commissions WHERE invoice_id = $1', [createdInvoiceId]);
      assert.strictEqual(commAfter.rows.length, 0);
    });

    // --------------------------------------------------------------------------
    // SUITE 3: Configuration D - Invalid Dependency Enforcement
    // --------------------------------------------------------------------------
    console.log('\n[Suite 3] Configuration D: Invalid Dependency Enforcement');

    await itAsync('3.1 Rejects enabling Five-Level System when Customer Network is OFF (HTTP 400)', async () => {
      const res = await request(server, {
        ...baseUrl,
        path: '/api/v1/settings/customise',
        method: 'POST',
        headers: { 'Authorization': `Bearer ${adminToken}` }
      }, {
        MLM_FEATURE_ENABLED: true,
        CUSTOMER_NETWORK_ENABLED: false
      });

      assert.strictEqual(res.status, 400);
      assert.strictEqual(res.data.success, false);
      assert.strictEqual(res.data.code, 'DEPENDENCY_ERROR');
      assert(res.data.message.includes('Customer Network Features must be enabled'));

      // Flags must remain unchanged
      const current = featureFlags.getCustomiseSettings();
      assert.strictEqual(current.MLM_FEATURE_ENABLED, false);
      assert.strictEqual(current.CUSTOMER_NETWORK_ENABLED, false);
    });

    // --------------------------------------------------------------------------
    // SUITE 4: Configuration B - Customer Network ON, Five-Level System OFF
    // --------------------------------------------------------------------------
    console.log('\n[Suite 4] Configuration B: Customer Network ON, Five-Level OFF');

    await itAsync('4.1 Activates Customer Network Features while Five-Level remains disabled', async () => {
      const res = await request(server, {
        ...baseUrl,
        path: '/api/v1/settings/customise',
        method: 'POST',
        headers: { 'Authorization': `Bearer ${adminToken}` }
      }, {
        CUSTOMER_NETWORK_ENABLED: true,
        MLM_FEATURE_ENABLED: false
      });

      assert.strictEqual(res.status, 200);
      assert.strictEqual(res.data.settings.CUSTOMER_NETWORK_ENABLED, true);
      assert.strictEqual(res.data.settings.MLM_FEATURE_ENABLED, false);
      assert.strictEqual(featureFlags.isCustomerNetworkEnabled(), true);
      assert.strictEqual(featureFlags.isMlmEnabled(), false);
    });

    await itAsync('4.2 Customer sponsor tree is now accessible via GET /api/customers/:id/lineage', async () => {
      const res = await request(server, {
        ...baseUrl,
        path: `/api/customers/${testCustomerId}/lineage`,
        method: 'GET',
        headers: { 'Authorization': `Bearer ${cashierToken}` }
      });
      assert.strictEqual(res.status, 200);
      assert.strictEqual(res.data.success, true);
      assert(Array.isArray(res.data.lineage));
    });

    await itAsync('4.3 Customer registration now resolves and attaches sponsor relationships', async () => {
      const referredMobile = `97${Math.floor(10000000 + Math.random() * 90000000)}`;
      const res = await request(server, {
        ...baseUrl,
        path: '/api/customers',
        method: 'POST',
        headers: { 'Authorization': `Bearer ${cashierToken}` }
      }, {
        name: 'Referred Customer',
        mobile: referredMobile,
        sponsor_id: testCustomerId
      });

      assert.strictEqual(res.status, 201);
      assert.strictEqual(res.data.customer.sponsor_id, testCustomerId);
    });

    await itAsync('4.4 Commission routes remain strictly blocked while MLM is OFF', async () => {
      const res = await request(server, {
        ...baseUrl,
        path: '/api/reports/commissions',
        method: 'GET',
        headers: { 'Authorization': `Bearer ${adminToken}` }
      });
      assert.strictEqual(res.status, 403);
    });

    // --------------------------------------------------------------------------
    // SUITE 5: Configuration C - Both Features ON (Full MLM Restoration)
    // --------------------------------------------------------------------------
    console.log('\n[Suite 5] Configuration C: Both Features ON (Full MLM Functionality)');

    await itAsync('5.1 Activates Five-Level System (Both Features ON)', async () => {
      const res = await request(server, {
        ...baseUrl,
        path: '/api/v1/settings/customise',
        method: 'POST',
        headers: { 'Authorization': `Bearer ${adminToken}` }
      }, {
        CUSTOMER_NETWORK_ENABLED: true,
        MLM_FEATURE_ENABLED: true
      });

      assert.strictEqual(res.status, 200);
      assert.strictEqual(res.data.settings.MLM_FEATURE_ENABLED, true);
      assert.strictEqual(res.data.settings.CUSTOMER_NETWORK_ENABLED, true);
      assert.strictEqual(featureFlags.isMlmEnabled(), true);
      assert.strictEqual(featureFlags.isCustomerNetworkEnabled(), true);
    });

    await itAsync('5.2 Commission reports endpoint is now accessible (HTTP 200)', async () => {
      const res = await request(server, {
        ...baseUrl,
        path: '/api/reports/commissions',
        method: 'GET',
        headers: { 'Authorization': `Bearer ${adminToken}` }
      });
      assert.strictEqual(res.status, 200);
      assert(Array.isArray(res.data));
    });

    await itAsync('5.3 Checkout in MLM mode executes 35% dividend pool and generates commissions', async () => {
      const prodRes = await request(server, {
        ...baseUrl,
        path: '/api/products',
        method: 'GET',
        headers: { 'Authorization': `Bearer ${cashierToken}` }
      });
      assert(prodRes.data.length > 0);
      const prod = prodRes.data.find(p => p.stock >= 5) || prodRes.data[0];

      const checkoutRes = await request(server, {
        ...baseUrl,
        path: '/api/billing/checkout',
        method: 'POST',
        headers: { 'Authorization': `Bearer ${cashierToken}` }
      }, {
        customer_id: testCustomerId,
        items: [{ product_id: prod.id, quantity: 1 }],
        discount_amount: 0,
        amount_paid: '' // Full payment
      });

      assert.strictEqual(checkoutRes.status, 201);
      const inv = checkoutRes.data.invoice;
      assert(inv.dividend_pool > 0, 'Dividend pool must be > 0 when MLM is active');
      const selfCashback = inv.distributions.find(d => d.level === 0);
      assert(selfCashback && selfCashback.amount > 0, 'Self cashback must be > 0 when MLM is active');
      assert(inv.distributions.length > 0, 'Distributions must be populated');

      // Verify commissions table has entries for this invoice
      const commRes = await db.query('SELECT * FROM commissions WHERE invoice_id = $1', [inv.invoiceId]);
      assert(commRes.rows.length > 0);
    });

    await itAsync('5.4 Prevents disabling Customer Network while Five-Level is ON (Rule B Dependency Guard)', async () => {
      const res = await request(server, {
        ...baseUrl,
        path: '/api/v1/settings/customise',
        method: 'POST',
        headers: { 'Authorization': `Bearer ${adminToken}` }
      }, {
        CUSTOMER_NETWORK_ENABLED: false,
        MLM_FEATURE_ENABLED: true
      });

      assert.strictEqual(res.status, 400);
      assert.strictEqual(res.data.code, 'DEPENDENCY_ERROR');
      assert(res.data.message.includes('The Five-Level System depends on Customer Network Features'));

      // Invariant: Flags still both ON
      assert.strictEqual(featureFlags.isMlmEnabled(), true);
    });

    // --------------------------------------------------------------------------
    // SUITE 6: Switching Lifecycle & Clean Deactivation
    // --------------------------------------------------------------------------
    console.log('\n[Suite 6] Switching Transitions & Clean Deactivation');

    await itAsync('6.1 Step 1: Disables Five-Level System first (Five-Level OFF, Network ON)', async () => {
      const res = await request(server, {
        ...baseUrl,
        path: '/api/v1/settings/customise',
        method: 'POST',
        headers: { 'Authorization': `Bearer ${adminToken}` }
      }, {
        MLM_FEATURE_ENABLED: false,
        CUSTOMER_NETWORK_ENABLED: true
      });
      assert.strictEqual(res.status, 200);
      assert.strictEqual(featureFlags.isMlmEnabled(), false);
      assert.strictEqual(featureFlags.isCustomerNetworkEnabled(), true);
    });

    await itAsync('6.2 Step 2: Disables Customer Network (Both OFF)', async () => {
      const res = await request(server, {
        ...baseUrl,
        path: '/api/v1/settings/customise',
        method: 'POST',
        headers: { 'Authorization': `Bearer ${adminToken}` }
      }, {
        CUSTOMER_NETWORK_ENABLED: false
      });
      assert.strictEqual(res.status, 200);
      assert.strictEqual(featureFlags.isMlmEnabled(), false);
      assert.strictEqual(featureFlags.isCustomerNetworkEnabled(), false);
    });

    // --------------------------------------------------------------------------
    // SUITE 7: Administrator Authorization & Security Controls
    // --------------------------------------------------------------------------
    console.log('\n[Suite 7] Administrator Authorization & Security Controls');

    await itAsync('7.1 Rejects unauthenticated setting change (HTTP 401)', async () => {
      const res = await request(server, {
        ...baseUrl,
        path: '/api/v1/settings/customise',
        method: 'POST'
      }, { MLM_FEATURE_ENABLED: true });
      assert.strictEqual(res.status, 401);
    });

    await itAsync('7.2 Rejects non-admin cashier setting change (HTTP 403 Forbidden)', async () => {
      const res = await request(server, {
        ...baseUrl,
        path: '/api/v1/settings/customise',
        method: 'POST',
        headers: { 'Authorization': `Bearer ${cashierToken}` }
      }, { MLM_FEATURE_ENABLED: true });
      assert.strictEqual(res.status, 403);
    });

    // --------------------------------------------------------------------------
    // SUITE 8: Audit Logging & Restart Persistence
    // --------------------------------------------------------------------------
    console.log('\n[Suite 8] Audit Logging & Persistence Across Restarts');

    it('8.1 Audit log records all configuration modifications with user and timestamps', () => {
      const auditLogPath = path.join(getLogsDir(), 'customise_audit.log');
      assert(fs.existsSync(auditLogPath), 'Audit log file must exist');

      const content = fs.readFileSync(auditLogPath, 'utf8').trim().split('\n');
      assert(content.length >= 3, 'Must record multiple audit entries');

      const lastEntry = JSON.parse(content[content.length - 1]);
      assert(lastEntry.timestamp, 'Entry must contain timestamp');
      assert(lastEntry.user, 'Entry must contain user');
      assert(lastEntry.action === 'UPDATE_CUSTOMISE');
    });

    it('8.2 Persists settings in config.json and survives cache eviction / restart', () => {
      const rawConfig = JSON.parse(fs.readFileSync(configPath, 'utf8'));
      assert(rawConfig.customise, 'config.json must have customise block');
      assert.strictEqual(rawConfig.customise.MLM_FEATURE_ENABLED, false);
      assert.strictEqual(rawConfig.customise.CUSTOMER_NETWORK_ENABLED, false);

      // Invalidate memory cache and re-read
      featureFlags.resetCache();
      const freshRead = featureFlags.getCustomiseSettings();
      assert.strictEqual(freshRead.MLM_FEATURE_ENABLED, false);
      assert.strictEqual(freshRead.CUSTOMER_NETWORK_ENABLED, false);
    });

    console.log(`\n================================================================`);
    console.log(` ✅ ALL ${passed} / ${total} TESTS PASSED SUCCESSFULLY (100%)       `);
    console.log(`================================================================\n`);
  } finally {
    // Restore original config
    if (originalConfigContent) {
      fs.writeFileSync(configPath, originalConfigContent, 'utf8');
      featureFlags.resetCache();
    }
    server.close();
  }
}

if (require.main === module) {
  runCustomiseTestSuite().then(() => {
    process.exit(0);
  }).catch(err => {
    console.error('Test Suite Failed:', err);
    process.exit(1);
  });
}

module.exports = { runCustomiseTestSuite };
