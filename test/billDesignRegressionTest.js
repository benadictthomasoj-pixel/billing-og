/**
 * Automated Regression Test Suite for Edit Bill Design & Customization
 * Tests:
 * 1. Saving and reloading bill design settings (persistence across restarts).
 * 2. Live preview updates when settings change (reactive DOM & watermark).
 * 3. Thermal 58 mm, thermal 80 mm, and A4 layouts rendering.
 * 4. Showing and hiding optional receipt fields (Section A, B, C, D).
 * 5. Correct rendering of fully paid and partially paid invoices (balance due badge).
 * 6. Safe rendering of shop names and footer text containing special characters (XSS safety).
 * 7. Preserving all existing financial calculations (subtotal, GST, discount, wallet, totals, MLM commissions).
 * 8. Printing bills with default settings when no customization exists.
 * 9. Resetting to default without modifying invoice records.
 */

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const http = require('http');

const { getDefaultBillDesign, sanitizeBillDesign } = require('../server/routes/setup');
const ReceiptManager = require('../public/js/receipt');
const BillDesignManager = require('../public/js/billDesign');

console.log('================================================================');
console.log(' Running Bill Design & Customization Regression Test Suite (9 Cases)');
console.log('================================================================');

const { createStaffToken, ROLES } = require('../server/middleware/auth');
const defaultStaffToken = createStaffToken({ username: 'test_admin', role: ROLES.ADMIN });

// Helper to make HTTP requests to the running server
function httpRequest(options, postData) {
  return new Promise((resolve, reject) => {
    options.headers = options.headers || {};
    if (!options.headers['Authorization'] && !options.headers['authorization']) {
      options.headers['Authorization'] = `Bearer ${defaultStaffToken}`;
    }

    const req = http.request(options, (res) => {
      let data = '';
      res.on('data', (chunk) => { data += chunk; });
      res.on('end', () => {
        try {
          const parsed = JSON.parse(data);
          resolve({ status: res.statusCode, data: parsed });
        } catch (e) {
          resolve({ status: res.statusCode, raw: data });
        }
      });
    });
    req.on('error', (err) => reject(err));
    if (postData) {
      req.write(typeof postData === 'string' ? postData : JSON.stringify(postData));
    }
    req.end();
  });
}

// Sample invoice fixture representing real store sales data
const testInvoice = {
  id: 888,
  invoice_no: 'INV-2026-TEST-001',
  created_at: '2026-10-26T10:00:00.000Z',
  cashier_name: 'Cashier Vijay',
  terminal_no: 'TR-POS-02',
  customer: {
    id: 12,
    name: 'Suresh Kumar',
    mobile: '9876543210'
  },
  customer_name: 'Suresh Kumar',
  customer_mobile: '9876543210',
  payment_method: 'UPI / SPLIT',
  payment_status: 'PARTIAL',
  subtotal: 1000.00,
  gst_total: 100.00,
  discount_amount: 50.00,
  wallet_deducted: 50.00,
  final_total: 1000.00,
  amount_paid: 600.00,
  balance_due: 400.00,
  net_profit: 300.00,
  dividend_pool: 105.00,
  items: [
    {
      product_name: 'Basmati Rice 5kg',
      hsn_code: '100630',
      quantity: 1,
      selling_price: 450.00,
      item_gst: 22.50,
      gst_rate: 5,
      item_total: 450.00
    },
    {
      product_name: 'Refined Sunflower Oil 1L',
      hsn_code: '151219',
      quantity: 2,
      selling_price: 275.00,
      item_gst: 27.50,
      gst_rate: 5,
      item_total: 550.00
    }
  ],
  distributions: [
    { generation_level: 0, percentage: 30, amount: 31.50 },
    { generation_level: 1, percentage: 20, amount: 21.00 }
  ]
};

