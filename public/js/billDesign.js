/**
 * ONAM — Bill Design Customization Manager
 * Handles guided receipt customization form, live reactive preview,
 * persistent storage (config.json + localStorage), and default fallbacks.
 */

const BillDesignManager = {
  _eventsBound: false,

  defaults: {
    // Section A — Business Information
    shop_name: 'ONAM RETAIL MART',
    shop_address: '123 Main Commercial Street, Metro City',
    contact_number: '9876500000',
    gstin_number: '29ABCDE1234F1Z5',
    show_logo: true,
    footer_text: 'Thank you for shopping with us! Visit again.',

    // Section B — Bill Layout
    bill_format: 'thermal_80', // 'thermal_58', 'thermal_80', 'a4'
    layout_style: 'standard', // 'compact', 'standard', 'detailed'
    show_store_info: true,
    show_gst_breakdown: true,
    show_hsn: true,
    show_item_description: true,
    show_line_calc: true,
    show_cashier_terminal: true,
    show_customer_info: true,

    // Section C — Payment Details
    show_payment_method: true,
    show_amount_received: true,
    show_balance_due: true,
    show_payment_status: true,
    show_invoice_datetime: true,
    show_wallet_deduction: true,

    // Section D — Appearance
    font_size: 'medium', // 'small', 'medium', 'large'
    text_alignment: 'mixed', // 'left', 'center', 'mixed'
    header_style: 'bold', // 'simple', 'bold', 'centered'
    show_decorations: true
  },

  current: null,

  sampleInvoice: {
    invoice_no: 'INV-2026-9042',
    created_at: new Date().toISOString(),
    cashier_name: 'Admin / POS-01',
    terminal_no: 'TR-01',
    customer: {
      name: 'Rahul Sharma',
      mobile: '9876543210'
    },
    customer_name: 'Rahul Sharma',
    customer_mobile: '9876543210',
    payment_method: 'Cash & UPI',
    payment_status: 'PARTIAL',
    subtotal: 1200.00,
    gst_total: 104.00,
    discount_amount: 50.00,
    wallet_deducted: 54.00,
    final_total: 1200.00,
    amount_paid: 850.00,
    balance_due: 350.00,
    net_profit: 420.00,
    dividend_pool: 147.00,
    items: [
      {
        product_name: 'Premium Basmati Rice 5kg',
        name: 'Premium Basmati Rice 5kg',
        hsn_code: '100630',
        quantity: 1,
        selling_price: 450.00,
        discount: 0,
        gst_rate: 5,
        item_gst: 22.50,
        item_total: 450.00
      },
      {
        product_name: 'Organic Sunflower Oil 1L',
        name: 'Organic Sunflower Oil 1L',
        hsn_code: '151219',
        quantity: 2,
        selling_price: 180.00,
        discount: 20.00,
        gst_rate: 5,
        item_gst: 18.00,
        item_total: 340.00
      },
      {
        product_name: 'Dark Chocolate Cookies 200g',
        name: 'Dark Chocolate Cookies 200g',
        hsn_code: '190531',
        quantity: 3,
        selling_price: 140.00,
        discount: 30.00,
        gst_rate: 18,
        item_gst: 63.50,
        item_total: 410.00
      }
    ],
    distributions: [
      { generation_level: 0, percentage: 30, amount: 44.10 },
      { generation_level: 1, percentage: 20, amount: 29.40 },
      { generation_level: 2, percentage: 10, amount: 14.70 }
    ]
  },

  async init() {
    this.bindEvents();
    try {
      await this.loadDesign();
    } catch (e) {
      console.warn('BillDesignManager init fallback:', e);
    }
  },

  bindEvents() {
    if (this._eventsBound) return;
    this._eventsBound = true;

    // Open Modal button
    const openBtn = document.getElementById('btn-open-bill-design');
    if (openBtn) {
      openBtn.addEventListener('click', (e) => {
        e.preventDefault();
        this.openModal();
      });
    }

    // Modal Close button (X)
    const closeBtn = document.getElementById('btn-close-bill-design');
    if (closeBtn) {
      closeBtn.addEventListener('click', (e) => {
        e.preventDefault();
        this.cancel();
      });
    }

    // Cancel button
    const cancelBtn = document.getElementById('btn-cancel-bill-design');
    if (cancelBtn) {
      cancelBtn.addEventListener('click', (e) => {
        e.preventDefault();
        this.cancel();
      });
    }

    // Save Design button
    const saveBtn = document.getElementById('btn-save-bill-design');
    if (saveBtn) {
      saveBtn.addEventListener('click', (e) => {
        e.preventDefault();
        this.saveDesign();
      });
    }

    // Reset to Default button
    const resetBtn = document.getElementById('btn-reset-bill-design');
    if (resetBtn) {
      resetBtn.addEventListener('click', (e) => {
        e.preventDefault();
        this.resetToDefault();
      });
    }

    // Preview Bill button
    const previewBtn = document.getElementById('btn-preview-bill-design');
    if (previewBtn) {
      previewBtn.addEventListener('click', (e) => {
        e.preventDefault();
        this.updateLivePreview();
        const container = document.getElementById('bill-design-preview-container');
        if (container) {
          container.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
        }
        if (window.POS && POS.showToast) {
          POS.showToast('Preview refreshed with current options', 'info');
        }
      });
    }

    // Format quick switcher buttons in preview panel
    ['thermal_58', 'thermal_80', 'a4'].forEach(fmt => {
      const btn = document.getElementById(`btn-preview-fmt-${fmt}`);
      if (btn) {
        btn.addEventListener('click', (e) => {
          e.preventDefault();
          const formatInput = document.getElementById('bill-design-format');
          if (formatInput) {
            formatInput.value = fmt;
            this.syncFormatButtons(fmt);
            this.updateLivePreview();
          }
        });
      }
    });

    // Form inputs real-time change listener
    const form = document.getElementById('bill-design-form');
    if (form) {
      form.addEventListener('input', () => this.updateLivePreview());
      form.addEventListener('change', () => this.updateLivePreview());
    }

    // Backdrop click: close only if not dirty or after confirmation
    const modal = document.getElementById('bill-design-modal');
    if (modal) {
      modal.addEventListener('click', (e) => {
        if (e.target === modal) {
          if (this.isDirty()) {
            const discard = window.confirm('You have unsaved changes in your bill design. Discard changes and close?');
            if (discard) this.cancel();
          } else {
            this.closeModal();
          }
        }
      });
    }

    // Escape key closes modal safely
    window.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') {
        const m = document.getElementById('bill-design-modal');
        if (m && m.classList.contains('show')) {
          if (this.isDirty()) {
            const discard = window.confirm('You have unsaved changes in your bill design. Discard changes and close?');
            if (discard) this.cancel();
          } else {
            this.closeModal();
          }
        }
      }
    });
  },

  isDirty() {
    if (!this.current) return false;
    const form = this.getFormData();
    const saved = this.current;
    const keys = Object.keys(this.defaults);
    for (const k of keys) {
      if (form[k] !== undefined && saved[k] !== undefined) {
        if (form[k] !== saved[k]) return true;
      }
    }
    return false;
  },

  async loadDesign() {
    // 1. Try loading cached from localStorage for instant render
    try {
      const cached = localStorage.getItem('onam_bill_design');
      if (cached) {
        this.current = Object.assign({}, this.defaults, JSON.parse(cached));
      }
    } catch (e) {
      console.warn('Failed to parse cached bill design:', e);
    }

    if (!this.current) {
      this.current = Object.assign({}, this.defaults);
    }

    // 2. Fetch server-persisted config
    try {
      const data = await API.request('/api/setup/bill-design');
      if (data && data.success && data.design) {
        this.current = Object.assign({}, this.defaults, data.design);
        try {
          localStorage.setItem('onam_bill_design', JSON.stringify(this.current));
        } catch (e) {}
      }
    } catch (err) {
      console.warn('Server offline; using local bill design preferences.');
    }

    return this.current;
  },

  getDesign() {
    if (!this.current) {
      try {
        const cached = typeof localStorage !== 'undefined' ? localStorage.getItem('onam_bill_design') : null;
        if (cached) {
          this.current = Object.assign({}, this.defaults, JSON.parse(cached));
        }
      } catch (e) {}
    }
    if (!this.current) {
      this.current = Object.assign({}, this.defaults);
    }
    return this.current;
  },

  openModal() {
    const modal = document.getElementById('bill-design-modal');
    if (!modal) {
      console.error('Modal #bill-design-modal not found in DOM.');
      return;
    }

    // Ensure events are bound
    this.bindEvents();

    // Populate form with current saved preferences
    this.populateForm(this.getDesign());

    // Update preview immediately
    this.updateLivePreview();

    // Show modal
    modal.classList.add('show');
    document.body.style.overflow = 'hidden';
  },

  closeModal() {
    const modal = document.getElementById('bill-design-modal');
    if (modal) {
      modal.classList.remove('show');
      document.body.style.overflow = '';
    }
  },

  cancel() {
    // Discard unsaved form changes
    this.populateForm(this.getDesign());
    this.closeModal();
  },

  populateForm(d) {
    const data = Object.assign({}, this.defaults, d || {});

    // Section A — Business Information
    this.setVal('bill-design-shop-name', data.shop_name);
    this.setVal('bill-design-shop-address', data.shop_address);
    this.setVal('bill-design-contact-number', data.contact_number);
    this.setVal('bill-design-gstin-number', data.gstin_number);
    this.setChecked('bill-design-show-logo', data.show_logo);
    this.setVal('bill-design-footer-text', data.footer_text);

    // Section B — Bill Layout
    this.setVal('bill-design-format', data.bill_format);
    this.setVal('bill-design-layout-style', data.layout_style);
    this.setChecked('bill-design-show-store-info', data.show_store_info);
    this.setChecked('bill-design-show-gst-breakdown', data.show_gst_breakdown);
    this.setChecked('bill-design-show-hsn', data.show_hsn);
    this.setChecked('bill-design-show-item-description', data.show_item_description);
    this.setChecked('bill-design-show-line-calc', data.show_line_calc);
    this.setChecked('bill-design-show-cashier-terminal', data.show_cashier_terminal);
    this.setChecked('bill-design-show-customer-info', data.show_customer_info);

    // Section C — Payment Details
    this.setChecked('bill-design-show-payment-method', data.show_payment_method);
    this.setChecked('bill-design-show-amount-received', data.show_amount_received);
    this.setChecked('bill-design-show-balance-due', data.show_balance_due);
    this.setChecked('bill-design-show-payment-status', data.show_payment_status);
    this.setChecked('bill-design-show-invoice-datetime', data.show_invoice_datetime);
    this.setChecked('bill-design-show-wallet-deduction', data.show_wallet_deduction);

    // Section D — Appearance
    this.setVal('bill-design-font-size', data.font_size);
    this.setVal('bill-design-text-alignment', data.text_alignment);
    this.setVal('bill-design-header-style', data.header_style);
    this.setChecked('bill-design-show-decorations', data.show_decorations);

    this.syncFormatButtons(data.bill_format);
  },

  syncFormatButtons(format) {
    ['thermal_58', 'thermal_80', 'a4'].forEach(fmt => {
      const btn = document.getElementById(`btn-preview-fmt-${fmt}`);
      if (btn) {
        if (fmt === format) {
          btn.className = 'px-2.5 py-1 text-xs font-bold rounded-md bg-blue-600 text-white shadow-sm';
        } else {
          btn.className = 'px-2.5 py-1 text-xs font-semibold rounded-md text-slate-600 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-700';
        }
      }
    });
  },

  getFormData() {
    return {
      // Section A
      shop_name: this.getVal('bill-design-shop-name', this.defaults.shop_name),
      shop_address: this.getVal('bill-design-shop-address', this.defaults.shop_address),
      contact_number: this.getVal('bill-design-contact-number', this.defaults.contact_number),
      gstin_number: this.getVal('bill-design-gstin-number', this.defaults.gstin_number),
      show_logo: this.getChecked('bill-design-show-logo', this.defaults.show_logo),
      footer_text: this.getVal('bill-design-footer-text', this.defaults.footer_text),

      // Section B
      bill_format: this.getVal('bill-design-format', this.defaults.bill_format),
      layout_style: this.getVal('bill-design-layout-style', this.defaults.layout_style),
      show_store_info: this.getChecked('bill-design-show-store-info', this.defaults.show_store_info),
      show_gst_breakdown: this.getChecked('bill-design-show-gst-breakdown', this.defaults.show_gst_breakdown),
      show_hsn: this.getChecked('bill-design-show-hsn', this.defaults.show_hsn),
      show_item_description: this.getChecked('bill-design-show-item-description', this.defaults.show_item_description),
      show_line_calc: this.getChecked('bill-design-show-line-calc', this.defaults.show_line_calc),
      show_cashier_terminal: this.getChecked('bill-design-show-cashier-terminal', this.defaults.show_cashier_terminal),
      show_customer_info: this.getChecked('bill-design-show-customer-info', this.defaults.show_customer_info),

      // Section C
      show_payment_method: this.getChecked('bill-design-show-payment-method', this.defaults.show_payment_method),
      show_amount_received: this.getChecked('bill-design-show-amount-received', this.defaults.show_amount_received),
      show_balance_due: this.getChecked('bill-design-show-balance-due', this.defaults.show_balance_due),
      show_payment_status: this.getChecked('bill-design-show-payment-status', this.defaults.show_payment_status),
      show_invoice_datetime: this.getChecked('bill-design-show-invoice-datetime', this.defaults.show_invoice_datetime),
      show_wallet_deduction: this.getChecked('bill-design-show-wallet-deduction', this.defaults.show_wallet_deduction),

      // Section D
      font_size: this.getVal('bill-design-font-size', this.defaults.font_size),
      text_alignment: this.getVal('bill-design-text-alignment', this.defaults.text_alignment),
      header_style: this.getVal('bill-design-header-style', this.defaults.header_style),
      show_decorations: this.getChecked('bill-design-show-decorations', this.defaults.show_decorations)
    };
  },

  updateLivePreview() {
    const container = document.getElementById('bill-design-preview-container');
    if (!container) return;

    const currentSettings = this.getFormData();
    this.syncFormatButtons(currentSettings.bill_format);

    const renderer = (typeof window !== 'undefined' && window.ReceiptManager)
      ? window.ReceiptManager
      : (typeof ReceiptManager !== 'undefined' ? ReceiptManager : (typeof require !== 'undefined' ? require('./receipt') : null));

    if (renderer && typeof renderer.generateHtml === 'function') {
      const html = renderer.generateHtml(this.sampleInvoice, currentSettings, true);
      container.innerHTML = html;
    } else {
      container.innerHTML = '<div class="p-4 text-center text-slate-500">Receipt renderer preview ready</div>';
    }
  },

  async saveDesign() {
    const saveBtn = document.getElementById('btn-save-bill-design');
    if (saveBtn) {
      saveBtn.disabled = true;
      saveBtn.innerHTML = '<i class="fa-solid fa-spinner fa-spin"></i> Saving...';
    }

    try {
      const design = this.getFormData();

      // Persist in localStorage immediately
      this.current = design;
      try {
        localStorage.setItem('onam_bill_design', JSON.stringify(design));
      } catch (e) {}

      // Also persist to backend config.json
      const data = await API.request('/api/setup/bill-design', {
        method: 'POST',
        body: JSON.stringify(design)
      });

      if (data && data.design) {
        this.current = data.design;
        try {
          localStorage.setItem('onam_bill_design', JSON.stringify(this.current));
        } catch (e) {}
      }

      if (window.POS && POS.showToast) {
        POS.showToast('Receipt & bill print design saved successfully!', 'success');
      }

      this.closeModal();
    } catch (err) {
      console.error('Error saving bill design:', err);
      if (window.POS && POS.showToast) {
        POS.showToast('Design saved locally (offline mode active)', 'warning');
      }
      this.closeModal();
    } finally {
      if (saveBtn) {
        saveBtn.disabled = false;
        saveBtn.innerHTML = '<i class="fa-solid fa-floppy-disk"></i> Save Design';
      }
    }
  },

  async resetToDefault() {
    const confirmed = window.confirm(
      'Are you sure you want to reset all receipt customization settings back to default?\n\nThis will not alter your invoices or sales records.'
    );

    if (!confirmed) return;

    try {
      const data = await API.request('/api/setup/bill-design/reset', {
        method: 'POST'
      });
      this.current = Object.assign({}, this.defaults, data?.design || {});
    } catch (e) {
      this.current = Object.assign({}, this.defaults);
    }

    try {
      localStorage.setItem('onam_bill_design', JSON.stringify(this.current));
    } catch (e) {}

    this.populateForm(this.current);
    this.updateLivePreview();

    if (window.POS && POS.showToast) {
      POS.showToast('Bill design reset to factory defaults.', 'info');
    }
  },

  // Helpers
  setVal(id, val) {
    const el = document.getElementById(id);
    if (el) el.value = val !== undefined && val !== null ? val : '';
  },

  getVal(id, fallback) {
    const el = document.getElementById(id);
    return el && el.value !== undefined ? el.value : fallback;
  },

  setChecked(id, bool) {
    const el = document.getElementById(id);
    if (el) el.checked = Boolean(bool);
  },

  getChecked(id, fallback) {
    const el = document.getElementById(id);
    return el ? el.checked : Boolean(fallback);
  }
};

// Explicitly register on window in browser environment
if (typeof window !== 'undefined') {
  window.BillDesignManager = BillDesignManager;
}

// Export for node testing if applicable
if (typeof module !== 'undefined' && module.exports) {
  module.exports = BillDesignManager;
}
