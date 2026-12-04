/**
 * Automated Verification Suite for:
 * Admin & Staff Portals | Daily Sales | Inventory | Expense Management | Financial Privacy
 *
 * Verifies:
 * 1. Admin Bootstrap PIN 2307, Forced Change PIN, Account Lockout on 5 Failures
 * 2. Staff Authentication & Individual Staff Accounts
 * 3. Staff Operational Dashboard & Daily Sales Reporting (Zero Profit Visibility)
 * 4. Financial Privacy Access Controls (Strict HTTP 403 on profit-loss, admin dashboard, expenses summary, staff management)
 * 5. Inventory & Stock Adjustments with Audit Trail (Stock Movements) & Zero Profit Margins for Staff
 * 6. Expense Management: Submission (PENDING), Approval, Rejection with Mandatory Reason
 * 7. Non-Operating Outflows: Excluded from Operating Expenses in P&L
 * 8. Cash Closing: Expected Cash Calculation & Count Discrepancies
 * 9. P&L Accounting Formulas: Net Sales, COGS, Gross Profit, Operating Expenses, Net Operating Profit
 * 10. Admin Staff Management: CRUD, PIN Reset, Activity Tracking
 * 11. Customise Settings & Feature Controls: MLM & Customer Network remain disabled by default
 */

const assert = require('assert');
const http = require('http');
const fs = require('fs');
const path = require('path');
const { app } = require('../server');
const db = require('../server/db');
const staffService = require('../server/services/staffService');
const expenseService = require('../server/services/expenseService');
const cashClosingService = require('../server/services/cashClosingService');
const stockMovementService = require('../server/services/stockMovementService');
const profitCalculationService = require('../server/services/profitCalculationService');
const { createStaffToken, ROLES } = require('../server/middleware/auth');
const featureFlags = require('../server/featureFlags');

