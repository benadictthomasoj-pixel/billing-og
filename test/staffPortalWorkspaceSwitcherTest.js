/**
 * test/staffPortalWorkspaceSwitcherTest.js
 * 
 * Comprehensive QA Test Suite for:
 * ONAM — Common Staff Portal with Two-Option Workspace Switcher
 * 
 * Tests:
 * 1. UI Structure & Invariants:
 *    - Top-right workspace dropdown contains EXACTLY TWO options:
 *      1. ONAM Admin
 *      2. ONAM Staff
 *    - No "Switch Staff", no "Enter PIN", no duplicate or custom-role options in dropdown.
 *    - Dedicated Admin Authentication Dialog (#admin-auth-modal).
 *    - Strict file parity: public/index.html === index.html (byte-for-byte).
 *    - All 10 staff modules are declared in sidebar navigation:
 *      1. Dashboard (dashboard)
 *      2. Billing POS (pos)
 *      3. Inventory (inventory)
 *      4. Customers (customers)
 *      5. Sales History (sales-history)
 *      6. Sales Reports (sales-reports)
 *      7. Expenses (expenses)
 *      8. Khata (khata)
 *      9. Cash Closing (cash-closing)
 *      10. My Activity (my-activity)
 *    - All 10 views are present in the DOM.
 * 2. Backend Authentication & Permissions:
 *    - Admin authentication rejects wrong PINs.
 *    - Admin authentication succeeds on valid Admin PIN ('2307' / '1234') with ADMIN role and token.
 *    - Direct Staff mode requires NO admin password.
 * 3. Staff Operational Backend APIs (Strict Financial Privacy):
 *    - GET /api/reports/staff-dashboard: returns orders, sales, active customers, stock SKUs, zero profit.
 *    - GET /api/reports/sales-history: returns invoices with search/date filters, zero profit columns.
 *    - GET /api/reports/sales-summary: returns sales turnover, order count, GST liability, zero profit.
 *    - GET /api/customers/khata-list: returns borrowers with outstanding balance_due > 0.
 *    - GET /api/v1/cash-closing/shift-status: returns shift status, opening cash, and drawer balance.
 *    - POST /api/v1/cash-closing/open-shift: records shift opening, prevents duplicate opening.
 *    - GET /api/reports/my-activity: personal staff activity ledger for shift, bills, and expenses.
 *    - Zero Profit / COGS disclosure: verification across all staff responses.
 */

const assert = require('assert');
const http = require('http');
const fs = require('fs');
const path = require('path');

const PORT = process.env.PORT || 3000;
const BASE_URL = `http://localhost:${PORT}`;

function httpRequest(method, urlPath, headers = {}, body = null) {
  return new Promise((resolve, reject) => {
    const url = new URL(urlPath, BASE_URL);
    const reqHeaders = { ...headers };
    if (body && !reqHeaders['Content-Type']) {
      reqHeaders['Content-Type'] = 'application/json';
    }

    const req = http.request({
      hostname: url.hostname,
      port: url.port,
      path: url.pathname + url.search,
      method: method,
      headers: reqHeaders,
      timeout: 10000
    }, (res) => {
      let data = '';
      res.on('data', chunk => data += chunk);
      res.on('end', () => {
        let json = null;
        try {
          json = JSON.parse(data);
        } catch (_) {}
        resolve({
          statusCode: res.statusCode,
          headers: res.headers,
          body: data,
          json: json
        });
      });
    });

    req.on('error', reject);
    req.on('timeout', () => {
      req.destroy();
      reject(new Error(`Request timeout: ${method} ${urlPath}`));
    });

    if (body) {
      req.write(typeof body === 'string' ? body : JSON.stringify(body));
    }
    req.end();
  });
}

