/**
 * API Client & Currency Conversion Helpers (Paise <-> Rupee)
 */

const API = {
  // Helpers for paise <-> INR
  toRupees(paise) {
    return (Number(paise || 0) / 100).toFixed(2);
  },

  formatINR(paise) {
    const val = (Number(paise || 0) / 100).toFixed(2);
    return `₹${Number(val).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  },

  toPaise(rupees) {
    const num = parseFloat(rupees);
    return isNaN(num) ? 0 : Math.round(num * 100);
  },

  // Base fetch wrapper
  async request(endpoint, options = {}) {
    const timeoutMs = options.timeout || 8000;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);

    try {
      const res = await fetch(endpoint, {
        headers: {
          'Content-Type': 'application/json',
          ...(options.headers || {})
        },
        signal: options.signal || controller.signal,
        ...options
      });
      clearTimeout(timer);
      const data = await res.json();
      if (!res.ok || data.success === false) {
        throw new Error(data.error || data.message || `Request failed with status ${res.status}`);
      }
      return data;
    } catch (err) {
      clearTimeout(timer);
      if (err.name === 'AbortError') {
        throw new Error('NETWORK_TIMEOUT');
      }
      console.error(`API Error [${endpoint}]:`, err);
      throw err;
    }
  },

  // Products
  getProducts(query = '') {
    const q = query ? `?q=${encodeURIComponent(query)}` : '';
    return this.request(`/api/products${q}`);
  },

  searchProducts(query) {
    return this.request(`/api/v1/products/search?q=${encodeURIComponent(query)}`);
  },

  getProductBySku(sku) {
    return this.request(`/api/products/sku/${encodeURIComponent(sku)}`);
  },

  createProduct(product) {
    return this.request('/api/products', {
      method: 'POST',
      body: JSON.stringify(product)
    });
  },

  updateProduct(id, product) {
    return this.request(`/api/products/${id}`, {
      method: 'PUT',
      body: JSON.stringify(product)
    });
  },

  adjustStock(id, delta) {
    return this.request(`/api/products/${id}/adjust-stock`, {
      method: 'POST',
      body: JSON.stringify({ adjustment: delta })
    });
  },

  deleteProduct(id) {
    return this.request(`/api/v1/products/${id}`, { method: 'DELETE' });
  },

  // Customers
  getCustomers(query = '') {
    const q = query ? `?q=${encodeURIComponent(query)}` : '';
    return this.request(`/api/customers${q}`);
  },

  searchCustomers(query) {
    return this.request(`/api/v1/customers/search?q=${encodeURIComponent(query)}`);
  },

  getCustomerByMobile(mobile) {
    return this.request(`/api/customers/mobile/${encodeURIComponent(mobile)}`);
  },

  createCustomer(customer) {
    return this.request('/api/customers', {
      method: 'POST',
      body: JSON.stringify(customer)
    });
  },

  getCustomerLineage(id) {
    return this.request(`/api/customers/${id}/lineage`);
  },

  getCustomerCommissions(id) {
    return this.request(`/api/customers/${id}/commissions`);
  },

  getUnpaidInvoices(customerId) {
    return this.request(`/api/customers/${customerId}/unpaid-invoices`);
  },

  payCustomerDues(customerId, amountReceived, paymentNote = '') {
    return this.request(`/api/customers/${customerId}/pay-dues`, {
      method: 'POST',
      body: JSON.stringify({
        amount_received: amountReceived,
        payment_note: paymentNote
      })
    });
  },

  // Billing
  checkout(payload) {
    return this.request('/api/billing/checkout', {
      method: 'POST',
      body: JSON.stringify(payload)
    });
  },

  getInvoices() {
    return this.request('/api/billing/invoices');
  },

  getInvoiceById(id) {
    return this.request(`/api/billing/invoices/${id}`);
  },

  // Reports
  getDashboardStats() {
    return this.request('/api/reports/dashboard');
  },

  getSalesReport(from = '', to = '') {
    let q = '';
    if (from || to) {
      q = `?from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}`;
    }
    return this.request(`/api/reports/sales${q}`);
  },

  getCommissionReport() {
    return this.request('/api/reports/commissions');
  },

  getGstReport() {
    return this.request('/api/reports/gst');
  },

  // Export & Backups
  triggerExport() {
    return this.request('/api/v1/export');
  },

  getBackups() {
    return this.request('/api/v1/backups/list');
  },

  // Payouts & Withdrawals
  getPayouts(status = '') {
    const q = status ? `?status=${encodeURIComponent(status)}` : '';
    return this.request(`/api/v1/payouts${q}`);
  },

  completePayout(id, transaction_ref = '') {
    return this.request(`/api/v1/payouts/${id}/complete`, {
      method: 'POST',
      body: JSON.stringify({ transaction_ref })
    });
  },

  rejectPayout(id, reason = '') {
    return this.request(`/api/v1/payouts/${id}/reject`, {
      method: 'POST',
      body: JSON.stringify({ reason })
    });
  }
};