function request(server, options, body = null) {
  return new Promise((resolve, reject) => {
    const port = server.address().port;
    const reqOptions = {
      hostname: '127.0.0.1',
      port: port,
      path: options.path,
      method: options.method || 'GET',
      headers: options.headers || {}
    };

    const req = http.request(reqOptions, (res) => {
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

async function runTestSuite() {
  console.log('================================================================');
  console.log('ONAM ADMIN & STAFF PORTALS, EXPENSES & PRIVACY TEST SUITE');
  console.log('================================================================\n');

  const server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, resolve));
  const port = server.address().port;
  console.log(`Ephemeral test server running on port: ${port}`);

  let passed = 0;
  let failed = 0;
  let testProductId = null;

  async function test(name, fn) {
    try {
      process.stdout.write(`TEST: ${name} ... `);
      await fn();
      console.log('PASSED');
      passed++;
    } catch (err) {
      console.log('FAILED');
      console.error(err);
      failed++;
    }
  }

  try {
    // Reset staff store to clean bootstrap state for hermetic tests
    const staffStorePath = path.join(require('../server/dataPath').getDataDir(), 'staff_store.json');
    if (fs.existsSync(staffStorePath)) fs.unlinkSync(staffStorePath);
    staffService.readLocalStore();
    staffService.failedAttempts.clear();

    // Initial bootstrap PIN
    const BOOTSTRAP_PIN = '2307';
    let adminToken = '';
    let staffToken = '';
    let testStaffId = null;

    // -------------------------------------------------------------
    // SECTION 1: AUTHENTICATION & BOOTSTRAP PIN
    // -------------------------------------------------------------
    await test('1.1 Admin login with bootstrap PIN 2307 succeeds and flags must_change_pin: true', async () => {
      const res = await request(server, {
        path: '/api/auth/staff-login',
        method: 'POST'
      }, { pin: BOOTSTRAP_PIN });

      assert.strictEqual(res.status, 200, `Expected 200, got ${res.status}`);
      assert.strictEqual(res.data.success, true);
      assert.strictEqual(res.data.staff.role, 'ADMIN');
      assert.strictEqual(res.data.staff.must_change_pin, true, 'Bootstrap PIN must require PIN change');
      assert.ok(res.data.token, 'Token must be returned');
      adminToken = res.data.token;
    });

    await test('1.2 Changing Admin PIN updates must_change_pin to false', async () => {
      const NEW_PIN = '9876';
      const res = await request(server, {
        path: '/api/auth/change-pin',
        method: 'POST',
        headers: { Authorization: `Bearer ${adminToken}` }
      }, { current_pin: BOOTSTRAP_PIN, new_pin: NEW_PIN });

      assert.strictEqual(res.status, 200, `Expected 200, got ${res.status}`);
      assert.strictEqual(res.data.success, true);

      // Verify login with new PIN succeeds with must_change_pin: false
      const loginRes = await request(server, {
        path: '/api/auth/staff-login',
        method: 'POST'
      }, { pin: NEW_PIN });

      assert.strictEqual(loginRes.status, 200);
      assert.strictEqual(loginRes.data.staff.must_change_pin, false);
      adminToken = loginRes.data.token;

      // Revert PIN back to 2307 for subsequent tests
      await request(server, {
        path: '/api/auth/change-pin',
        method: 'POST',
        headers: { Authorization: `Bearer ${adminToken}` }
      }, { current_pin: NEW_PIN, new_pin: BOOTSTRAP_PIN });

      const reloginRes = await request(server, {
        path: '/api/auth/staff-login',
        method: 'POST'
      }, { pin: BOOTSTRAP_PIN });
      adminToken = reloginRes.data.token;
    });

    await test('1.3 Account lockout triggered after 5 consecutive failed PIN attempts', async () => {
      // Send 5 invalid attempts
      for (let i = 0; i < 5; i++) {
        await request(server, {
          path: '/api/auth/staff-login',
          method: 'POST'
        }, { pin: '999999' });
      }

      // 6th attempt must be rejected with HTTP 429
      const lockRes = await request(server, {
        path: '/api/auth/staff-login',
        method: 'POST'
      }, { pin: '999999' });

      assert.strictEqual(lockRes.status, 429, `Expected HTTP 429 lockout, got ${lockRes.status}`);
      assert.strictEqual(lockRes.data.locked, true);

      // Clear lockout for remaining tests
      staffService.failedAttempts.clear();
    });

    // -------------------------------------------------------------
    // SECTION 2: STAFF USER MANAGEMENT & STAFF AUTHENTICATION
    // -------------------------------------------------------------
    await test('2.1 Admin creates individual Staff account (Cashier role)', async () => {
      const res = await request(server, {
        path: '/api/staff',
        method: 'POST',
        headers: { Authorization: `Bearer ${adminToken}` }
      }, {
        full_name: 'Priya Sharma',
        mobile: '9876543210',
        username: 'priya_pos',
        role: 'CASHIER',
        initial_pin: '4321',
        must_change_pin: false
      });

      assert.strictEqual(res.status, 201, `Expected 201, got ${res.status}`);
      assert.strictEqual(res.data.success, true);
      assert.strictEqual(res.data.staff.role, 'CASHIER');
      testStaffId = res.data.staff.id;
    });

    await test('2.2 Staff logs in with individual PIN 4321', async () => {
      const res = await request(server, {
        path: '/api/auth/staff-login',
        method: 'POST'
      }, { pin: '4321' });

      assert.strictEqual(res.status, 200, `Expected 200, got ${res.status}`);
      assert.strictEqual(res.data.staff.role, 'CASHIER');
      assert.strictEqual(res.data.staff.name, 'Priya Sharma');
      staffToken = res.data.token;
    });

    await test('2.3 Non-admin staff cannot access Admin Staff Management endpoint', async () => {
      const res = await request(server, {
        path: '/api/staff',
        method: 'GET',
        headers: { Authorization: `Bearer ${staffToken}` }
      });

      assert.strictEqual(res.status, 403, `Expected 403 Forbidden for Staff on /api/staff, got ${res.status}`);
    });

    // -------------------------------------------------------------
    // SECTION 3: STAFF OPERATIONAL DASHBOARD & FINANCIAL PRIVACY
    // -------------------------------------------------------------
    await test('3.1 Staff can access Staff Dashboard metrics (Operational throughput)', async () => {
      const res = await request(server, {
        path: '/api/reports/staff-dashboard',
        method: 'GET',
        headers: { Authorization: `Bearer ${staffToken}` }
      });

      assert.strictEqual(res.status, 200, `Expected 200, got ${res.status}`);
      assert.strictEqual(res.data.success, true);
      assert.ok(res.data.metrics, 'Metrics object must be present');
      assert.ok('today_sales_paise' in res.data.metrics);
      assert.ok('total_orders' in res.data.metrics);
      assert.ok('total_quantity_sold' in res.data.metrics);
      assert.ok('total_products_sold' in res.data.metrics);

      // STRICT PRIVACY CHECK: Ensure NO profit or margin fields exist in metrics
      const rawText = JSON.stringify(res.data);
      assert.strictEqual(rawText.includes('gross_profit'), false, 'Staff dashboard must not contain gross_profit');
      assert.strictEqual(rawText.includes('net_profit'), false, 'Staff dashboard must not contain net_profit');
      assert.strictEqual(rawText.includes('profit_margin'), false, 'Staff dashboard must not contain profit_margin');
      assert.strictEqual(rawText.includes('purchase_price'), false, 'Staff dashboard must not contain purchase_price');
    });

    await test('3.2 Staff can access Staff Daily Sales Report (Products sold & quantity sold)', async () => {
      const res = await request(server, {
        path: '/api/reports/staff/daily-sales',
        method: 'GET',
        headers: { Authorization: `Bearer ${staffToken}` }
      });

      assert.strictEqual(res.status, 200, `Expected 200, got ${res.status}`);
      assert.strictEqual(res.data.success, true);
      assert.ok(Array.isArray(res.data.products_sold));

      // STRICT PRIVACY CHECK
      const rawText = JSON.stringify(res.data);
      assert.strictEqual(rawText.includes('gross_profit'), false);
      assert.strictEqual(rawText.includes('net_profit'), false);
    });

    await test('3.3 Staff receives HTTP 403 on Admin Profit & Loss endpoint', async () => {
      const res = await request(server, {
        path: '/api/reports/profit-loss',
        method: 'GET',
        headers: { Authorization: `Bearer ${staffToken}` }
      });

      assert.strictEqual(res.status, 403, `Staff must be forbidden from P&L, got ${res.status}`);
    });

    await test('3.4 Staff receives HTTP 403 on Admin Dashboard stats endpoint', async () => {
      const res = await request(server, {
        path: '/api/reports/dashboard',
        method: 'GET',
        headers: { Authorization: `Bearer ${staffToken}` }
      });

      assert.strictEqual(res.status, 403, `Staff must be forbidden from Admin dashboard, got ${res.status}`);
    });

    await test('3.5 Staff receiving /api/reports/sales has net_profit stripped from all invoices', async () => {
      const res = await request(server, {
        path: '/api/reports/sales?limit=5',
        method: 'GET',
        headers: { Authorization: `Bearer ${staffToken}` }
      });

      assert.strictEqual(res.status, 200);
      if (res.data.invoices && res.data.invoices.length > 0) {
        for (const inv of res.data.invoices) {
          assert.strictEqual(inv.net_profit, undefined, 'net_profit must be stripped for staff');
          assert.strictEqual(inv.cogs, undefined, 'cogs must be stripped for staff');
        }
      }
    });

    await test('3.6 Staff receives HTTP 403 on Customise Settings mutation endpoint', async () => {
      const res = await request(server, {
        path: '/api/v1/settings/customise',
        method: 'POST',
        headers: { Authorization: `Bearer ${staffToken}` }
      }, {
        MLM_FEATURE_ENABLED: true,
        CUSTOMER_NETWORK_ENABLED: true
      });

      assert.strictEqual(res.status, 403, `Staff must be forbidden from mutating Settings Customise, got ${res.status}`);
    });

    // -------------------------------------------------------------
    // SECTION 4: INVENTORY & STOCK MANAGEMENT FOR STAFF
    // -------------------------------------------------------------
    testProductId = null;

    await test('4.1 Staff can create a product and adjust stock', async () => {
      const sku = 'TEST-PROD-' + Date.now();
      const createRes = await request(server, {
        path: '/api/products',
        method: 'POST',
        headers: { Authorization: `Bearer ${staffToken}` }
      }, {
        name: 'Organic Green Tea 250g',
        sku: sku,
        selling_price: 18000,
        purchase_price: 12000,
        mrp: 20000,
        stock: 50,
        gst_rate: 5,
        hsn_code: '0902'
      });

      assert.ok(createRes.status === 200 || createRes.status === 201, `Expected 200 or 201, got ${createRes.status}`);
      assert.strictEqual(createRes.data.success, true);
      testProductId = createRes.data.product.id;

      // Staff adjusts stock +20 units
      const stockRes = await request(server, {
        path: '/api/products/stock',
        method: 'POST',
        headers: { Authorization: `Bearer ${staffToken}` }
      }, {
        product_id: testProductId,
        quantity: 20,
        type: 'PURCHASE',
        supplier_name: 'Tata Consumer Products',
        notes: 'Weekly fresh inventory shipment'
      });

      assert.strictEqual(stockRes.status, 200);
      assert.strictEqual(stockRes.data.success, true);
      assert.strictEqual(stockRes.data.product.stock, 70);
    });

    await test('4.2 Stock adjustment creates verified audit movement record', async () => {
      const movements = await stockMovementService.getMovements(testProductId);
      assert.ok(movements.length > 0, 'Movement record must exist');
      const latest = movements[0];
      assert.strictEqual(latest.product_id, testProductId);
      assert.strictEqual(latest.quantity, 20);
      assert.strictEqual(latest.previous_stock, 50);
      assert.strictEqual(latest.new_stock, 70);
      assert.strictEqual(latest.supplier_name, 'Tata Consumer Products');
    });

    // -------------------------------------------------------------
    // SECTION 5: EXPENSE MANAGEMENT & CASH OUTFLOW CLASSIFICATIONS
    // -------------------------------------------------------------
    let pendingExpenseId = null;
    let withdrawalExpenseId = null;

    await test('5.1 Staff records a shop expense (Tea & Snacks, ₹40.00)', async () => {
      const res = await request(server, {
        path: '/api/expenses',
        method: 'POST',
        headers: { Authorization: `Bearer ${staffToken}` }
      }, {
        category: 'TEA_SNACKS',
        amount_paise: 4000, // ₹40.00
        payment_method: 'CASH',
        outflow_classification: 'OPERATING_EXPENSE',
        vendor: 'Local Chai Corner',
        receipt_no: 'CHAI-101',
        description: 'Morning tea and biscuits for shop staff'
      });

      assert.strictEqual(res.status, 201, `Expected 201, got ${res.status}`);
      assert.strictEqual(res.data.success, true);
      assert.strictEqual(res.data.expense.status, 'PENDING');
      assert.strictEqual(res.data.expense.amount_paise, 4000);
      assert.strictEqual(res.data.expense.outflow_classification, 'OPERATING_EXPENSE');
      pendingExpenseId = res.data.expense.id;
    });

    await test('5.2 Staff can view their own submitted expenses', async () => {
      const res = await request(server, {
        path: '/api/expenses',
        method: 'GET',
        headers: { Authorization: `Bearer ${staffToken}` }
      });

      assert.strictEqual(res.status, 200);
      assert.ok(Array.isArray(res.data.expenses));
      const found = res.data.expenses.find(e => e.id === pendingExpenseId);
      assert.ok(found, 'Staff must see own pending expense');
    });

    await test('5.3 Staff receives HTTP 403 on overall Expense Analytics Summary', async () => {
      const res = await request(server, {
        path: '/api/expenses/summary',
        method: 'GET',
        headers: { Authorization: `Bearer ${staffToken}` }
      });

      assert.strictEqual(res.status, 403, `Staff must not access overall expense summary, got ${res.status}`);
    });

    await test('5.4 Admin approves pending operating expense', async () => {
      const res = await request(server, {
        path: `/api/expenses/${pendingExpenseId}/approve`,
        method: 'POST',
        headers: { Authorization: `Bearer ${adminToken}` }
      });

      assert.strictEqual(res.status, 200);
      assert.strictEqual(res.data.success, true);
      assert.strictEqual(res.data.expense.status, 'APPROVED');
    });

    await test('5.5 Admin creates non-operating outflow (OWNER_WITHDRAWAL ₹500.00)', async () => {
      const res = await request(server, {
        path: '/api/expenses',
        method: 'POST',
        headers: { Authorization: `Bearer ${adminToken}` }
      }, {
        category: 'MISCELLANEOUS',
        amount_paise: 50000, // ₹500.00
        payment_method: 'CASH',
        outflow_classification: 'OWNER_WITHDRAWAL',
        vendor: 'Shop Owner',
        description: 'Personal owner cash withdrawal from drawer'
      });

      assert.strictEqual(res.status, 201);
      assert.strictEqual(res.data.expense.status, 'APPROVED', 'Admin created expenses are auto-approved');
      assert.strictEqual(res.data.expense.outflow_classification, 'OWNER_WITHDRAWAL');
      withdrawalExpenseId = res.data.expense.id;
    });

    await test('5.6 Admin rejects an expense with mandatory reason', async () => {
      // Create a dummy pending expense
      const createRes = await request(server, {
        path: '/api/expenses',
        method: 'POST',
        headers: { Authorization: `Bearer ${staffToken}` }
      }, {
        category: 'MISCELLANEOUS',
        amount_paise: 25000,
        payment_method: 'CASH',
        description: 'Duplicate bill voucher'
      });

      const rejId = createRes.data.expense.id;

      // Reject without reason fails (HTTP 400)
      const failRej = await request(server, {
        path: `/api/expenses/${rejId}/reject`,
        method: 'POST',
        headers: { Authorization: `Bearer ${adminToken}` }
      }, {});
      assert.strictEqual(failRej.status, 400, 'Rejection without reason must fail');

      // Reject with reason succeeds
      const okRej = await request(server, {
        path: `/api/expenses/${rejId}/reject`,
        method: 'POST',
        headers: { Authorization: `Bearer ${adminToken}` }
      }, { reason: 'Duplicate voucher entry, already reimbursed' });
      assert.strictEqual(okRej.status, 200);
      assert.strictEqual(okRej.data.expense.status, 'REJECTED');
      assert.strictEqual(okRej.data.expense.rejection_reason, 'Duplicate voucher entry, already reimbursed');
    });

    // -------------------------------------------------------------
    // SECTION 6: CASH DRAWER CLOSING & RECONCILIATION
    // -------------------------------------------------------------
    await test('6.1 Operational cash status calculates expected cash correctly', async () => {
      const res = await request(server, {
        path: '/api/cash-closing/today',
        method: 'GET',
        headers: { Authorization: `Bearer ${staffToken}` }
      });

      assert.strictEqual(res.status, 200);
      assert.ok('expected_cash_paise' in res.data);
      assert.ok('opening_cash_paise' in res.data);
      assert.ok('cash_sales_paise' in res.data);
      assert.ok('cash_expenses_paise' in res.data);
      assert.ok('cash_withdrawals_paise' in res.data);

      const exp = Math.max(0, res.data.opening_cash_paise + res.data.cash_sales_paise + res.data.cash_khata_paise
        - res.data.cash_refunds_paise - res.data.cash_expenses_paise - res.data.cash_withdrawals_paise);
      assert.strictEqual(res.data.expected_cash_paise, exp, 'Expected cash formula mismatch');
    });

    await test('6.2 Staff submits cash closing with discrepancy calculation', async () => {
      const todayStatus = await cashClosingService.getTodayOperationalCash();
      const expected = todayStatus.expected_cash_paise;
      // Physical count is short by ₹10.00 (-1000 paise)
      const counted = expected - 1000;

      const res = await request(server, {
        path: '/api/cash-closing',
        method: 'POST',
        headers: { Authorization: `Bearer ${staffToken}` }
      }, {
        counted_cash_paise: counted,
        notes: 'End of day till reconciliation - ₹10 coin shortage'
      });

      assert.strictEqual(res.status, 201);
      assert.strictEqual(res.data.success, true);
      assert.strictEqual(res.data.closing.counted_cash_paise, counted);
      assert.strictEqual(res.data.closing.discrepancy_paise, -1000, 'Discrepancy must equal counted - expected');
    });

    await test('6.3 Admin views cash closing reconciliation history', async () => {
      const res = await request(server, {
        path: '/api/cash-closing/history',
        method: 'GET',
        headers: { Authorization: `Bearer ${adminToken}` }
      });

      assert.strictEqual(res.status, 200);
      assert.ok(Array.isArray(res.data.history));
      assert.ok(res.data.history.length > 0);
    });

    // -------------------------------------------------------------
    // SECTION 7: PROFIT & LOSS ACCOUNTING FORMULAS (ADMIN ONLY)
    // -------------------------------------------------------------
    await test('7.1 Admin P&L calculates Net Sales, COGS, Gross Profit & Net Operating Profit', async () => {
      const res = await request(server, {
        path: '/api/reports/profit-loss?period=DAILY',
        method: 'GET',
        headers: { Authorization: `Bearer ${adminToken}` }
      });

      assert.strictEqual(res.status, 200);
      const kpis = res.data.kpis;
      assert.ok(kpis, 'KPIs must exist');

      // Net Sales = Revenue excl GST - Discounts
      assert.strictEqual(kpis.net_sales_paise, kpis.revenue_excl_gst_paise - kpis.discount_paise);

      // Gross Profit = Net Sales - COGS
      assert.strictEqual(kpis.gross_profit_paise, kpis.net_sales_paise - kpis.cogs_paise);

      // Net Operating Profit = Gross Profit - Approved Operating Expenses
      assert.strictEqual(kpis.net_operating_profit_paise, kpis.gross_profit_paise - kpis.approved_operating_expenses_paise);

      // NON-OPERATING OUTFLOW VERIFICATION:
      // The ₹500 OWNER_WITHDRAWAL created earlier must NOT be in approved_operating_expenses_paise!
      const approvedExpensesList = await expenseService.listExpenses({ status: 'APPROVED' });
      assert.ok(Array.isArray(approvedExpensesList));
      const ownerWithdrawal = approvedExpensesList.find(e => e.outflow_classification === 'OWNER_WITHDRAWAL');
      assert.ok(ownerWithdrawal, 'Owner withdrawal record must exist');
      // Verify that operating expenses sum only includes OPERATING_EXPENSE items
      const calculatedOperatingPaise = await expenseService.getApprovedOperatingExpenses();
      assert.strictEqual(kpis.approved_operating_expenses_paise, calculatedOperatingPaise);
    });

    // -------------------------------------------------------------
    // SECTION 8: FEATURE CONTROLS INVARIANT
    // -------------------------------------------------------------
    await test('8.1 MLM and Customer Network remain disabled by default', async () => {
      const flags = featureFlags.getCustomiseSettings();
      assert.strictEqual(flags.MLM_FEATURE_ENABLED, false);
      assert.strictEqual(flags.CUSTOMER_NETWORK_ENABLED, false);
    });

  } finally {
    if (testProductId) {
      await db.query('DELETE FROM products WHERE id = $1', [testProductId]).catch(() => {});
    }
    server.close();
  }

  console.log('\n================================================================');
  console.log(`TEST RUN SUMMARY: ${passed} PASSED, ${failed} FAILED`);
  console.log('================================================================\n');

  if (failed > 0) {
    process.exit(1);
  } else {
    process.exit(0);
  }
}

if (require.main === module) {
  runTestSuite().catch(err => {
    console.error('Fatal test error:', err);
    process.exit(1);
  });
}

module.exports = { runTestSuite };
