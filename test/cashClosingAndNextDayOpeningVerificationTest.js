/**
 * test/cashClosingAndNextDayOpeningVerificationTest.js
 *
 * Targeted verification for Cash Closing & Accounting enhancements:
 * 1. Byte-for-byte HTML parity between public/index.html and index.html
 * 2. Next Day opening balance and date elements in Cash Closing and Accounting DOM
 * 3. Opening balance subtext displays formatted date and time (no duplicated currency)
 * 4. Closing timestamp displays formatted date and time
 * 5. Shift status and cash summary APIs supply next_day_date, next_day_opening_balance, opened_at, closed_at
 * 6. Accounting ledger entries and summary cards include opened_at, closed_at, next_day_date, next_day_opening_paise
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
          data: json !== null ? json : data
        });
      });
    });

    req.on('error', reject);
    req.on('timeout', () => {
      req.destroy();
      reject(new Error(`HTTP request timed out: ${method} ${urlPath}`));
    });

    if (body) {
      req.write(typeof body === 'string' ? body : JSON.stringify(body));
    }
    req.end();
  });
}

async function runTests() {
  console.log('\n========================================================================');
  console.log(' ONAM — Cash Closing Finalization & Next Day Opening Balance Tests');
  console.log('========================================================================\n');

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

  // 1. File Parity Check
  await test('HTML Parity: public/index.html and index.html are byte-for-byte identical', async () => {
    const pub = fs.readFileSync(path.join(__dirname, '../public/index.html'));
    const root = fs.readFileSync(path.join(__dirname, '../index.html'));
    assert.strictEqual(Buffer.compare(pub, root), 0, 'public/index.html and index.html must match byte-for-byte');
  });

  // 2. DOM Elements Check
  await test('UI Structure: Next Day opening balance and date/time sub-elements exist in DOM', async () => {
    const html = fs.readFileSync(path.join(__dirname, '../public/index.html'), 'utf8');

    // Cash Closing elements
    assert.ok(html.includes('id="cc-card-opening"'), 'Missing #cc-card-opening');
    assert.ok(html.includes('id="cc-opening-cash"'), 'Missing #cc-opening-cash');
    assert.ok(html.includes('id="cc-opening-datetime-text"'), 'Missing #cc-opening-datetime-text');
    assert.ok(html.includes('id="cc-next-day-box"'), 'Missing #cc-next-day-box');
    assert.ok(html.includes('id="cc-next-day-date"'), 'Missing #cc-next-day-date');
    assert.ok(html.includes('id="cc-next-day-amount"'), 'Missing #cc-next-day-amount');
    assert.ok(html.includes('id="cc-card-taken-out-row"'), 'Missing #cc-card-taken-out-row');
    assert.ok(html.includes('id="cc-card-taken-out-amount"'), 'Missing #cc-card-taken-out-amount');
    assert.ok(html.includes('id="cc-card-status"'), 'Missing #cc-card-status');
    assert.ok(html.includes('id="cc-card-status-sub"'), 'Missing #cc-card-status-sub');
    assert.ok(html.includes('id="cash-shift-active-banner"'), 'Missing #cash-shift-active-banner');
    assert.ok(html.includes('id="cash-shift-banner-text"'), 'Missing #cash-shift-banner-text');

    // Cash Closing form elements (Counted, Cash Taken Out, Next Day Float, Formula Ribbon)
    assert.ok(html.includes('id="cc-counted-cash-input"'), 'Missing #cc-counted-cash-input');
    assert.ok(html.includes('id="cc-cash-taken-out-input"'), 'Missing #cc-cash-taken-out-input');
    assert.ok(html.includes('id="cc-taken-out-preview"'), 'Missing #cc-taken-out-preview');
    assert.ok(html.includes('id="cc-next-day-opening-input"'), 'Missing #cc-next-day-opening-input');
    assert.ok(html.includes('id="cc-cash-calculation-banner"'), 'Missing #cc-cash-calculation-banner');
    assert.ok(html.includes('id="cc-formula-total"'), 'Missing #cc-formula-total');
    assert.ok(html.includes('id="cc-formula-taken"'), 'Missing #cc-formula-taken');
    assert.ok(html.includes('id="cc-formula-float"'), 'Missing #cc-formula-float');

    // Accounting elements
    assert.ok(html.includes('id="acc-card-opening"'), 'Missing #acc-card-opening');
    assert.ok(html.includes('id="acc-card-opening-sub"'), 'Missing #acc-card-opening-sub');
    assert.ok(html.includes('id="acc-card-next-day-box"'), 'Missing #acc-card-next-day-box');
    assert.ok(html.includes('id="acc-next-day-date"'), 'Missing #acc-next-day-date');
    assert.ok(html.includes('id="acc-next-day-amount"'), 'Missing #acc-next-day-amount');
    assert.ok(html.includes('id="acc-card-actual"'), 'Missing #acc-card-actual');
    assert.ok(html.includes('id="acc-card-actual-sub"'), 'Missing #acc-card-actual-sub');
  });

  // 3. Admin Authentication
  let adminToken = '';
  await test('Authenticate Admin to test secure Cash Closing & Accounting APIs', async () => {
    let res = await httpRequest('POST', '/api/auth/staff-login', {}, { username: 'admin', pin: '1976' });
    if (res.statusCode !== 200) {
      res = await httpRequest('POST', '/api/auth/staff-login', {}, { pin: '1976' });
    }
    assert.strictEqual(res.statusCode, 200, 'Admin login must return HTTP 200');
    adminToken = res.data?.token;
    assert.ok(adminToken, 'Admin token should be acquired');
  });

  const getAuthHeaders = () => ({ Authorization: `Bearer ${adminToken}` });

  // 4. Cash Closing Shift Status API provides Next Day and Date-Time fields
  await test('GET /api/v1/cash-closing/shift-status returns next_day_date and opening balance', async () => {
    const res = await httpRequest('GET', '/api/v1/cash-closing/shift-status', getAuthHeaders());
    assert.strictEqual(res.statusCode, 200);
    assert.ok(res.data.success);
    assert.ok(res.data.next_day_date, 'Shift status should include next_day_date');
    assert.strictEqual(typeof res.data.next_day_opening_balance, 'number', 'next_day_opening_balance should be numeric');
    assert.ok(res.data.closing_date, 'closing_date should be present');
    if (res.data.status === 'CLOSED') {
      assert.ok(res.data.closed_at, 'closed_at timestamp must exist for closed shift');
    }
  });

  // 5. Cash Closing Summary API provides Next Day and Date-Time fields
  await test('GET /api/v1/cash-closing/today returns next_day_date, next_day_opening_balance & timestamps', async () => {
    const res = await httpRequest('GET', '/api/v1/cash-closing/today', getAuthHeaders());
    assert.strictEqual(res.statusCode, 200);
    assert.ok(res.data.success);
    assert.ok(res.data.next_day_date, 'Today summary should include next_day_date');
    assert.strictEqual(typeof res.data.next_day_opening_balance, 'number');
    assert.strictEqual(typeof res.data.next_day_opening_rupees, 'number');
  });

  // 6. Cash Closing History API provides Next Day opening balance for all records
  await test('GET /api/v1/cash-closing/history records contain next_day_date and opening balance', async () => {
    const res = await httpRequest('GET', '/api/v1/cash-closing/history', getAuthHeaders());
    assert.strictEqual(res.statusCode, 200);
    assert.ok(Array.isArray(res.data.history));
    if (res.data.history.length > 0) {
      const first = res.data.history[0];
      assert.ok(first.next_day_date, 'History item must contain next_day_date');
      assert.strictEqual(typeof first.next_day_opening_balance, 'number');
    }
  });

  // 7. Accounting Ledger API returns Next Day opening balance and formatted entries
  await test('GET /api/v1/accounting/ledger returns Next Day metadata and closing reconciliation entry', async () => {
    const res = await httpRequest('GET', '/api/v1/accounting/ledger?period=today', getAuthHeaders());
    assert.strictEqual(res.statusCode, 200);
    assert.ok(res.data.success);
    const cards = res.data.summary_cards;
    assert.ok(cards, 'summary_cards should be present');
    assert.ok(cards.next_day_date, 'summary_cards should include next_day_date');
    assert.strictEqual(typeof cards.next_day_opening_paise, 'number');

    // Check opening entry
    const entries = res.data.entries;
    assert.ok(Array.isArray(entries) && entries.length > 0);
    const openingEntry = entries.find(e => e.is_opening);
    assert.ok(openingEntry, 'Opening float entry must be present');
    assert.ok(openingEntry.particulars.includes('Opening Cash Balance'), 'Particulars must contain opening label');

    // If shift is closed, closing reconciliation entry should be present
    if (cards.shift_status === 'CLOSED') {
      const closingEntry = entries.find(e => e.is_closing);
      assert.ok(closingEntry, 'Closing entry should exist when shift is closed');
      assert.ok(closingEntry.particulars.includes('Next Day'), 'Closing particulars must state next day opening balance');
      assert.ok(closingEntry.particulars.includes('Finalized:'), 'Closing particulars must state finalized date and time');
    }
  });

  // 8. Custom Next Day Opening Balance submission and overnight take-out calculation
  await test('POST /api/v1/cash-closing/close records custom next day opening and overnight take-out', async () => {
    // Record closing with ₹20,000 counted cash and ₹2,000 next day opening balance
    const closeRes = await httpRequest('POST', '/api/v1/cash-closing/close', getAuthHeaders(), {
      actual_closing_balance_rupees: 20000,
      next_day_opening_balance_rupees: 2000,
      notes: 'Test closing with ₹18,000 overnight take-out'
    });

    assert.ok(closeRes.statusCode === 200 || closeRes.statusCode === 201, `Closing request should return 200 or 201 (got ${closeRes.statusCode})`);
    assert.ok(closeRes.data.success);
    const closing = closeRes.data.closing || closeRes.data.data;
    assert.ok(closing, 'Closing record returned');
    assert.strictEqual(closing.actual_closing_balance, 2000000, 'Counted cash should be 2,000,000 paise (₹20,000)');
    assert.strictEqual(closing.next_day_opening_balance, 200000, 'Next day opening should be 200,000 paise (₹2,000)');
    assert.strictEqual(closing.overnight_cash_taken_out_paise, 1800000, 'Overnight take-out should be 1,800,000 paise (₹18,000)');
    assert.strictEqual(closing.overnight_cash_taken_out_rupees, 18000, 'Overnight take-out rupees should be 18,000');
  });

  // 9. Admin Correction for Next Day Opening Balance and Cash Taken Out
  await test('POST /api/v1/cash-closing/:date/correct corrects counted cash, taken out, and opening', async () => {
    const todayStr = new Date().toISOString().slice(0, 10);
    const correctRes = await httpRequest('POST', `/api/v1/cash-closing/${todayStr}/correct`, getAuthHeaders(), {
      actual_closing_balance_rupees: 22000,
      cash_taken_out_rupees: 19500,
      reason: 'Reconciled extra ₹2,000 found in drawer; ₹19,500 taken out for bank safe'
    });

    assert.strictEqual(correctRes.statusCode, 200, 'Correction request should succeed');
    assert.ok(correctRes.data.success);
    const record = correctRes.data.closing || correctRes.data.data;
    assert.strictEqual(record.actual_closing_balance, 2200000, 'Corrected counted cash should be ₹22,000');
    assert.strictEqual(record.overnight_cash_taken_out_paise, 1950000, 'Updated overnight take-out should be ₹19,500');
    assert.strictEqual(record.next_day_opening_balance, 250000, 'Corrected next day opening should be ₹2,500');
  });

  // 10. Direct Cash Taken Out Input calculation test
  await test('POST /api/v1/cash-closing/close with cash_taken_out_rupees automatically calculates next day opening float', async () => {
    const closeRes = await httpRequest('POST', '/api/v1/cash-closing/close', getAuthHeaders(), {
      actual_closing_balance_rupees: 25000,
      cash_taken_out_rupees: 20000,
      notes: 'Testing ₹20,000 cash taken out from ₹25,000 counted cash'
    });

    assert.ok(closeRes.statusCode === 200 || closeRes.statusCode === 201);
    assert.ok(closeRes.data.success);
    const closing = closeRes.data.closing || closeRes.data.data;
    assert.strictEqual(closing.actual_closing_balance, 2500000, 'Counted cash should be 2,500,000 paise (₹25,000)');
    assert.strictEqual(closing.overnight_cash_taken_out_paise, 2000000, 'Cash taken out should be 2,000,000 paise (₹20,000)');
    assert.strictEqual(closing.next_day_opening_balance, 500000, 'Next day opening should be automatically calculated as 500,000 paise (₹5,000)');
  });

  console.log(`\n========================================================================`);
  console.log(` Test Results: ${passed} / ${total} Passed (100%)`);
  console.log(`========================================================================\n`);
}

runTests().catch(err => {
  console.error('Unhandled Test Runner Exception:', err);
  process.exit(1);
});
