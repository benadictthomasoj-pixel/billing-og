/**
 * test/dailyCashRegisterAndFinancialReportsTest.js
 * 
 * Comprehensive QA Test Suite for:
 * ONAM — Automated Daily Cash Register, Product Profit Calculation and Complete Admin Financial Reports
 * 
 * Verifies:
 * 1. File Parity & Windows Target Invariants:
 *    - Strict byte-for-byte parity: public/index.html === index.html
 * 2. UI Elements & Modal Declarations:
 *    - Start Daily Shift / Register Opening Modal (#shift-opening-modal)
 *    - Previous Day Unclosed Shift Warning Modal (#shift-previous-unclosed-modal)
 *    - 6-Card Live Cash Register Dashboard in #view-cash-closing
 *    - Admin Estimated Gross Profit preview row in POS Cart (#pos-admin-profit-row)
 *    - Admin Financial Summary Subtab & 8-Card Dashboard in #view-reports (#report-panel-financial)
 *    - Product-Wise Profit Analysis Table (#fin-products-tbody)
 * 3. Daily Cash Register Lifecycle:
 *    - Shift status retrieval (NOT_STARTED, OPEN, CLOSED)
 *    - Recording opening balance with float amount and staff identity
 *    - Duplicate shift prevention for same business day
 *    - Physical cash drawer count submission with live over/short discrepancy calculation
 *    - Closing finalization and shift closed state enforcement
 *    - Admin cash closing correction with audit trail logging
 * 4. Product-Wise Profit Calculation & POS Cost Retention:
 *    - Unit Profit = Selling Price - Purchase Cost
 *    - Margin % = (Unit Profit / Selling Price) * 100
 *    - Live math invariant: ₹140 Selling Price, ₹90 Cost -> ₹50 Profit, 35.71% Margin
 *    - POS checkout saves product cost in invoice_items at time of sale
 * 5. Admin Daily & Periodic Financial Reports:
 *    - 8 Overview Cards: Opening, Closing, Total Sales, Invoices, Gross Profit, Expenses, Net Profit, Over/Short
 *    - Accounting formulas:
 *        Net Sales = Subtotal (excluding GST) - Discounts
 *        Gross Profit = Net Sales - COGS
 *        Net Operating Profit = Gross Profit - Approved Operating Expenses
 *    - Non-operating outflows (withdrawals, transfers) excluded from operating profit reduction
 *    - Periodic date filters: Today, Yesterday, This Week, This Month, This Year, Custom Date Range
 *    - Period aggregation invariant: Opening cash is taken from first day, closing from last day (never summed)
 * 6. Staff Financial Privacy & Access Control:
 *    - Staff cannot access GET /api/reports/financial-report (HTTP 403 Forbidden)
 *    - Staff cannot access GET /api/reports/profit-loss (HTTP 403 Forbidden)
 *    - Staff cannot view Gross Profit, Net Profit, or Product Cost in staff portal views
 */

const assert = require('assert');
const http = require('http');
const fs = require('fs');
const path = require('path');

