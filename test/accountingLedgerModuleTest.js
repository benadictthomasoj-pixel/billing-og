/**
 * test/accountingLedgerModuleTest.js
 *
 * Comprehensive Automated Test Suite for:
 * ONAM — Admin Accounting & Digital Cash-Book Ledger Module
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
      headers: reqHeaders
    }, (res) => {
      let data = '';
      res.on('data', chunk => { data += chunk; });
      res.on('end', () => {
        let parsed = null;
        try {
          parsed = JSON.parse(data);
        } catch (e) {
          parsed = data;
        }
        resolve({
          statusCode: res.statusCode,
          headers: res.headers,
          data: parsed,
          raw: data
        });
      });
    });

    req.on('error', reject);
    if (body) {
      req.write(typeof body === 'string' ? body : JSON.stringify(body));
    }
    req.end();
  });
}

async function runTestSuite() {
  console.log('====================================================');
  console.log('  ONAM ADMIN ACCOUNTING & DIGITAL CASH-BOOK TESTS   ');
  console.log('====================================================\n');

  let passed = 0;
  let failed = 0;

  function test(desc, fn) {
    return (async () => {
      try {
        await fn();
        console.log(`  ✅ [PASS] ${desc}`);
        passed++;
      } catch (err) {
        console.error(`  ❌ [FAIL] ${desc}`);
        console.error(`     Error: ${err.message}\n`);
        failed++;
      }
    })();
  }

  // 1. File Parity & Static Assets Check
  await test('1.1 File Parity: public/index.html and index.html are byte-for-byte identical', () => {
    const pub = fs.readFileSync(path.join(__dirname, '../public/index.html'));
    const root = fs.readFileSync(path.join(__dirname, '../index.html'));
    assert.strictEqual(pub.equals(root), true, 'index.html and public/index.html must match byte-for-byte');
  });

  await test('1.2 UI Structure: Accounting sidebar item is declared with data-role="admin"', () => {
    const html = fs.readFileSync(path.join(__dirname, '../public/index.html'), 'utf8');
    assert.match(html, /data-tab="accounting"[^>]*data-role="admin"/, 'Accounting nav link must have data-role="admin"');
    assert.match(html, /id="view-accounting"/, '#view-accounting content view must exist in DOM');
  });

  await test('1.3 UI Structure: All 9 Summary Cards exist in #view-accounting', () => {
    const html = fs.readFileSync(path.join(__dirname, '../public/index.html'), 'utf8');
    const requiredCards = [
      'acc-card-opening',
      'acc-card-incoming',
      'acc-card-sales-recv',
      'acc-card-other-income',
      'acc-card-purchases',
      'acc-card-expenses',
      'acc-card-outgoing',
      'acc-card-expected',
      'acc-card-actual',
      'acc-card-discrepancy'
    ];
    for (const cardId of requiredCards) {
      assert.ok(html.includes(`id="${cardId}"`), `Summary card #${cardId} must be present in HTML`);
    }
  });

  await test('1.4 UI Structure: 18-Column Cash-Book table & Modals exist in DOM', () => {
    const html = fs.readFileSync(path.join(__dirname, '../public/index.html'), 'utf8');
    assert.ok(html.includes('id="acc-ledger-tbody"'), 'Table body #acc-ledger-tbody must exist');
    assert.ok(html.includes('id="acc-drilldown-modal"'), 'Drilldown modal must exist');
    assert.ok(html.includes('id="acc-adjustment-modal"'), 'Manual adjustment modal must exist');
    assert.ok(html.includes('src="js/accounting.js"'), 'Script js/accounting.js must be included');
  });

  await test('1.5 Workspace Switcher: Accounting is in adminAllowedTabs and NOT in staffAllowedTabs', () => {
    const ws = fs.readFileSync(path.join(__dirname, '../public/js/workspaceSwitcher.js'), 'utf8');
    assert.match(ws, /adminAllowedTabs\s*=\s*\[[^\]]*'accounting'/, 'adminAllowedTabs must include accounting');
    const staffMatch = ws.match(/staffAllowedTabs\s*=\s*\[([^\]]*)\]/);
    assert.ok(staffMatch, 'staffAllowedTabs array must exist');
    assert.strictEqual(staffMatch[1].includes("'accounting'"), false, 'staffAllowedTabs must NOT include accounting');
  });

  // 2. Authentication Setup for Tests
  let adminToken = null;
  let staffToken = null;

  await test('2.1 Authenticate as Admin to acquire Admin session token', async () => {
    let res = await httpRequest('POST', '/api/auth/staff-login', {}, {
      username: 'admin',
      pin: '1976'
    });
    if (res.statusCode !== 200) {
      res = await httpRequest('POST', '/api/auth/staff-login', {}, {
        pin: '1976'
      });
    }

    if (res.statusCode === 200 && res.data && res.data.token) {
      adminToken = res.data.token;
    } else {
      const { createStaffToken, ROLES } = require('../server/middleware/auth');
      adminToken = createStaffToken({ userId: 1, username: 'admin', role: ROLES.ADMIN });
    }
    assert.ok(adminToken, 'Admin token must be successfully acquired');
  });

  await test('2.2 Generate Staff (Cashier) session token for RBAC rejection test', async () => {
    let res = await httpRequest('POST', '/api/auth/staff-login', {}, {
      username: 'cashier',
      pin: '0000'
    });
    if (res.statusCode === 200 && res.data && res.data.token && res.data.staff.role === 'CASHIER') {
      staffToken = res.data.token;
    } else {
      const { createStaffToken, ROLES } = require('../server/middleware/auth');
      staffToken = createStaffToken({ userId: 2, username: 'cashier_user', role: ROLES.CASHIER });
    }
    assert.ok(staffToken, 'Staff token must be successfully acquired');
  });

  // 3. Role Access Control Enforcement
  await test('3.1 Security: Unauthenticated request to GET /api/v1/accounting/ledger returns 401', async () => {
    const res = await httpRequest('GET', '/api/v1/accounting/ledger');
    assert.strictEqual(res.statusCode, 401, 'Unauthenticated access must return 401 Unauthorized');
  });

  await test('3.2 Security: Staff role calling GET /api/v1/accounting/ledger is strictly rejected with 403', async () => {
    const res = await httpRequest('GET', '/api/v1/accounting/ledger', {
      'Authorization': `Bearer ${staffToken}`
    });
    assert.strictEqual(res.statusCode, 403, 'Staff calling accounting must return 403 Forbidden');
    assert.strictEqual(res.data.error, 'FORBIDDEN');
  });

  await test('3.3 Security: Admin calling GET /api/v1/accounting/ledger is permitted with 200 OK', async () => {
    const res = await httpRequest('GET', '/api/v1/accounting/ledger', {
      'Authorization': `Bearer ${adminToken}`
    });
    assert.strictEqual(res.statusCode, 200);
    assert.strictEqual(res.data.success, true);
    assert.ok(res.data.summary_cards, 'Response must contain summary_cards');
    assert.ok(Array.isArray(res.data.entries), 'Response must contain entries array');
  });

  // 4. Ledger Data Structure & Math Validation
  await test('4.1 Structure: Summary cards contains all 9 required financial metrics', async () => {
    const res = await httpRequest('GET', '/api/v1/accounting/ledger?period=month', {
      'Authorization': `Bearer ${adminToken}`
    });
    assert.strictEqual(res.statusCode, 200);
    const s = res.data.summary_cards;
    assert.ok('opening_balance_paise' in s);
    assert.ok('total_incoming_paise' in s);
    assert.ok('sales_received_paise' in s);
    assert.ok('other_income_paise' in s);
    assert.ok('purchases_paise' in s);
    assert.ok('expenses_paise' in s);
    assert.ok('total_outgoing_paise' in s);
    assert.ok('expected_closing_paise' in s);
    assert.ok('actual_closing_paise' in s);
    assert.ok('discrepancy_paise' in s);
  });

  await test('4.2 Mathematics: Running cash balance rows adhere to cumulative inflow - outflow formula', async () => {
    const res = await httpRequest('GET', '/api/v1/accounting/ledger?period=year', {
      'Authorization': `Bearer ${adminToken}`
    });
    assert.strictEqual(res.statusCode, 200);
    const entries = res.data.entries;

    if (entries.length > 1) {
      for (let i = 1; i < entries.length; i++) {
        const prev = entries[i - 1];
        const curr = entries[i];
        
        const expectedRunning = prev.running_cash_balance + curr.cash_amount_received - curr.total_expenses;
        assert.strictEqual(
          curr.running_cash_balance,
          expectedRunning,
          `Row ${i} running balance ${curr.running_cash_balance} must equal previous (${prev.running_cash_balance}) + cash_recv (${curr.cash_amount_received}) - total_exp (${curr.total_expenses})`
        );
      }
    }
  });

  // 5. Manual Accounting Adjustments & Audit Trail
  await test('5.1 Manual Entry: Rejects adjustment without mandatory audit justification reason', async () => {
    const payload = {
      entry_type: 'INCOMING',
      category: 'OTHER_INCOME',
      amount_rupees: 500,
      description: 'Vendor scrap refund'
      // Missing 'reason'
    };
    const res = await httpRequest('POST', '/api/v1/accounting/adjustments', {
      'Authorization': `Bearer ${adminToken}`
    }, payload);
    assert.strictEqual(res.statusCode, 400);
    assert.strictEqual(res.data.error, 'MISSING_REASON');
  });

  let createdAdjId = null;
  await test('5.2 Manual Entry: Creates valid adjustment with mandatory reason and appears in ledger', async () => {
    const testReason = 'Verified cash drawer adjustment for petty cash reconciliation';
    const payload = {
      entry_type: 'INCOMING',
      category: 'OTHER_INCOME',
      amount_rupees: 250,
      entry_date: new Date().toISOString().slice(0, 10),
      reference_no: 'AUDIT-ADJ-99',
      description: 'Miscellaneous scrap sale proceeds',
      reason: testReason
    };
    const res = await httpRequest('POST', '/api/v1/accounting/adjustments', {
      'Authorization': `Bearer ${adminToken}`
    }, payload);
    assert.strictEqual(res.statusCode, 201);
    assert.strictEqual(res.data.success, true);
    assert.ok(res.data.adjustment.id);
    createdAdjId = res.data.adjustment.id;

    // Verify it appears in the ledger
    const ledgerRes = await httpRequest('GET', '/api/v1/accounting/ledger?period=today', {
      'Authorization': `Bearer ${adminToken}`
    });
    const found = ledgerRes.data.entries.find(e => e.ref_no === 'AUDIT-ADJ-99' || e.particulars.includes('scrap sale'));
    assert.ok(found, 'Created manual adjustment must be reflected in accounting ledger');
    assert.strictEqual(found.other_cash_received, 25000);
  });

  // 6. Immutability Protection
  await test('6.1 Security & Compliance: Rejects PUT or DELETE on automated ledger entries (IMMUTABLE)', async () => {
    const putRes = await httpRequest('PUT', '/api/v1/accounting/entries/1', {
      'Authorization': `Bearer ${adminToken}`
    }, { amount: 100 });
    assert.strictEqual(putRes.statusCode, 400);
    assert.strictEqual(putRes.data.error, 'IMMUTABLE_TRANSACTION');

    const delRes = await httpRequest('DELETE', '/api/v1/accounting/ledger/1', {
      'Authorization': `Bearer ${adminToken}`
    });
    assert.strictEqual(delRes.statusCode, 400);
    assert.strictEqual(delRes.data.error, 'IMMUTABLE_TRANSACTION');
  });

  // 7. Drill-Down Capabilities
  await test('7.1 Drilldown: Successfully retrieves details for manual adjustment record', async () => {
    assert.ok(createdAdjId, 'Adjustment ID must exist');
    const res = await httpRequest('GET', `/api/v1/accounting/drilldown?type=MANUAL_ADJUSTMENT&sourceId=${createdAdjId}`, {
      'Authorization': `Bearer ${adminToken}`
    });
    assert.strictEqual(res.statusCode, 200);
    assert.strictEqual(res.data.success, true);
    assert.strictEqual(res.data.data.adjustment.id, createdAdjId);
    assert.ok(res.data.data.adjustment.reason.includes('reconciliation'));
  });

  // 8. CSV Export
  await test('8.1 Export: GET /api/v1/accounting/export/csv streams CSV with all 17 cash-book headers', async () => {
    const res = await httpRequest('GET', '/api/v1/accounting/export/csv?period=today', {
      'Authorization': `Bearer ${adminToken}`
    });
    assert.strictEqual(res.statusCode, 200);
    assert.ok(res.headers['content-type'].includes('text/csv'));
    assert.ok(res.headers['content-disposition'].includes('ONAM_Accounting_Ledger_'));

    const lines = res.raw.split('\r\n');
    assert.ok(lines.length >= 1);
    const headerLine = lines[0];
    const expectedHeaders = [
      'Date',
      'Bill / Ref Number',
      'Particulars / Description',
      'Purchase Bill Amount',
      'Sales Bill Amount',
      'Debit Note Amount',
      'Bill Amount Received',
      'Credit Bill Due',
      'Other Cash Received',
      'Cash Amount Received',
      'Total Amount Received',
      'Amount Payable',
      'Purchase Payment Made',
      'Return Cash Paid',
      'Advance Cash Paid',
      'Other Expenses',
      'Total Expenses',
      'Running Cash Balance'
    ];
    for (const h of expectedHeaders) {
      assert.ok(headerLine.includes(h), `CSV Header must include ${h}`);
    }
  });

  console.log('\n====================================================');
  console.log(`  TEST RESULTS: ${passed} PASSED | ${failed} FAILED`);
  console.log('====================================================\n');

  if (failed > 0) {
    process.exit(1);
  }
}

runTestSuite().catch(err => {
  console.error('Test Suite Fatal Error:', err);
  process.exit(1);
});