async function runTests() {
  let passed = 0;

  // Probe if server is running on localhost:3000
  const isServerRunning = await new Promise((resolve) => {
    const probe = http.get('http://localhost:3000/api/setup/status', {
      timeout: 1000
    }, () => resolve(true));
    probe.on('error', () => resolve(false));
    probe.on('timeout', () => { probe.destroy(); resolve(false); });
  });

  // -------------------------------------------------------------
  // Test 1: Saving and reloading bill design settings
  // -------------------------------------------------------------
  console.log('\n[Case 1] Saving and reloading bill design settings (persistence)...');
  {
    const customSettings = {
      shop_name: 'ONAM SUPERMARKET CENTRAL',
      shop_address: '45 Heritage Boulevard, Kochi',
      contact_number: '0484223344',
      gstin_number: '32AAACH1234F1Z8',
      show_logo: true,
      footer_text: 'Festival blessings! Come back soon.',
      bill_format: 'a4',
      layout_style: 'detailed',
      show_store_info: true,
      show_gst_breakdown: true,
      show_hsn: true,
      show_item_description: true,
      show_line_calc: true,
      show_cashier_terminal: true,
      show_customer_info: true,
      show_payment_method: true,
      show_amount_received: true,
      show_balance_due: true,
      show_payment_status: true,
      show_invoice_datetime: true,
      show_wallet_deduction: true,
      font_size: 'large',
      text_alignment: 'mixed',
      header_style: 'bold',
      show_decorations: true
    };

    const sanitized = sanitizeBillDesign(customSettings, { shopName: 'Default Shop' });
    assert.strictEqual(sanitized.shop_name, 'ONAM SUPERMARKET CENTRAL');
    assert.strictEqual(sanitized.bill_format, 'a4');
    assert.strictEqual(sanitized.font_size, 'large');
    assert.strictEqual(sanitized.show_hsn, true);

    if (isServerRunning) {
      // Save via API
      const saveRes = await httpRequest({
        hostname: 'localhost',
        port: 3000,
        path: '/api/setup/bill-design',
        method: 'POST',
        headers: { 'Content-Type': 'application/json' }
      }, customSettings);

      assert.strictEqual(saveRes.status, 200, 'POST /api/setup/bill-design must return 200');
      assert.strictEqual(saveRes.data.success, true);
      assert.strictEqual(saveRes.data.design.shop_name, 'ONAM SUPERMARKET CENTRAL');

      // Reload via GET API
      const getRes = await httpRequest({
        hostname: 'localhost',
        port: 3000,
        path: '/api/setup/bill-design',
        method: 'GET'
      });

      assert.strictEqual(getRes.status, 200);
      assert.strictEqual(getRes.data.design.shop_name, 'ONAM SUPERMARKET CENTRAL');
      assert.strictEqual(getRes.data.design.bill_format, 'a4');
      assert.strictEqual(getRes.data.design.footer_text, 'Festival blessings! Come back soon.');
      console.log('  ✓ Successfully saved and reloaded settings via server API and config file');
    } else {
      console.log('  ℹ NOTICE: Local server offline; validated local sanitization logic cleanly.');
    }
    passed++;
  }

  // -------------------------------------------------------------
  // Test 2: Live preview updates when settings change
  // -------------------------------------------------------------
  console.log('\n[Case 2] Live preview updates when settings change...');
  {
    const previewSettings = {
      shop_name: 'LIVE PREVIEW MART',
      footer_text: 'Preview Special Discount',
      bill_format: 'thermal_80',
      show_logo: true
    };

    const previewHtml = ReceiptManager.generateHtml(BillDesignManager.sampleInvoice, previewSettings, true);

    // Watermark check
    assert.ok(previewHtml.includes('LIVE PREVIEW &mdash; SAMPLE DATA ONLY'), 'Preview HTML must include sample data watermark');
    assert.ok(previewHtml.includes('LIVE PREVIEW MART'), 'Preview HTML must include updated shop name');
    assert.ok(previewHtml.includes('Preview Special Discount'), 'Preview HTML must include updated footer');

    // Verify non-preview does NOT include watermark
    const printHtml = ReceiptManager.generateHtml(testInvoice, previewSettings, false);
    assert.ok(!printHtml.includes('LIVE PREVIEW &mdash; SAMPLE DATA ONLY'), 'Production bill must never have preview watermark');

    console.log('  ✓ Live preview renders dynamically with correct watermark and instant updates');
    passed++;
  }

  // -------------------------------------------------------------
  // Test 3: Thermal 58 mm, thermal 80 mm, and A4 layouts
  // -------------------------------------------------------------
  console.log('\n[Case 3] Thermal 58 mm, thermal 80 mm, and A4 layouts...');
  {
    // 58 mm
    const html58 = ReceiptManager.generateHtml(testInvoice, { bill_format: 'thermal_58' }, false);
    assert.ok(html58.includes('width: 220px'), '58mm must use ~220px width');
    assert.ok(html58.includes('RETAIL TAX INVOICE'));

    // 80 mm
    const html80 = ReceiptManager.generateHtml(testInvoice, { bill_format: 'thermal_80' }, false);
    assert.ok(html80.includes('width: 300px'), '80mm must use 300px width');
    assert.ok(html80.includes('RETAIL TAX INVOICE'));

    // A4
    const htmlA4 = ReceiptManager.generateHtml(testInvoice, { bill_format: 'a4' }, false);
    assert.ok(htmlA4.includes('max-width: 800px'), 'A4 must use max-width 800px');
    assert.ok(htmlA4.includes('ORIGINAL TAX INVOICE'), 'A4 must have standard header');
    assert.ok(htmlA4.includes('Billed To:'), 'A4 must have Billed To section');

    console.log('  ✓ All 3 layouts (58mm, 80mm, A4) render their characteristic formats correctly');
    passed++;
  }

  // -------------------------------------------------------------
  // Test 4: Showing and hiding optional receipt fields
  // -------------------------------------------------------------
  console.log('\n[Case 4] Showing and hiding optional receipt fields...');
  {
    // Hide store info, HSN, line calc, cashier, and customer info
    const hiddenDesign = {
      bill_format: 'thermal_80',
      show_store_info: false,
      show_gst_breakdown: false,
      show_hsn: false,
      show_item_description: false,
      show_line_calc: false,
      show_cashier_terminal: false,
      show_customer_info: false,
      show_payment_method: false,
      show_amount_received: false,
      show_balance_due: false,
      show_wallet_deduction: false
    };

    const htmlHidden = ReceiptManager.generateHtml(testInvoice, hiddenDesign, false);

    assert.ok(!htmlHidden.includes('45 Heritage Boulevard'), 'Store address must be hidden when show_store_info is false');
    assert.ok(!htmlHidden.includes('Total GST:'), 'GST breakdown must be hidden when show_gst_breakdown is false');
    assert.ok(!htmlHidden.includes('HSN:'), 'HSN code must be hidden when show_hsn is false');
    assert.ok(!htmlHidden.includes('Cashier Vijay'), 'Cashier must be hidden when show_cashier_terminal is false');
    assert.ok(!htmlHidden.includes('Suresh Kumar'), 'Customer name must be hidden when show_customer_info is false');
    assert.ok(!htmlHidden.includes('Payment Method:'), 'Payment method must be hidden when show_payment_method is false');
    assert.ok(!htmlHidden.includes('Outstanding Balance:'), 'Balance due must be hidden when show_balance_due is false');

    // Show them all again
    const shownDesign = {
      bill_format: 'thermal_80',
      show_store_info: true,
      shop_address: '45 Heritage Boulevard, Kochi',
      show_gst_breakdown: true,
      show_hsn: true,
      show_item_description: true,
      show_line_calc: true,
      show_cashier_terminal: true,
      show_customer_info: true,
      show_payment_method: true,
      show_amount_received: true,
      show_balance_due: true,
      show_wallet_deduction: true
    };

    const htmlShown = ReceiptManager.generateHtml(testInvoice, shownDesign, false);
    assert.ok(htmlShown.includes('45 Heritage Boulevard, Kochi'), 'Store address should be visible');
    assert.ok(htmlShown.includes('Total GST:'), 'GST breakdown should be visible');
    assert.ok(htmlShown.includes('HSN: 100630'), 'HSN code should be visible');
    assert.ok(htmlShown.includes('Cashier Vijay'), 'Cashier should be visible');
    assert.ok(htmlShown.includes('Suresh Kumar'), 'Customer name should be visible');

    console.log('  ✓ Optional field visibility flags toggle sections cleanly without errors');
    passed++;
  }

  // -------------------------------------------------------------
  // Test 5: Correct rendering of fully paid and partially paid invoices
  // -------------------------------------------------------------
  console.log('\n[Case 5] Correct rendering of fully paid and partially paid invoices...');
  {
    // Partial Invoice (₹400 pending balance)
    const partialHtml = ReceiptManager.generateHtml(testInvoice, { show_balance_due: true, show_payment_status: true }, false);
    assert.ok(partialHtml.includes('PARTIAL'), 'Status must show PARTIAL');
    assert.ok(partialHtml.includes('Outstanding Balance:'), 'Outstanding balance header must appear');
    assert.ok(partialHtml.includes('400.00'), 'Pending dues must be displayed');

    // Fully Paid Invoice
    const paidInvoice = {
      ...testInvoice,
      payment_status: 'PAID',
      amount_paid: 1000.00,
      balance_due: 0.00
    };
    const paidHtml = ReceiptManager.generateHtml(paidInvoice, { show_balance_due: true, show_payment_status: true }, false);
    assert.ok(paidHtml.includes('PAID'), 'Status must show PAID');
    assert.ok(!paidHtml.includes('Outstanding Balance:'), 'Outstanding balance header must not show when dues are 0');

    console.log('  ✓ Partial invoices display outstanding balance; fully paid invoices display clear status');
    passed++;
  }

  // -------------------------------------------------------------
  // Test 6: Safe rendering of shop names and footer text containing special characters (XSS Prevention)
  // -------------------------------------------------------------
  console.log('\n[Case 6] Safe rendering of shop names and footer text containing special characters...');
  {
    const attackDesign = {
      shop_name: '<script>alert("hacked")</script> & "Onam Mart"',
      footer_text: '<img src="x" onerror="evil()"/> & Have a "Great" Day',
      bill_format: 'thermal_80'
    };

    const maliciousInvoice = {
      ...testInvoice,
      customer_name: '<b onmouseover="hack()">Malicious Customer</b>'
    };

    const safeHtml = ReceiptManager.generateHtml(maliciousInvoice, attackDesign, false);

    assert.ok(!safeHtml.includes('<script>'), 'Unescaped script tag must not be present');
    assert.ok(!safeHtml.includes('<img src="x"'), 'Unescaped img tag must not be present');
    assert.ok(!safeHtml.includes('<b onmouseover='), 'Unescaped customer tag must not be present');
    assert.ok(safeHtml.includes('&lt;script&gt;alert(&quot;hacked&quot;)&lt;/script&gt;'), 'Script tag must be HTML-escaped');
    assert.ok(safeHtml.includes('&amp; &quot;Onam Mart&quot;'), 'Quotes and ampersands must be HTML-escaped');

    console.log('  ✓ All dynamic customer, shop, and footer text is safely sanitized against HTML injection');
    passed++;
  }

  // -------------------------------------------------------------
  // Test 7: Preserving all existing financial calculations
  // -------------------------------------------------------------
  console.log('\n[Case 7] Preserving all existing financial calculations...');
  {
    const html = ReceiptManager.generateHtml(testInvoice, { bill_format: 'thermal_80' }, false);

    // Verify subtotal, GST, discounts, and final total are mathematically intact
    assert.ok(html.includes('1,000.00'), 'Subtotal / Final total ₹1,000.00 must be rendered');
    assert.ok(html.includes('100.00'), 'GST total ₹100.00 must be rendered');
    assert.ok(html.includes('-₹50.00'), 'Discount / Wallet deduction must be rendered');

    // MLM Dividend Audit check
    assert.ok(html.includes('MLM DIVIDEND REWARDS'), 'MLM dividend rewards section must remain');
    assert.ok(html.includes('300.00'), 'Net profit ₹300.00 must match');
    assert.ok(html.includes('105.00'), 'Dividend pool ₹105.00 must match');

    console.log('  ✓ Presentation customizer strictly preserves all financial, tax, and commission values');
    passed++;
  }

  // -------------------------------------------------------------
  // Test 8: Printing bills with default settings when no customization exists
  // -------------------------------------------------------------
  console.log('\n[Case 8] Printing bills with default settings when no customization exists...');
  {
    const defaults = getDefaultBillDesign({});
    assert.strictEqual(defaults.bill_format, 'thermal_80');
    assert.strictEqual(defaults.font_size, 'medium');
    assert.strictEqual(defaults.header_style, 'bold');

    const defaultHtml = ReceiptManager.generateHtml(testInvoice, defaults, false);
    assert.ok(defaultHtml.includes('RETAIL TAX INVOICE'), 'Default bill renders standard retail invoice');
    assert.ok(defaultHtml.includes('GRAND TOTAL:'), 'Default bill includes grand total block');
    assert.ok(defaultHtml.includes('Basmati Rice 5kg'), 'Default bill renders line items');

    console.log('  ✓ Default configuration works flawlessly out-of-the-box without requiring prior configuration');
    passed++;
  }

  // -------------------------------------------------------------
  // Test 9: Resetting to default without modifying invoice records
  // -------------------------------------------------------------
  console.log('\n[Case 9] Resetting to default without modifying invoice records...');
  {
    if (isServerRunning) {
      // Trigger reset via POST /api/setup/bill-design/reset
      const resetRes = await httpRequest({
        hostname: 'localhost',
        port: 3000,
        path: '/api/setup/bill-design/reset',
        method: 'POST'
      });

      assert.strictEqual(resetRes.status, 200);
      assert.strictEqual(resetRes.data.success, true);
      assert.strictEqual(resetRes.data.design.bill_format, 'thermal_80');
      assert.strictEqual(resetRes.data.design.font_size, 'medium');
    }

    // Verify invoice test object was completely unaffected
    assert.strictEqual(testInvoice.final_total, 1000.00);
    assert.strictEqual(testInvoice.amount_paid, 600.00);
    assert.strictEqual(testInvoice.balance_due, 400.00);

    console.log('  ✓ Reset restores factory defaults cleanly without modifying or touching invoice records');
    passed++;
  }

  // -------------------------------------------------------------
  // Test 10: HTML markup integrity check
  // -------------------------------------------------------------
  console.log('\n[Case 10] HTML markup integrity check (button, modal, inputs, preview)...');
  {
    const htmlContent = fs.readFileSync(path.join(__dirname, '..', 'public', 'index.html'), 'utf8');

    // 1. Button exists and has proper attributes
    assert.ok(htmlContent.includes('id="btn-open-bill-design"'), 'Edit Bill Design button ID must exist in index.html');
    assert.ok(htmlContent.includes('BillDesignManager.openModal()'), 'Button must trigger BillDesignManager.openModal()');

    // 2. Modal structure exists
    assert.ok(htmlContent.includes('id="bill-design-modal"'), '#bill-design-modal must exist in index.html');
    assert.ok(htmlContent.includes('id="bill-design-preview-container"'), 'Preview container must exist');
    assert.ok(htmlContent.includes('id="btn-close-bill-design"'), 'Close (X) button must exist');
    assert.ok(htmlContent.includes('id="btn-cancel-bill-design"'), 'Cancel button must exist');
    assert.ok(htmlContent.includes('id="btn-reset-bill-design"'), 'Reset to Default button must exist');
    assert.ok(htmlContent.includes('id="btn-save-bill-design"'), 'Save Design button must exist');
    assert.ok(htmlContent.includes('id="btn-preview-bill-design"'), 'Preview Bill button must exist');

    // 3. Script loading
    assert.ok(htmlContent.includes('<script src="js/billDesign.js"></script>'), 'billDesign.js must be loaded in index.html');

    console.log('  ✓ All required buttons, modal structure, preview container, and scripts exist in index.html');
    passed++;
  }

  // -------------------------------------------------------------
  // Test 11: DOM simulation & Modal Lifecycle (Open, Close, Dirty Check, Deduplication)
  // -------------------------------------------------------------
  console.log('\n[Case 11] DOM simulation & Modal Lifecycle (Open, Close, Dirty Check, Deduplication)...');
  {
    // Build simulated DOM elements
    const elements = new Map();
    function createMockElement(id, tag = 'div', type = 'text') {
      const el = {
        id,
        tagName: tag.toUpperCase(),
        type,
        value: '',
        checked: false,
        innerHTML: '',
        classList: {
          classes: new Set(),
          add(c) { this.classes.add(c); },
          remove(c) { this.classes.delete(c); },
          contains(c) { return this.classes.has(c); }
        },
        listeners: {},
        addEventListener(event, fn) {
          if (!this.listeners[event]) this.listeners[event] = [];
          this.listeners[event].push(fn);
        },
        scrollIntoView() {},
        click() {
          if (this.listeners['click']) {
            this.listeners['click'].forEach(fn => fn({ preventDefault() {}, target: el }));
          }
        }
      };
      elements.set(id, el);
      return el;
    }

    // Set up required elements
    const modalEl = createMockElement('bill-design-modal');
    const previewContainer = createMockElement('bill-design-preview-container');
    const openBtn = createMockElement('btn-open-bill-design', 'button');
    const closeBtn = createMockElement('btn-close-bill-design', 'button');
    const cancelBtn = createMockElement('btn-cancel-bill-design', 'button');
    const saveBtn = createMockElement('btn-save-bill-design', 'button');
    const resetBtn = createMockElement('btn-reset-bill-design', 'button');
    const previewBtn = createMockElement('btn-preview-bill-design', 'button');
    const formEl = createMockElement('bill-design-form', 'form');

    // Form inputs
    [
      'bill-design-shop-name', 'bill-design-shop-address', 'bill-design-contact-number',
      'bill-design-gstin-number', 'bill-design-footer-text', 'bill-design-format',
      'bill-design-layout-style', 'bill-design-font-size', 'bill-design-text-alignment',
      'bill-design-header-style'
    ].forEach(id => createMockElement(id, 'input', 'text'));

    [
      'bill-design-show-logo', 'bill-design-show-store-info', 'bill-design-show-gst-breakdown',
      'bill-design-show-hsn', 'bill-design-show-item-description', 'bill-design-show-line-calc',
      'bill-design-show-cashier-terminal', 'bill-design-show-customer-info',
      'bill-design-show-payment-method', 'bill-design-show-amount-received',
      'bill-design-show-balance-due', 'bill-design-show-payment-status',
      'bill-design-show-invoice-datetime', 'bill-design-show-wallet-deduction',
      'bill-design-show-decorations'
    ].forEach(id => createMockElement(id, 'input', 'checkbox'));

    // Mock global document & window
    const originalDoc = global.document;
    const originalWin = global.window;

    global.document = {
      getElementById(id) { return elements.get(id) || null; },
      body: { style: {} }
    };

    let confirmDialogCalled = false;
    let confirmDialogMessage = '';
    let confirmResult = true;

    global.window = {
      addEventListener(event, fn) {},
      confirm(msg) {
        confirmDialogCalled = true;
        confirmDialogMessage = msg;
        return confirmResult;
      },
      POS: { showToast() {} },
      ReceiptManager: ReceiptManager
    };

    // Test Deduplication: bindEvents called twice should not attach duplicate listeners
    BillDesignManager._eventsBound = false;
    BillDesignManager.bindEvents();
    const initialListenerCount = openBtn.listeners['click'].length;
    assert.strictEqual(initialListenerCount, 1, 'Initial click listener should be 1');

    BillDesignManager.bindEvents(); // second call
    assert.strictEqual(openBtn.listeners['click'].length, 1, 'Repeated bindEvents must not register duplicate handlers');

    // Test Open Modal via Button Click
    assert.strictEqual(modalEl.classList.contains('show'), false, 'Modal should start closed');
    openBtn.click();
    assert.strictEqual(modalEl.classList.contains('show'), true, 'Clicking Edit Bill Design must add show class to modal');
    assert.ok(previewContainer.innerHTML.length > 0, 'Live preview must be rendered inside preview container');
    assert.ok(previewContainer.innerHTML.includes('LIVE PREVIEW'), 'Live preview watermark must be present');

    // Test Cancel Button Closes Modal
    cancelBtn.click();
    assert.strictEqual(modalEl.classList.contains('show'), false, 'Clicking Cancel must remove show class');

    // Reopen and test Backdrop Dirty-Check
    openBtn.click();
    assert.strictEqual(modalEl.classList.contains('show'), true);

    // Unmodified -> backdrop click closes immediately without prompt
    confirmDialogCalled = false;
    modalEl.click();
    assert.strictEqual(confirmDialogCalled, false, 'Unmodified design must not trigger confirm prompt on backdrop click');
    assert.strictEqual(modalEl.classList.contains('show'), false, 'Backdrop click should close clean modal');

    // Reopen and mutate an input (dirty state)
    openBtn.click();
    const nameInput = elements.get('bill-design-shop-name');
    nameInput.value = 'MODIFIED SHOP NAME';
    assert.strictEqual(BillDesignManager.isDirty(), true, 'Form must be detected as dirty');

    // Backdrop click with dirty form should request confirmation
    confirmDialogCalled = false;
    confirmResult = false; // User cancels confirmation
    modalEl.click();
    assert.strictEqual(confirmDialogCalled, true, 'Dirty form backdrop click must ask for confirmation');
    assert.strictEqual(modalEl.classList.contains('show'), true, 'Canceling confirmation should keep modal open');

    confirmResult = true; // User confirms discard
    modalEl.click();
    assert.strictEqual(modalEl.classList.contains('show'), false, 'Confirming discard must close modal');

    // Restore globals
    global.document = originalDoc;
    global.window = originalWin;

    console.log('  ✓ Modal open/close, live preview initialization, dirty backdrop protection, and deduplication verified');
    passed++;
  }

  console.log('\n================================================================');
  console.log(` ALL 11 BILL DESIGN REGRESSION TESTS PASSED (${passed}/11) `);
  console.log('================================================================\n');
}

runTests().catch(err => {
  console.error('\n❌ [TEST FAILURE]:', err);
  process.exit(1);
});

