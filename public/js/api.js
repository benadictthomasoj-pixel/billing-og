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

  // Staff session token management
  getStaffToken() {
    try {
      if (typeof localStorage !== 'undefined') {
        return localStorage.getItem('staff_token') || sessionStorage.getItem('staff_token') || null;
      }
    } catch (e) {}
    return null;
  },

  setStaffToken(token) {
    try {
      if (typeof localStorage !== 'undefined') {
        localStorage.setItem('staff_token', token);
      }
    } catch (e) {}
  },

  clearStaffToken() {
    try {
      if (typeof localStorage !== 'undefined') localStorage.removeItem('staff_token');
      if (typeof sessionStorage !== 'undefined') sessionStorage.removeItem('staff_token');
      if (typeof localStorage !== 'undefined') localStorage.removeItem('staff_user');
    } catch (e) {}
  },

  getCurrentStaff() {
    try {
      if (typeof localStorage !== 'undefined') {
        const u = localStorage.getItem('staff_user');
        return u ? JSON.parse(u) : null;
      }
    } catch (e) {}
    return null;
  },

  async loginStaff(username, pin, role) {
    const res = await this.request('/api/auth/staff-login', {
      method: 'POST',
      body: JSON.stringify({ username, pin, role })
    });
    if (res && res.token) {
      this.setStaffToken(res.token);
      if (res.staff) {
        try {
          localStorage.setItem('staff_user', JSON.stringify(res.staff));
        } catch (e) {}
      }
    }
    return res;
  },

  async verifyStaffSession() {
    const token = this.getStaffToken();
    if (!token) return null;
    try {
      const res = await this.request('/api/auth/session', { timeout: 3000 });
      if (res && res.success && res.staff) {
        try {
          localStorage.setItem('staff_user', JSON.stringify(res.staff));
        } catch (e) {}
        return res.staff;
      }
    } catch (e) {
      this.clearStaffToken();
    }
    return null;
  },

  async initStaffSession() {
    // 1. Check existing stored token
    let staff = await this.verifyStaffSession();
    if (staff) return staff;

    // 2. Desktop POS Terminal Auto-Session Bootstrap:
    // If running on local terminal and no credentials exist, bootstrap terminal session with default Admin PIN (1234)
    try {
      const res = await this.loginStaff('admin', '1234', 'ADMIN');
      if (res && res.token && res.staff) {
        return res.staff;
      }
    } catch (e) {
      // In production or when custom staff credentials are set, default PIN will fail closed
    }
    return null;
  },

  // Base fetch wrapper
  async request(endpoint, options = {}) {
    const timeoutMs = options.timeout || 8000;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);

    const token = this.getStaffToken();
    const authHeader = token ? { 'Authorization': `Bearer ${token}` } : {};

    try {
      const res = await fetch(endpoint, {
        headers: {
          'Content-Type': 'application/json',
          ...authHeader,
          ...(options.headers || {})
        },
        signal: options.signal || controller.signal,
        ...options
      });
      clearTimeout(timer);
      const data = await res.json();
      if (!res.ok || data.success === false) {
        if (res.status === 401 && endpoint !== '/api/auth/staff-login') {
          this.clearStaffToken();
          if (window.StaffAuthModal && typeof window.StaffAuthModal.open === 'function') {
            window.StaffAuthModal.open('Authentication required. Please enter your staff PIN.');
          }
        }
        const error = new Error(data.error || data.message || `Request failed with status ${res.status}`);
        error.status = res.status;
        error.data = data;
        throw error;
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

  getCustomerById(id) {
    return this.request(`/api/customers/${id}`);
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

  payCustomerDues(customerId, amountReceived, paymentNote = '', clientTxnId = '') {
    return this.request(`/api/customers/${customerId}/pay-dues`, {
      method: 'POST',
      body: JSON.stringify({
        amount_received: amountReceived,
        payment_note: paymentNote,
        client_txn_id: clientTxnId
      })
    });
  },

  getCustomerHistorySummary(customerId) {
    return this.request(`/api/customers/${customerId}/history/summary`);
  },

  getCustomerHistory(customerId, params = {}) {
    const q = new URLSearchParams();
    if (params.page) q.set('page', params.page);
    if (params.limit) q.set('limit', params.limit);
    if (params.search) q.set('search', params.search);
    if (params.status) q.set('status', params.status);
    if (params.dateRange) q.set('dateRange', params.dateRange);
    if (params.startDate) q.set('startDate', params.startDate);
    if (params.endDate) q.set('endDate', params.endDate);
    const qs = q.toString() ? `?${q.toString()}` : '';
    return this.request(`/api/customers/${customerId}/history${qs}`);
  },

  getCustomerHistoryInvoice(customerId, invoiceId) {
    return this.request(`/api/customers/${customerId}/history/${invoiceId}`);
  },

  getCustomerHistoryPayments(customerId, invoiceId) {
    return this.request(`/api/customers/${customerId}/history/${invoiceId}/payments`);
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
    return this.request('/api/v1/backups/list-full');
  },

  createFullBackup(payload = {}) {
    return this.request('/api/v1/backups/create-full', {
      method: 'POST',
      body: JSON.stringify(payload)
    });
  },

  validateBackup(payload = {}) {
    return this.request('/api/v1/backups/validate', {
      method: 'POST',
      body: JSON.stringify(payload)
    });
  },

  restoreFullBackup(payload = {}) {
    return this.request('/api/v1/backups/restore-full', {
      method: 'POST',
      body: JSON.stringify(payload)
    });
  },

  uploadBackup(payload = {}) {
    return this.request('/api/v1/backups/upload', {
      method: 'POST',
      body: JSON.stringify(payload)
    });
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
  },

  // Staff & Admin Portals
  getStaffDashboard(date = '') {
    const q = date ? `?date=${encodeURIComponent(date)}` : '';
    return this.request(`/api/reports/staff-dashboard${q}`);
  },

  getProfitLoss(params = {}) {
    const q = new URLSearchParams();
    if (params.startDate) q.set('startDate', params.startDate);
    if (params.endDate) q.set('endDate', params.endDate);
    if (params.period) q.set('period', params.period);
    const qs = q.toString() ? `?${q.toString()}` : '';
    return this.request(`/api/reports/profit-loss${qs}`);
  },

  changeStaffPin(currentPin, newPin) {
    return this.request('/api/auth/change-pin', {
      method: 'POST',
      body: JSON.stringify({ current_pin: currentPin, new_pin: newPin })
    });
  },

  // Expenses
  getExpenseCategories() {
    return this.request('/api/v1/expenses/categories');
  },

  listExpenses(params = {}) {
    const q = new URLSearchParams();
    if (params.status) q.set('status', params.status);
    if (params.category) q.set('category', params.category);
    if (params.classification) q.set('classification', params.classification);
    if (params.payment_method) q.set('payment_method', params.payment_method);
    if (params.startDate) q.set('startDate', params.startDate);
    if (params.endDate) q.set('endDate', params.endDate);
    const qs = q.toString() ? `?${q.toString()}` : '';
    return this.request(`/api/v1/expenses${qs}`);
  },

  createExpense(payload) {
    return this.request('/api/v1/expenses', {
      method: 'POST',
      body: JSON.stringify(payload)
    });
  },

  approveExpense(id) {
    return this.request(`/api/v1/expenses/${id}/approve`, { method: 'POST' });
  },

  rejectExpense(id, reason) {
    return this.request(`/api/v1/expenses/${id}/reject`, {
      method: 'POST',
      body: JSON.stringify({ reason })
    });
  },

  getExpenseSummary(params = {}) {
    const q = new URLSearchParams(params).toString();
    const qs = q ? `?${q}` : '';
    return this.request(`/api/v1/expenses/summary${qs}`);
  },

  // Cash Closing
  getTodayCashStatus(date = '') {
    const q = date ? `?date=${encodeURIComponent(date)}` : '';
    return this.request(`/api/v1/cash-closing/today${q}`);
  },

  recordCashClosing(payload) {
    return this.request('/api/v1/cash-closing', {
      method: 'POST',
      body: JSON.stringify(payload)
    });
  },

  getCashClosingHistory(params = {}) {
    const q = new URLSearchParams(params).toString();
    const qs = q ? `?${q}` : '';
    return this.request(`/api/v1/cash-closing/history${qs}`);
  },

  // Staff Management (Admin)
  listStaffUsers() {
    return this.request('/api/v1/staff');
  },

  createStaffUser(payload) {
    return this.request('/api/v1/staff', {
      method: 'POST',
      body: JSON.stringify(payload)
    });
  },

  updateStaffUser(id, payload) {
    return this.request(`/api/v1/staff/${id}`, {
      method: 'PUT',
      body: JSON.stringify(payload)
    });
  },

  resetStaffPin(id, newPin) {
    return this.request(`/api/v1/staff/${id}/reset-pin`, {
      method: 'POST',
      body: JSON.stringify({ new_pin: newPin })
    });
  },

  getStaffActivity(id) {
    return this.request(`/api/v1/staff/${id}/activity`);
  }
};