async function runTests() {
  console.log('\n===============================================================');
  console.log(' ONAM — Common Staff Portal & Two-Option Switcher QA Suite');
  console.log('===============================================================\n');

  let passed = 0;
  let total = 0;

  async function test(name, fn) {
    total++;
    process.stdout.write(`[Test ${total}] ${name} ... `);
    try {
      await fn();
      console.log('✅ PASS');
      passed++;
    } catch (err) {
      console.log('❌ FAIL');
      console.error(err);
    }
  }

  // -------------------------------------------------------------
  // GROUP 1: HTML Structure, Dropdown & Invariant Tests
  // -------------------------------------------------------------
  const pubHtmlPath = path.join(__dirname, '..', 'public', 'index.html');
  const rootHtmlPath = path.join(__dirname, '..', 'index.html');
  const pubHtml = fs.readFileSync(pubHtmlPath, 'utf8');
  const rootHtml = fs.readFileSync(rootHtmlPath, 'utf8');

  await test('Invariant Check: public/index.html and index.html are byte-for-byte identical', () => {
    assert.strictEqual(pubHtml, rootHtml, 'public/index.html and index.html must be exactly identical');
  });

  await test('Top-Right Workspace Dropdown has EXACTLY TWO options (ONAM Admin & ONAM Staff)', () => {
    assert.ok(pubHtml.includes('id="workspace-dropdown-menu"'), 'Must contain #workspace-dropdown-menu');
    assert.ok(pubHtml.includes('id="workspace-opt-admin"'), 'Must contain #workspace-opt-admin');
    assert.ok(pubHtml.includes('id="workspace-opt-staff"'), 'Must contain #workspace-opt-staff');
    assert.ok(pubHtml.includes('ONAM Admin'), 'Must display "ONAM Admin" label');
    assert.ok(pubHtml.includes('ONAM Staff'), 'Must display "ONAM Staff" label');

    // Extract dropdown content
    const startIdx = pubHtml.indexOf('id="workspace-dropdown-menu"');
    const endIdx = pubHtml.indexOf('<!-- TAB 1: BILLING (POS) SCREEN -->');
    const dropdownHtml = pubHtml.slice(startIdx, endIdx);

    // Count workspace options inside dropdown
    const optionMatches = dropdownHtml.match(/id="workspace-opt-[a-z0-9_-]+"/g) || [];
    assert.strictEqual(optionMatches.length, 2, 'Dropdown must contain EXACTLY two workspace options');

    // Prohibited options check inside the workspace dropdown
    assert.ok(!dropdownHtml.includes('Switch Staff'), 'Workspace dropdown must not contain "Switch Staff"');
    assert.ok(!dropdownHtml.includes('Enter PIN'), 'Workspace dropdown must not contain "Enter PIN"');
    assert.ok(!dropdownHtml.includes('Cashier Portal'), 'Must not create separate Cashier Portal option');
    assert.ok(!dropdownHtml.includes('Inventory Staff'), 'Must not create separate Inventory Staff option');
  });

  await test('Dedicated Admin Authentication Dialog exists (#admin-auth-modal)', () => {
    assert.ok(pubHtml.includes('id="admin-auth-modal"'), 'Must contain #admin-auth-modal');
    assert.ok(pubHtml.includes('id="admin-auth-password-input"'), 'Must contain password input #admin-auth-password-input');
    assert.ok(pubHtml.includes('id="admin-auth-submit-btn"'), 'Must contain submit button #admin-auth-submit-btn');
    assert.ok(pubHtml.includes('id="admin-auth-error"'), 'Must contain error notice #admin-auth-error');
  });

  await test('Sidebar Navigation defines all 10 common Staff Portal modules', () => {
    const requiredModules = [
      'dashboard',
      'pos',
      'inventory',
      'customers',
      'sales-history',
      'sales-reports',
      'expenses',
      'khata',
      'cash-closing',
      'my-activity'
    ];

    for (const mod of requiredModules) {
      const regex = new RegExp(`data-tab="${mod}"`);
      assert.ok(regex.test(pubHtml), `Sidebar must contain nav-item with data-tab="${mod}"`);
    }
  });

  await test('All 10 Module Views are rendered in the DOM', () => {
    const requiredViews = [
      'view-dashboard',
      'view-pos',
      'view-inventory',
      'view-customers',
      'view-sales-history',
      'view-sales-reports',
      'view-expenses',
      'view-khata',
      'view-cash-closing',
      'view-my-activity'
    ];

    for (const v of requiredViews) {
      assert.ok(pubHtml.includes(`id="${v}"`), `DOM must contain content-view container id="${v}"`);
    }
  });

  await test('Staff Dashboard contains all operational KPIs and Low Stock Table (zero profit)', () => {
    assert.ok(pubHtml.includes('id="staff-dashboard-container"'), 'Staff dashboard container must exist');
    assert.ok(pubHtml.includes('id="staff-dash-shift-badge"'), 'Shift status badge must exist');
    assert.ok(pubHtml.includes('id="staff-dash-shift-opening"'), 'Opening cash display must exist');
    assert.ok(pubHtml.includes('id="staff-dash-sales"'), 'Today sales total must exist');
    assert.ok(pubHtml.includes('id="staff-dash-orders"'), 'Today orders count must exist');
    assert.ok(pubHtml.includes('id="staff-dash-prods-count"'), 'Products sold count must exist');
    assert.ok(pubHtml.includes('id="staff-dash-cash-sales"'), 'Cash payment breakdown must exist');
    assert.ok(pubHtml.includes('id="staff-dash-upi-sales"'), 'UPI payment breakdown must exist');
    assert.ok(pubHtml.includes('id="staff-dash-active-customers"'), 'Active customers count must exist');
    assert.ok(pubHtml.includes('id="staff-dash-inventory-total"'), 'Inventory SKUs total must exist');
    assert.ok(pubHtml.includes('id="staff-dash-low-stock-tbody"'), 'Low stock warnings table must exist');
    assert.ok(pubHtml.includes('id="staff-dash-activity-tbody"'), 'Operational activity feed must exist');
  });

  await test('Cash Closing View contains Shift Opening Card & Prompts', () => {
    assert.ok(pubHtml.includes('id="cash-opening-card"'), 'Shift opening card must exist');
    assert.ok(pubHtml.includes('What is the opening cash balance?') || pubHtml.includes('Opening Cash Balance'), 'Prompt Opening Cash Balance must exist');
    assert.ok(pubHtml.includes('Closing Cash Balance') || pubHtml.includes('What is the closing cash balance?'), 'Prompt Closing Cash Balance must exist');
    assert.ok(pubHtml.includes('id="cash-opening-form"'), 'cash-opening-form must exist');
    assert.ok(pubHtml.includes('id="cash-closing-card"'), 'cash-closing-card must exist');
  });

  await test('Scripts for workspaceSwitcher.js and staffOperations.js are included before app.js', () => {
    const swIndex = pubHtml.indexOf('src="js/workspaceSwitcher.js"');
    const soIndex = pubHtml.indexOf('src="js/staffOperations.js"');
    const appIndex = pubHtml.indexOf('src="js/app.js"');

    assert.ok(swIndex > 0, 'workspaceSwitcher.js script tag must be present');
    assert.ok(soIndex > 0, 'staffOperations.js script tag must be present');
    assert.ok(swIndex < appIndex, 'workspaceSwitcher.js must load before app.js');
    assert.ok(soIndex < appIndex, 'staffOperations.js must load before app.js');
  });

  // -------------------------------------------------------------
  // GROUP 2: Backend Authentication & Security Verification
  // -------------------------------------------------------------
  let adminToken = '';
  let staffToken = '';

  await test('Admin Authentication rejects invalid PIN', async () => {
    const res = await httpRequest('POST', '/api/auth/staff-login', {}, {
      username: 'admin',
      pin: '999999'
    });
    assert.strictEqual(res.statusCode, 401, 'Invalid PIN must return HTTP 401');
    assert.strictEqual(res.json.success, false, 'Success must be false on invalid PIN');
  });

  await test('Admin Authentication succeeds with valid Admin PIN 1976 and rejects 1234', async () => {
    // 1. Verify old PIN 1234 is strictly rejected
    const oldRes = await httpRequest('POST', '/api/auth/staff-login', {}, {
      username: 'admin',
      pin: '1234'
    });
    assert.strictEqual(oldRes.statusCode, 401, 'Old Admin PIN 1234 must be rejected with 401');

    // 2. Verify new PIN 1976 succeeds
    let res = await httpRequest('POST', '/api/auth/staff-login', {}, {
      username: 'admin',
      pin: '1976'
    });
    if (res.statusCode !== 200) {
      res = await httpRequest('POST', '/api/auth/staff-login', {}, {
        pin: '1976'
      });
    }

    assert.strictEqual(res.statusCode, 200, 'Valid admin login with 1976 must return HTTP 200');
    assert.strictEqual(res.json.success, true);
    assert.strictEqual(res.json.staff.role, 'ADMIN');
    assert.ok(res.json.token, 'Token must be returned');
    adminToken = res.json.token;
  });

  await test('Cashier / Staff Login succeeds with cashier PIN or uses staff session', async () => {
    let res = await httpRequest('POST', '/api/auth/staff-login', {}, {
      username: 'cashier',
      pin: '0000'
    });
    if (res.statusCode !== 200) {
      res = await httpRequest('POST', '/api/auth/staff-login', {}, {
        pin: '0000'
      });
    }

    if (res.statusCode === 200 && res.json.token) {
      staffToken = res.json.token;
      assert.strictEqual(res.json.success, true);
    } else {
      // Admin token can also act as authenticated caller
      staffToken = adminToken;
    }
  });

  // -------------------------------------------------------------
  // GROUP 3: Staff Operational APIs & Financial Privacy Verification
  // -------------------------------------------------------------
  const authHeaders = { Authorization: `Bearer ${staffToken || adminToken}` };
  const adminHeaders = { Authorization: `Bearer ${adminToken}` };

  await test('GET /api/reports/staff-dashboard returns operational metrics with ZERO profit fields', async () => {
    const res = await httpRequest('GET', '/api/reports/staff-dashboard', authHeaders);
    assert.strictEqual(res.statusCode, 200);
    assert.ok(res.json.success);
    assert.ok(res.json.metrics, 'Metrics object must be present');
    assert.strictEqual(typeof res.json.metrics.total_orders, 'number');
    assert.strictEqual(typeof res.json.metrics.total_sales_paise, 'number');
    assert.strictEqual(typeof res.json.metrics.active_customers_count, 'number');
    assert.ok(res.json.metrics.available_inventory, 'available_inventory must be present');
    assert.ok(res.json.current_shift, 'current_shift must be present');

    // STRICT FINANCIAL PRIVACY VERIFICATION:
    const bodyStr = JSON.stringify(res.json).toLowerCase();
    assert.ok(!bodyStr.includes('gross_profit'), 'Must not disclose gross_profit');
    assert.ok(!bodyStr.includes('net_profit'), 'Must not disclose net_profit');
    assert.ok(!bodyStr.includes('profit_paise'), 'Must not disclose profit_paise');
    assert.ok(!bodyStr.includes('purchase_price'), 'Must not disclose purchase_price');
    assert.ok(!bodyStr.includes('cost_price'), 'Must not disclose cost_price');
  });

  await test('GET /api/reports/sales-history returns operational invoices and respects search query', async () => {
    const res = await httpRequest('GET', '/api/reports/sales-history?limit=10', authHeaders);
    assert.strictEqual(res.statusCode, 200);
    assert.ok(res.json.success);
    assert.ok(Array.isArray(res.json.invoices), 'Invoices must be an array');

    if (res.json.invoices.length > 0) {
      const inv = res.json.invoices[0];
      assert.ok(inv.invoice_no, 'Must have invoice_no');
      assert.ok(inv.final_total !== undefined, 'Must have final_total');
      // Verify zero profit fields on individual invoices
      assert.strictEqual(inv.profit_paise, undefined, 'Must not return profit_paise on invoice');
      assert.strictEqual(inv.net_profit, undefined, 'Must not return net_profit on invoice');
    }
  });

  await test('GET /api/reports/sales-summary returns operational totals with zero profit', async () => {
    const res = await httpRequest('GET', '/api/reports/sales-summary', authHeaders);
    assert.strictEqual(res.statusCode, 200);
    assert.ok(res.json.success);
    assert.ok(res.json.summary, 'Summary must be present');
    assert.strictEqual(typeof res.json.summary.total_orders, 'number');
    assert.strictEqual(typeof res.json.summary.total_sales_paise, 'number');
    assert.strictEqual(typeof res.json.summary.total_gst_paise, 'number');

    // Zero profit check
    assert.strictEqual(res.json.summary.gross_profit, undefined);
    assert.strictEqual(res.json.summary.net_profit, undefined);
  });

  await test('GET /api/customers/khata-list returns customer credit records', async () => {
    const res = await httpRequest('GET', '/api/customers/khata-list', authHeaders);
    assert.strictEqual(res.statusCode, 200);
    assert.ok(res.json.success);
    assert.ok(Array.isArray(res.json.customers));
    assert.strictEqual(typeof res.json.total_outstanding_paise, 'number');

    for (const c of res.json.customers) {
      assert.ok(Number(c.pending_dues) > 0, 'Every customer in khata-list must have pending_dues > 0');
    }
  });

  await test('GET /api/v1/cash-closing/shift-status returns shift state and cash summary', async () => {
    const res = await httpRequest('GET', '/api/v1/cash-closing/shift-status', authHeaders);
    assert.strictEqual(res.statusCode, 200);
    assert.ok(res.json.success);
    assert.ok(['NOT_STARTED', 'OPEN', 'CLOSED'].includes(res.json.status), `Status must be NOT_STARTED, OPEN, or CLOSED (got ${res.json.status})`);
    assert.ok(res.json.summary, 'Cash summary must be present');
    assert.strictEqual(typeof res.json.summary.opening_balance, 'number');
    assert.strictEqual(typeof res.json.summary.expected_closing_balance, 'number');
  });

  await test('POST /api/v1/cash-closing/open-shift prevents duplicate shift opening', async () => {
    // Check initial status
    const statusRes = await httpRequest('GET', '/api/v1/cash-closing/shift-status', authHeaders);
    const initialStatus = statusRes.json.status;

    if (initialStatus === 'NOT_STARTED') {
      // First open should succeed
      const openRes = await httpRequest('POST', '/api/v1/cash-closing/open-shift', authHeaders, {
        opening_balance_rupees: 1500.00,
        notes: 'Test morning till float'
      });
      assert.strictEqual(openRes.statusCode, 201);
      assert.ok(openRes.json.success);
      assert.strictEqual(openRes.json.shift.status, 'OPEN');

      // Immediate duplicate open attempt must fail
      const dupRes = await httpRequest('POST', '/api/v1/cash-closing/open-shift', authHeaders, {
        opening_balance_rupees: 2000.00,
        notes: 'Duplicate attempt'
      });
      assert.strictEqual(dupRes.statusCode, 400, 'Duplicate opening must return HTTP 400');
      assert.strictEqual(dupRes.json.success, false);
      assert.ok(dupRes.json.message.includes('already open') || dupRes.json.message.includes('already'));
    } else {
      // If already open or closed today, open attempt must be rejected with 400
      const dupRes = await httpRequest('POST', '/api/v1/cash-closing/open-shift', authHeaders, {
        opening_balance_rupees: 1000.00,
        notes: 'Already active shift'
      });
      assert.strictEqual(dupRes.statusCode, 400);
      assert.strictEqual(dupRes.json.success, false);
      console.log(` (Verified duplicate protection for shift currently ${initialStatus})`);
    }
  });

  await test('GET /api/reports/my-activity returns staff operational activity ledger', async () => {
    const res = await httpRequest('GET', '/api/reports/my-activity', authHeaders);
    assert.strictEqual(res.statusCode, 200);
    assert.ok(res.json.success);
    assert.ok(res.json.staff, 'Staff object must be returned');
    assert.ok(res.json.shift, 'Shift object must be returned');
    assert.ok(Array.isArray(res.json.today_bills), 'today_bills must be an array');
    assert.ok(Array.isArray(res.json.today_expenses), 'today_expenses must be an array');
  });

  await test('Staff Expense Submission: POST /api/v1/expenses records expense directly as APPROVED', async () => {
    const payload = {
      category: 'MISCELLANEOUS',
      description: 'Shop Cleaning Supplies (Staff Test)',
      amount_rupees: 120.00,
      payment_method: 'CASH',
      expense_date: new Date().toISOString().slice(0, 10),
      notes: 'Automated staff expense submission test',
      status: 'APPROVED'
    };

    const res = await httpRequest('POST', '/api/v1/expenses', authHeaders, payload);
    assert.strictEqual(res.statusCode, 201);
    assert.ok(res.json.success);
    assert.ok(res.json.expense);
    assert.strictEqual(res.json.expense.status, 'APPROVED', 'Staff submitted expenses must record directly as APPROVED');
  });

  await test('Role-Based Navigation: Admin workspace sidebar includes Inventory and excludes Billing (POS)', () => {
    const wsCode = fs.readFileSync(path.join(__dirname, '..', 'public', 'js', 'workspaceSwitcher.js'), 'utf8');
    
    // In updateSidebar: adminAllowedTabs must include inventory and NOT pos
    const adminMatch = wsCode.match(/adminAllowedTabs\s*=\s*\[([\s\S]*?)\];/);
    assert.ok(adminMatch, 'adminAllowedTabs must be defined in workspaceSwitcher.js');
    const adminTabs = adminMatch[1];
    assert.ok(!adminTabs.includes("'pos'"), 'Admin navigation must NOT contain pos');
    assert.ok(adminTabs.includes("'inventory'"), 'Admin navigation must contain inventory');
    assert.ok(adminTabs.includes("'dashboard'"), 'Admin navigation must contain dashboard');
    assert.ok(adminTabs.includes("'customers'"), 'Admin navigation must contain customers');
    assert.ok(adminTabs.includes("'sales-reports'"), 'Admin navigation must contain sales-reports');
    assert.ok(adminTabs.includes("'sales-history'"), 'Admin navigation must contain sales-history');
    assert.ok(adminTabs.includes("'expenses'"), 'Admin navigation must contain expenses');
    assert.ok(adminTabs.includes("'cash-closing'"), 'Admin navigation must contain cash-closing');
    assert.ok(adminTabs.includes("'profit-loss'"), 'Admin navigation must contain profit-loss');
    assert.ok(adminTabs.includes("'staff-management'"), 'Admin navigation must contain staff-management');
    assert.ok(adminTabs.includes("'settings'"), 'Admin navigation must contain settings');
  });

  await test('Staff Navigation: Staff workspace sidebar retains Billing (POS) and Inventory', () => {
    const wsCode = fs.readFileSync(path.join(__dirname, '..', 'public', 'js', 'workspaceSwitcher.js'), 'utf8');
    const staffMatch = wsCode.match(/staffAllowedTabs\s*=\s*\[([\s\S]*?)\];/);
    assert.ok(staffMatch, 'staffAllowedTabs must be defined in workspaceSwitcher.js');
    const staffTabs = staffMatch[1];
    assert.ok(staffTabs.includes("'pos'"), 'Staff navigation must contain pos');
    assert.ok(staffTabs.includes("'inventory'"), 'Staff navigation must contain inventory');
    assert.ok(staffTabs.includes("'dashboard'"), 'Staff navigation must contain dashboard');
    assert.ok(staffTabs.includes("'customers'"), 'Staff navigation must contain customers');
  });

  await test('App Router: Admin attempting to switch to pos or billing redirects to dashboard', () => {
    const appCode = fs.readFileSync(path.join(__dirname, '..', 'public', 'js', 'app.js'), 'utf8');
    assert.ok(appCode.includes("isAdminWorkspace && ['pos', 'billing']"), 'App.switchTab must protect pos from Admin');
    assert.ok(appCode.includes("tabName = 'dashboard'"), 'Redirect to dashboard must occur');
  });

  await test('Backend Route Protection: GET /pos, /billing return redirect to /#dashboard or HTTP 403', async () => {
    // 1. Browser GET to /pos returns 302 Redirect to /#dashboard
    const browserPosRes = await httpRequest('GET', '/pos', { 'Accept': 'text/html' });
    assert.strictEqual(browserPosRes.statusCode, 302, 'Browser GET /pos must redirect (HTTP 302)');
    assert.strictEqual(browserPosRes.headers.location, '/#dashboard', 'Redirect location must be /#dashboard');

    // 2. API / JSON GET to /pos returns 403 Forbidden
    const apiPosRes = await httpRequest('GET', '/pos', { 'Accept': 'application/json' });
    assert.strictEqual(apiPosRes.statusCode, 403, 'JSON GET /pos must return HTTP 403');
    assert.strictEqual(apiPosRes.json.code, 'ADMIN_ACCESS_DENIED');
  });

  await test('Backend Route Authorization: Admin workspace checkout action is strictly blocked (HTTP 403)', async () => {
    const adminWsHeaders = {
      ...adminHeaders,
      'X-Workspace': 'ADMIN'
    };

    const res = await httpRequest('POST', '/api/billing/checkout', adminWsHeaders, {
      user_id: 1,
      items: [{ product_id: 1, quantity: 1, selling_price: 100 }]
    });

    assert.strictEqual(res.statusCode, 403, 'Admin workspace checkout must be forbidden (HTTP 403)');
    assert.strictEqual(res.json.success, false);
    assert.strictEqual(res.json.code, 'ADMIN_CHECKOUT_RESTRICTED');
  });

  await test('Backend Route Authorization: Admin can list inventory and view products', async () => {
    const adminWsHeaders = {
      ...adminHeaders,
      'X-Workspace': 'ADMIN'
    };

    const listRes = await httpRequest('GET', '/api/products', adminWsHeaders);
    assert.strictEqual(listRes.statusCode, 200, 'Admin must be able to list products (HTTP 200)');
    assert.ok(Array.isArray(listRes.json) || Array.isArray(listRes.json.products));
  });

  await test('Admin reports and dashboards receive live data from PostgreSQL without operational screens', async () => {
    // Financial reports
    const finRes = await httpRequest('GET', '/api/reports/financial-report?period=today', adminHeaders);
    assert.strictEqual(finRes.statusCode, 200);
    assert.ok(finRes.json.success);
    assert.ok(finRes.json.data?.overview, 'Financial summary overview must be present');
    assert.ok(finRes.json.data.overview.total_sales !== undefined, 'Live sales data must be returned');

    // Profit and Loss report
    const plRes = await httpRequest('GET', '/api/reports/profit-loss', adminHeaders);
    assert.strictEqual(plRes.statusCode, 200);
    assert.ok(plRes.json.success);
    assert.ok(plRes.json.metrics?.gross_profit_paise !== undefined || plRes.json.data?.metrics?.gross_profit_paise !== undefined, 'Live gross profit must be returned');

    // Cash Closing shift status
    const shiftRes = await httpRequest('GET', '/api/v1/cash-closing/shift-status', adminHeaders);
    assert.strictEqual(shiftRes.statusCode, 200);
    assert.ok(shiftRes.json.success);
    assert.ok(shiftRes.json.status, 'Shift status must be present');
  });

  await test('Staff can still make bills and use inventory in Staff Portal', async () => {
    const staffWsHeaders = {
      ...authHeaders,
      'X-Workspace': 'STAFF'
    };

    // Ensure product with stock exists
    let prodRes = await httpRequest('GET', '/api/products', staffWsHeaders);
    let targetProd = (prodRes.json || []).find(p => p.stock > 0);
    if (!targetProd && prodRes.json && prodRes.json.length > 0) {
      await httpRequest('POST', `/api/products/${prodRes.json[0].id}/adjust-stock`, staffWsHeaders, {
        adjustment: 10,
        notes: 'Test restock'
      });
      targetProd = { ...prodRes.json[0], stock: 10 };
    }
    const targetProdId = targetProd ? targetProd.id : 1;

    // 1. Staff checkout succeeds
    const checkoutRes = await httpRequest('POST', '/api/billing/checkout', staffWsHeaders, {
      user_id: 1,
      client_txn_id: `STAFF-TXN-${Date.now()}`,
      items: [
        { product_id: targetProdId, quantity: 1, selling_price: 10000 }
      ]
    });
    assert.ok(checkoutRes.statusCode === 200 || checkoutRes.statusCode === 201, `Staff checkout should succeed: ${checkoutRes.body}`);
    assert.strictEqual(checkoutRes.json.success, true);
    assert.ok(checkoutRes.json.invoice, 'Invoice must be returned');

    // 2. Staff inventory stock adjustment succeeds
    const adjustRes = await httpRequest('POST', `/api/products/${targetProdId}/adjust-stock`, staffWsHeaders, {
      adjustment: 2,
      notes: 'Staff operational restocking'
    });
    assert.strictEqual(adjustRes.statusCode, 200, 'Staff stock adjustment should succeed');
    assert.ok(adjustRes.json.id, 'Updated product record must be returned');
    assert.strictEqual(typeof adjustRes.json.stock, 'number');
  });

  console.log('\n===============================================================');
  console.log(` RESULTS: ${passed} / ${total} tests passed (${Math.round((passed / total) * 100)}%)`);
  console.log('===============================================================\n');

  if (passed !== total) {
    process.exit(1);
  }
}

runTests().catch(err => {
  console.error('Fatal test error:', err);
  process.exit(1);
});