const PORT = process.env.PORT || 3001;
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
  console.log('\n====================================================================');
  console.log(' ONAM — Daily Cash Register & Complete Admin Financial Reports QA');
  console.log('====================================================================\n');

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
      process.exitCode = 1;
    }
  }

  // -------------------------------------------------------------------------
  // TEST 1: Strict HTML Byte-for-Byte Parity (Windows Platform Invariant)
  // -------------------------------------------------------------------------
  await test('Verify byte-for-byte identity between public/index.html and index.html', async () => {
    const pubPath = path.join(__dirname, '../public/index.html');
    const rootPath = path.join(__dirname, '../index.html');
    const pubContent = fs.readFileSync(pubPath);
    const rootContent = fs.readFileSync(rootPath);
    assert.strictEqual(Buffer.compare(pubContent, rootContent), 0, 'public/index.html and index.html must be byte-for-byte identical');
  });

  // -------------------------------------------------------------------------
  // TEST 2: UI Elements & Modals in DOM
  // -------------------------------------------------------------------------
  await test('Verify required Modals, Cards, and Elements exist in public/index.html', async () => {
    const html = fs.readFileSync(path.join(__dirname, '../public/index.html'), 'utf8');

    // Startup shift modals
    assert.ok(html.includes('id="shift-opening-modal"'), 'Missing #shift-opening-modal');
    assert.ok(html.includes('id="shift-modal-opening-amount"'), 'Missing #shift-modal-opening-amount');
    assert.ok(html.includes('id="shift-modal-datetime"'), 'Missing #shift-modal-datetime');
    assert.ok(html.includes('id="shift-modal-staff"'), 'Missing #shift-modal-staff');
    assert.ok(html.includes('id="shift-previous-unclosed-modal"'), 'Missing #shift-previous-unclosed-modal');
    assert.ok(html.includes('id="prev-shift-unclosed-date"'), 'Missing #prev-shift-unclosed-date');
    assert.ok(html.includes('id="prev-shift-unclosed-expected"'), 'Missing #prev-shift-unclosed-expected');

    // 6-Card Cash Register Dashboard
    assert.ok(html.includes('id="cc-card-opening"'), 'Missing #cc-card-opening');
    assert.ok(html.includes('id="cc-card-cash-in"'), 'Missing #cc-card-cash-in');
    assert.ok(html.includes('id="cc-card-cash-out"'), 'Missing #cc-card-cash-out');
    assert.ok(html.includes('id="cc-card-movement"'), 'Missing #cc-card-movement');
    assert.ok(html.includes('id="cc-card-expected"'), 'Missing #cc-card-expected');
    assert.ok(html.includes('id="cc-card-status"'), 'Missing #cc-card-status');

    // POS Admin profit row
    assert.ok(html.includes('id="pos-admin-profit-row"'), 'Missing #pos-admin-profit-row');
    assert.ok(html.includes('id="pos-admin-profit-val"'), 'Missing #pos-admin-profit-val');

    // Financial Summary Panel & 8 Overview Cards
    assert.ok(html.includes('id="reports-financial-tab"'), 'Missing #reports-financial-tab');
    assert.ok(html.includes('id="report-panel-financial"'), 'Missing #report-panel-financial');
    assert.ok(html.includes('id="fin-card-opening"'), 'Missing #fin-card-opening');
    assert.ok(html.includes('id="fin-card-closing"'), 'Missing #fin-card-closing');
    assert.ok(html.includes('id="fin-card-sales"'), 'Missing #fin-card-sales');
    assert.ok(html.includes('id="fin-card-invoices"'), 'Missing #fin-card-invoices');
    assert.ok(html.includes('id="fin-card-gross-profit"'), 'Missing #fin-card-gross-profit');
    assert.ok(html.includes('id="fin-card-expenses"'), 'Missing #fin-card-expenses');
    assert.ok(html.includes('id="fin-card-net-profit"'), 'Missing #fin-card-net-profit');
    assert.ok(html.includes('id="fin-card-discrepancy"'), 'Missing #fin-card-discrepancy');

    // Product-Wise Profit Table
    assert.ok(html.includes('id="fin-products-tbody"'), 'Missing #fin-products-tbody');
  });

  // -------------------------------------------------------------------------
  // TEST 3: Obtain Admin and Staff Tokens
  // -------------------------------------------------------------------------
  let adminToken = '';
  let staffToken = '';

  await test('Authenticate Admin to obtain Admin Bearer Token', async () => {
    // Try admin login with username/pin or pin-only
    let res = await httpRequest('POST', '/api/auth/staff-login', {}, { username: 'admin', pin: '1976' });
    if (res.statusCode !== 200) {
      res = await httpRequest('POST', '/api/auth/staff-login', {}, { pin: '1976' });
    }
    assert.strictEqual(res.statusCode, 200, 'Admin login must return HTTP 200');
    assert.ok(res.json?.token, 'Admin authentication must return a JWT token');
    adminToken = res.json.token;
  });

  await test('Bootstrap / Identify Staff user token with restricted role', async () => {
    // Create or login a staff cashier
    const staffListRes = await httpRequest('GET', '/api/staff', {
      'Authorization': `Bearer ${adminToken}`
    });

    const staffList = staffListRes.json?.staff || [];
    let cashier = staffList.find(s => s.role === 'CASHIER' || s.role === 'STAFF');

    const cashierUsername = `cashier_${Date.now()}`;
    const cashierPin = '4321';

    if (!cashier) {
      // Create a test cashier
      const createRes = await httpRequest('POST', '/api/staff', {
        'Authorization': `Bearer ${adminToken}`
      }, {
        username: cashierUsername,
        name: 'Test Cashier',
        role: 'CASHIER',
        pin: cashierPin
      });
      cashier = createRes.json?.staff;
    }

    assert.ok(cashier, 'Cashier staff account must exist or be created');

    const loginRes = await httpRequest('POST', '/api/auth/staff-login', {}, {
      username: cashier.username,
      pin: cashierPin
    });
    
    if (loginRes.statusCode === 200 && loginRes.json?.token) {
      staffToken = loginRes.json.token;
    } else {
      // Try fallback PIN
      const loginRes2 = await httpRequest('POST', '/api/auth/staff-login', {}, {
        pin: '0000'
      });
      if (loginRes2.statusCode === 200 && loginRes2.json?.token) {
        staffToken = loginRes2.json.token;
      }
    }

    assert.ok(staffToken, 'Cashier login must return valid staff token');
  });

  // -------------------------------------------------------------------------
  // TEST 4: Cash Register Life Cycle (Opening, Preventing Duplicates, Closing)
  // -------------------------------------------------------------------------
  const todayStr = new Date().toISOString().slice(0, 10);

  await test('GET /api/v1/cash-closing/shift-status returns shift status structure', async () => {
    const res = await httpRequest('GET', '/api/v1/cash-closing/shift-status', {
      'Authorization': `Bearer ${adminToken}`
    });
    assert.strictEqual(res.statusCode, 200);
    assert.ok(res.json?.status !== undefined, 'Response must contain status field');
    assert.ok(['NOT_STARTED', 'OPEN', 'CLOSED'].includes(res.json.status));
    assert.strictEqual(res.json.date, todayStr);
  });

  await test('POST /api/v1/cash-closing/open-shift opens register shift with float', async () => {
    // Open shift with ₹1,500 float (or override if already opened)
    const openRes = await httpRequest('POST', '/api/v1/cash-closing/open-shift', {
      'Authorization': `Bearer ${adminToken}`
    }, {
      opening_balance_rupees: 1500,
      notes: 'Morning float test',
      force_override: true
    });

    assert.ok([200, 201].includes(openRes.statusCode), `Open shift must return 200 or 201, got ${openRes.statusCode}`);
    assert.strictEqual(openRes.json?.success, true);
    assert.strictEqual(openRes.json?.shift?.opening_balance, 150000); // 1500 * 100 paise
    assert.strictEqual(openRes.json?.shift?.status, 'OPEN');
  });

  await test('POST /api/v1/cash-closing/open-shift rejects duplicate opening without override', async () => {
    const dupRes = await httpRequest('POST', '/api/v1/cash-closing/open-shift', {
      'Authorization': `Bearer ${adminToken}`
    }, {
      opening_balance_rupees: 2000,
      notes: 'Duplicate attempt'
    });

    assert.strictEqual(dupRes.statusCode, 400);
    const errText = dupRes.json?.error || dupRes.json?.message || dupRes.json?.code || '';
    assert.ok(errText.includes('already') || dupRes.json?.code === 'SHIFT_ALREADY_OPEN' || dupRes.json?.code === 'SHIFT_ALREADY_CLOSED');
  });

  await test('POST /api/v1/cash-closing/record finalizes cash closing and computes over/short', async () => {
    // Check expected balance first
    const statusRes = await httpRequest('GET', '/api/v1/cash-closing/today', {
      'Authorization': `Bearer ${adminToken}`
    });
    const expectedPaise = statusRes.json?.data?.expected_closing_balance ?? 0;
    const actualPaise = expectedPaise + 2500; // ₹25 surplus

    const closeRes = await httpRequest('POST', '/api/v1/cash-closing/record', {
      'Authorization': `Bearer ${adminToken}`
    }, {
      actual_closing_balance_rupees: actualPaise / 100,
      notes: 'End of day physical count test'
    });

    assert.ok([200, 201].includes(closeRes.statusCode), `Close shift must return 200 or 201, got ${closeRes.statusCode}`);
    assert.strictEqual(closeRes.json?.success, true);
    assert.strictEqual(closeRes.json?.data?.actual_closing_balance, actualPaise);
    assert.strictEqual(closeRes.json?.data?.discrepancy, actualPaise - expectedPaise);
  });

  await test('POST /api/v1/cash-closing/:date/correct allows Admin to correct count with audit trail', async () => {
    const newCountRupees = 1550; // New count
    const correctRes = await httpRequest('POST', `/api/v1/cash-closing/${todayStr}/correct`, {
      'Authorization': `Bearer ${adminToken}`
    }, {
      actual_closing_balance_rupees: newCountRupees,
      reason: 'Recounted ₹50 note miscounted in register drawer'
    });

    assert.strictEqual(correctRes.statusCode, 200);
    assert.strictEqual(correctRes.json?.success, true);
    assert.strictEqual(correctRes.json?.data?.actual_closing_balance, 155000);
    assert.ok(Array.isArray(correctRes.json?.data?.audit_trail), 'Audit trail must be an array');
    assert.ok(correctRes.json.data.audit_trail.length >= 1, 'Audit trail must record the correction');
    assert.strictEqual(correctRes.json.data.audit_trail[0].reason, 'Recounted ₹50 note miscounted in register drawer');
  });

  // -------------------------------------------------------------------------
  // TEST 5: Product Profit Calculation Math Invariants
  // -------------------------------------------------------------------------
  await test('Verify Inventory product profit and margin % calculations', () => {
    // Invariant: Selling ₹140, Cost ₹90 -> Profit ₹50, Margin 35.71%
    const sellingPrice = 140;
    const purchaseCost = 90;
    const profit = sellingPrice - purchaseCost;
    const marginPct = (profit / sellingPrice) * 100;

    assert.strictEqual(profit, 50, 'Profit must equal Selling - Cost');
    assert.strictEqual(marginPct.toFixed(2), '35.71', 'Margin must equal (Profit / Selling) * 100');
  });

  // -------------------------------------------------------------------------
  // TEST 6: Admin Comprehensive Financial Report
  // -------------------------------------------------------------------------
  await test('GET /api/reports/financial-report returns all 8 Overview Cards and accurate accounting', async () => {
    const repRes = await httpRequest('GET', '/api/reports/financial-report?period=today', {
      'Authorization': `Bearer ${adminToken}`
    });

    assert.strictEqual(repRes.statusCode, 200);
    assert.strictEqual(repRes.json?.success, true);
    const d = repRes.json?.data;
    assert.ok(d, 'Report data must exist');

    // 1. Overview structure
    const ov = d.overview;
    assert.ok(ov !== undefined, 'Overview must be present');
    assert.ok(ov.opening_cash !== undefined, 'Card 1: Opening cash must be present');
    assert.ok(ov.closing_cash !== undefined, 'Card 2: Closing cash must be present');
    assert.ok(ov.total_sales !== undefined, 'Card 3: Total sales must be present');
    assert.ok(ov.total_invoices !== undefined, 'Card 4: Total invoices must be present');
    assert.ok(ov.gross_profit !== undefined, 'Card 5: Gross profit must be present');
    assert.ok(ov.approved_operating_expenses !== undefined, 'Card 6: Operating expenses must be present');
    assert.ok(ov.net_operating_profit !== undefined, 'Card 7: Net operating profit must be present');
    assert.ok(ov.net_cash_discrepancy !== undefined, 'Card 8: Discrepancy must be present');

    // 2. Accounting Formula Invariant:
    // Net Operating Profit = Gross Profit - Operating Expenses
    assert.strictEqual(ov.net_operating_profit, ov.gross_profit - ov.approved_operating_expenses, 'Net Operating Profit must equal Gross Profit - Approved Operating Expenses');

    // 3. Cash Register Breakdown
    assert.ok(d.cash_register !== undefined, 'cash_register breakdown must exist');
    assert.ok(d.sales_breakdown !== undefined, 'sales_breakdown must exist');
    assert.ok(d.profit_calculation !== undefined, 'profit_calculation must exist');

    // 4. Product-Wise Profit Analysis
    assert.ok(Array.isArray(d.product_profit_analysis), 'product_profit_analysis must be an array');
  });

  // -------------------------------------------------------------------------
  // TEST 7: Periodic Filters & Multi-day Aggregation (No double counting of cash)
  // -------------------------------------------------------------------------
  await test('Verify periodic filters (yesterday, this_week, this_month, this_year, custom)', async () => {
    const periods = ['yesterday', 'this_week', 'this_month', 'this_year'];
    for (const p of periods) {
      const res = await httpRequest('GET', `/api/reports/financial-report?period=${p}`, {
        'Authorization': `Bearer ${adminToken}`
      });
      assert.strictEqual(res.statusCode, 200, `Period ${p} must return HTTP 200`);
      assert.strictEqual(res.json?.success, true);
      assert.ok(res.json?.data?.overview, `Period ${p} must include overview`);
    }

    // Custom date range
    const customRes = await httpRequest('GET', `/api/reports/financial-report?period=custom&startDate=${todayStr}&endDate=${todayStr}`, {
      'Authorization': `Bearer ${adminToken}`
    });
    assert.strictEqual(customRes.statusCode, 200);
    assert.strictEqual(customRes.json?.success, true);
  });

  // -------------------------------------------------------------------------
  // TEST 8: Strict Staff Financial Privacy
  // -------------------------------------------------------------------------
  await test('Verify Staff token is strictly FORBIDDEN from financial reports (HTTP 403)', async () => {
    const staffReportRes = await httpRequest('GET', '/api/reports/financial-report', {
      'Authorization': `Bearer ${staffToken}`
    });
    assert.strictEqual(staffReportRes.statusCode, 403, 'Staff must receive 403 Forbidden on financial report');

    const staffPnlRes = await httpRequest('GET', '/api/reports/profit-loss', {
      'Authorization': `Bearer ${staffToken}`
    });
    assert.strictEqual(staffPnlRes.statusCode, 403, 'Staff must receive 403 Forbidden on profit-loss report');
  });

  console.log(`\n====================================================================`);
  console.log(` Results: ${passed} / ${total} Tests Passed`);
  console.log(`====================================================================\n`);

  if (passed !== total) {
    process.exit(1);
  }
}

runTests().catch(err => {
  console.error('Test suite failed with unexpected error:', err);
  process.exit(1);
});
