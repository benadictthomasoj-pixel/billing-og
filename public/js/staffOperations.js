/**
 * ONAM Staff Operational Modules Controller
 *
 * Implements working client-side logic for the Staff Portal modules:
 * 1. Sales History: Search, inspect, and reprint customer receipts (Zero profit).
 * 2. Sales Reports: Daily/periodic sales totals, payment methods, and GST liability (Zero profit/margins).
 * 3. Khata: Customer credit ledger, balance due tracking, and FIFO debt settlement.
 * 4. My Activity: Personal shift accountability and operational activity logs.
 */

window.SalesHistory = {
  invoices: [],

  async init() {
    this.bindEvents();
    if (window.App && window.App.currentTab === 'sales-history') {
      await this.load();
    }
  },

  bindEvents() {
    const fromInput = document.getElementById('sales-hist-from');
    const toInput = document.getElementById('sales-hist-to');
    const searchInput = document.getElementById('sales-hist-search');
    const filterBtn = document.getElementById('sales-hist-filter-btn');
    const resetBtn = document.getElementById('sales-hist-reset-btn');

    if (filterBtn) filterBtn.addEventListener('click', () => this.load());
    if (resetBtn) {
      resetBtn.addEventListener('click', () => {
        if (fromInput) fromInput.value = '';
        if (toInput) toInput.value = '';
        if (searchInput) searchInput.value = '';
        this.load();
      });
    }
    if (searchInput) {
      let debounce;
      searchInput.addEventListener('input', () => {
        clearTimeout(debounce);
        debounce = setTimeout(() => this.load(), 300);
      });
    }
  },

  async load() {
    try {
      const from = document.getElementById('sales-hist-from')?.value || '';
      const to = document.getElementById('sales-hist-to')?.value || '';
      const search = document.getElementById('sales-hist-search')?.value || '';

      const res = await API.getSalesHistory({ from, to, search });
      const list = res.invoices || res.data || [];
      this.invoices = list;
      this.renderTable(list);
      this.renderSummary(list);
    } catch (err) {
      console.error('Failed to load sales history:', err);
    }
  },

  renderTable(list) {
    const tbody = document.getElementById('sales-hist-tbody');
    if (!tbody) return;

    if (list.length === 0) {
      tbody.innerHTML = `<tr><td colspan="7" class="text-center py-8 text-slate-400">No invoices found matching criteria</td></tr>`;
      return;
    }

    tbody.innerHTML = list.map((inv, idx) => {
      const createdDate = new Date(inv.created_at).toLocaleString('en-IN', {
        dateStyle: 'short',
        timeStyle: 'short'
      });
      const isPaid = inv.payment_status === 'PAID';
      const statusBadge = isPaid
        ? '<span class="text-[10px] font-bold px-2 py-0.5 rounded bg-emerald-50 dark:bg-emerald-950/60 text-emerald-600 dark:text-emerald-400 border border-emerald-200 dark:border-emerald-900">PAID</span>'
        : '<span class="text-[10px] font-bold px-2 py-0.5 rounded bg-amber-50 dark:bg-amber-950/60 text-amber-600 dark:text-amber-400 border border-amber-200 dark:border-amber-900">PARTIAL</span>';

      return `
        <tr class="hover:bg-slate-50 dark:hover:bg-slate-800/50 transition-colors border-b border-slate-100 dark:border-slate-800">
          <td class="text-xs text-slate-400 font-mono">${idx + 1}</td>
          <td class="font-mono font-bold text-blue-600 dark:text-blue-400 text-xs">${inv.invoice_no}</td>
          <td class="text-xs text-slate-500 font-mono">${createdDate}</td>
          <td>
            <div class="font-semibold text-slate-800 dark:text-slate-100 text-xs">${inv.customer_name || 'Walk-in'}</div>
            <div class="text-[11px] text-slate-400 font-mono">${inv.customer_mobile || '-'}</div>
          </td>
          <td>${statusBadge}</td>
          <td class="font-mono font-bold text-right text-slate-900 dark:text-white text-xs">${API.formatINR(inv.final_total)}</td>
          <td class="text-center">
            <div class="flex items-center justify-center gap-1.5">
              <button class="btn btn-secondary py-1 px-2 text-xs" onclick="Reports.viewInvoiceDetail(${inv.id})" title="View Details">
                <i class="fa-solid fa-eye text-blue-600"></i>
              </button>
              <button class="btn btn-secondary py-1 px-2 text-xs" onclick="SalesHistory.reprintReceipt(${inv.id})" title="Reprint Receipt">
                <i class="fa-solid fa-print text-emerald-600"></i>
              </button>
            </div>
          </td>
        </tr>
      `;
    }).join('');
  },

  renderSummary(list) {
    let totalPaise = 0;
    let paidPaise = 0;
    let duesPaise = 0;

    for (const inv of list) {
      totalPaise += parseInt(inv.final_total || 0, 10);
      paidPaise += parseInt(inv.amount_paid || 0, 10);
      duesPaise += parseInt(inv.balance_due || 0, 10);
    }

    const countEl = document.getElementById('sales-hist-count');
    const totalEl = document.getElementById('sales-hist-total');
    const duesEl = document.getElementById('sales-hist-dues');

    if (countEl) countEl.textContent = `${list.length} Bills`;
    if (totalEl) totalEl.textContent = API.formatINR(totalPaise);
    if (duesEl) duesEl.textContent = API.formatINR(duesPaise);
  },

  async reprintReceipt(invoiceId) {
    try {
      if (window.Reports && typeof window.Reports.printReceipt === 'function') {
        window.Reports.printReceipt(invoiceId);
      } else if (window.Reports && typeof window.Reports.viewInvoiceDetail === 'function') {
        window.Reports.viewInvoiceDetail(invoiceId);
      }
    } catch (err) {
      console.error('Error reprinting receipt:', err);
    }
  }
};

window.SalesReports = {
  async init() {
    this.bindEvents();
    if (window.App && window.App.currentTab === 'sales-reports') {
      await this.load();
    }
  },

  bindEvents() {
    const fromInput = document.getElementById('sales-rep-from');
    const toInput = document.getElementById('sales-rep-to');
    const filterBtn = document.getElementById('sales-rep-filter-btn');

    if (filterBtn) filterBtn.addEventListener('click', () => this.load());

    // Quick range buttons
    document.querySelectorAll('.sales-rep-quick-btn').forEach(btn => {
      btn.addEventListener('click', (e) => {
        const range = e.currentTarget.dataset.range;
        const now = new Date();
        let fromDate = new Date();
        let toDate = new Date();

        if (range === 'today') {
          // default today
        } else if (range === 'yesterday') {
          fromDate.setDate(now.getDate() - 1);
          toDate.setDate(now.getDate() - 1);
        } else if (range === 'week') {
          fromDate.setDate(now.getDate() - 7);
        } else if (range === 'month') {
          fromDate.setDate(1); // 1st of current month
        }

        if (fromInput) fromInput.value = fromDate.toISOString().slice(0, 10);
        if (toInput) toInput.value = toDate.toISOString().slice(0, 10);
        this.load();
      });
    });
  },

  async load() {
    try {
      const fromInput = document.getElementById('sales-rep-from');
      const toInput = document.getElementById('sales-rep-to');
      const from = fromInput?.value || new Date().toISOString().slice(0, 10);
      const to = toInput?.value || from;

      const res = await API.getSalesSummary({ from, to });
      if (res && res.summary) {
        this.renderSummary(res.summary);
      }

      // Also fetch staff dashboard breakdown for today
      const dashRes = await API.getStaffDashboard(to);
      if (dashRes && dashRes.metrics) {
        this.renderPaymentBreakdown(dashRes.metrics);
        this.renderTopProducts(dashRes.products_sold || []);
      }
    } catch (err) {
      console.error('Failed to load operational sales reports:', err);
    }
  },

  renderSummary(s) {
    const salesEl = document.getElementById('sales-rep-total');
    const ordersEl = document.getElementById('sales-rep-orders');
    const avgEl = document.getElementById('sales-rep-avg-bill');
    const gstEl = document.getElementById('sales-rep-gst');

    const totalSales = s.total_sales_paise || 0;
    const orders = s.total_orders || 0;
    const avgBill = orders > 0 ? Math.round(totalSales / orders) : 0;

    if (salesEl) salesEl.textContent = API.formatINR(totalSales);
    if (ordersEl) ordersEl.textContent = `${orders} Orders`;
    if (avgEl) avgEl.textContent = API.formatINR(avgBill);
    if (gstEl) gstEl.textContent = API.formatINR(s.total_gst_paise || 0);
  },

  renderPaymentBreakdown(m) {
    const cashEl = document.getElementById('sales-rep-cash-amt');
    const upiEl = document.getElementById('sales-rep-upi-amt');
    const duesEl = document.getElementById('sales-rep-khata-amt');

    if (cashEl) cashEl.textContent = API.formatINR(m.cash_sales_paise || 0);
    if (upiEl) upiEl.textContent = API.formatINR(m.upi_sales_paise || 0);
    if (duesEl) duesEl.textContent = API.formatINR(m.outstanding_khata_paise || 0);
  },

  renderTopProducts(products) {
    const tbody = document.getElementById('sales-rep-top-products-tbody');
    if (!tbody) return;

    if (products.length === 0) {
      tbody.innerHTML = `<tr><td colspan="4" class="text-center py-6 text-slate-400">No product sales in selected period</td></tr>`;
      return;
    }

    tbody.innerHTML = products.slice(0, 10).map((p, idx) => `
      <tr class="hover:bg-slate-50 dark:hover:bg-slate-800/50 transition-colors border-b border-slate-100 dark:border-slate-800">
        <td class="text-xs text-slate-400 font-mono">${idx + 1}</td>
        <td class="font-semibold text-slate-800 dark:text-slate-100 text-xs">${p.product_name}</td>
        <td class="font-mono text-center font-bold text-blue-600 dark:text-blue-400 text-xs">${p.quantity_sold} Units</td>
        <td class="font-mono font-bold text-right text-slate-900 dark:text-white text-xs">${API.formatINR(p.sales_amount_paise)}</td>
      </tr>
    `).join('');
  }
};

window.KhataManager = {
  customers: [],

  async init() {
    this.bindEvents();
    if (window.App && window.App.currentTab === 'khata') {
      await this.load();
    }
  },

  bindEvents() {
    const searchInput = document.getElementById('khata-search-input');
    if (searchInput) {
      let debounce;
      searchInput.addEventListener('input', () => {
        clearTimeout(debounce);
        debounce = setTimeout(() => this.load(), 300);
      });
    }
  },

  async load() {
    try {
      const search = document.getElementById('khata-search-input')?.value || '';
      const res = await API.getKhataList(search);
      const list = res.customers || res.data || [];
      this.customers = list;
      this.renderTable(list);
      this.renderSummary(res);
    } catch (err) {
      console.error('Failed to load Khata customers:', err);
    }
  },

  renderTable(list) {
    const tbody = document.getElementById('khata-tbody');
    if (!tbody) return;

    if (list.length === 0) {
      tbody.innerHTML = `<tr><td colspan="6" class="text-center py-8 text-emerald-600 dark:text-emerald-400 font-medium"><i class="fa-solid fa-circle-check mr-1.5"></i> All customers have zero outstanding dues</td></tr>`;
      return;
    }

    tbody.innerHTML = list.map((c, idx) => {
      const lastDate = c.last_invoice_date
        ? new Date(c.last_invoice_date).toLocaleDateString('en-IN')
        : '-';

      return `
        <tr class="hover:bg-slate-50 dark:hover:bg-slate-800/50 transition-colors border-b border-slate-100 dark:border-slate-800">
          <td class="text-xs text-slate-400 font-mono">${idx + 1}</td>
          <td>
            <div class="font-bold text-slate-800 dark:text-slate-100 text-xs">${c.name}</div>
          </td>
          <td class="font-mono text-xs text-slate-600 dark:text-slate-300">${c.mobile}</td>
          <td class="text-center font-mono text-xs font-semibold text-slate-600 dark:text-slate-400">${c.unpaid_invoices_count}</td>
          <td class="font-mono font-black text-right text-rose-600 dark:text-rose-400 text-xs">${API.formatINR(c.pending_dues)}</td>
          <td class="text-center">
            <div class="flex items-center justify-center gap-2">
              <button class="btn btn-primary py-1 px-2.5 text-xs font-bold rounded-lg shadow-sm bg-blue-600 hover:bg-blue-700 text-white flex items-center gap-1" onclick="KhataManager.openCollectDues(${c.id}, '${(c.name || '').replace(/'/g, "\\'")}', ${c.pending_dues})">
                <i class="fa-solid fa-hand-holding-dollar text-xs"></i> Collect Payment
              </button>
              <button class="btn btn-secondary py-1 px-2.5 text-xs font-semibold rounded-lg" onclick="Customers.viewHistory(${c.id})">
                <i class="fa-solid fa-book-open text-slate-400 mr-1"></i> Ledger
              </button>
            </div>
          </td>
        </tr>
      `;
    }).join('');
  },

  renderSummary(res) {
    const totalEl = document.getElementById('khata-total-dues');
    const countEl = document.getElementById('khata-customer-count');
    const total = res.total_outstanding_paise || 0;
    const count = res.count || (res.customers ? res.customers.length : 0);

    if (totalEl) totalEl.textContent = API.formatINR(total);
    if (countEl) countEl.textContent = `${count} Borrowers`;
  },

  openCollectDues(customerId, name, balanceDuePaise) {
    if (window.Customers && typeof window.Customers.openCollectDuesModal === 'function') {
      window.Customers.openCollectDuesModal(customerId);
    } else if (window.Customers && typeof window.Customers.openPayDuesModal === 'function') {
      window.Customers.openPayDuesModal(customerId, name, balanceDuePaise);
    }
  }
};

window.MyActivityManager = {
  async init() {
    this.bindEvents();
    if (window.App && window.App.currentTab === 'my-activity') {
      await this.load();
    }
  },

  bindEvents() {
    const refreshBtn = document.getElementById('my-activity-refresh-btn');
    if (refreshBtn) refreshBtn.addEventListener('click', () => this.load());
  },

  async load() {
    try {
      const res = await API.getMyActivity();
      if (!res) return;

      this.renderStaffCard(res.staff, res.shift);
      this.renderBills(res.today_bills || []);
      this.renderExpenses(res.today_expenses || []);
    } catch (err) {
      console.error('Failed to load my activity:', err);
    }
  },

  renderStaffCard(staff, shift) {
    const nameEl = document.getElementById('my-act-staff-name');
    const roleEl = document.getElementById('my-act-staff-role');
    const shiftStatusEl = document.getElementById('my-act-shift-status');
    const openingCashEl = document.getElementById('my-act-opening-cash');
    const shiftTimeEl = document.getElementById('my-act-shift-time');

    if (nameEl) nameEl.textContent = staff?.name || 'Staff Operator';
    if (roleEl) roleEl.textContent = staff?.role || 'STAFF';

    const status = shift?.status || 'NOT_STARTED';
    if (shiftStatusEl) {
      if (status === 'OPEN') {
        shiftStatusEl.innerHTML = '<span class="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-xs font-bold bg-emerald-50 text-emerald-600 border border-emerald-200 dark:bg-emerald-950/60 dark:text-emerald-400 dark:border-emerald-800"><span class="w-2 h-2 rounded-full bg-emerald-500 animate-pulse"></span> Shift Active</span>';
      } else if (status === 'CLOSED') {
        shiftStatusEl.innerHTML = '<span class="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-xs font-bold bg-slate-100 text-slate-600 border border-slate-300 dark:bg-slate-800 dark:text-slate-300 dark:border-slate-700"><i class="fa-solid fa-lock text-[10px]"></i> Shift Closed</span>';
      } else {
        shiftStatusEl.innerHTML = '<span class="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-xs font-bold bg-amber-50 text-amber-600 border border-amber-200 dark:bg-amber-950/60 dark:text-amber-400 dark:border-amber-800"><i class="fa-solid fa-clock text-[10px]"></i> Not Started</span>';
      }
    }

    const openingPaise = shift?.shift?.opening_balance || shift?.summary?.opening_balance || 0;
    if (openingCashEl) openingCashEl.textContent = API.formatINR(openingPaise);

    if (shiftTimeEl) {
      if (shift?.shift?.opened_at) {
        shiftTimeEl.textContent = `Started at ${new Date(shift.shift.opened_at).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' })}`;
      } else {
        shiftTimeEl.textContent = 'Shift not opened yet';
      }
    }
  },

  renderBills(bills) {
    const tbody = document.getElementById('my-act-bills-tbody');
    const countEl = document.getElementById('my-act-bills-count');
    if (countEl) countEl.textContent = `${bills.length} Bills`;
    if (!tbody) return;

    if (bills.length === 0) {
      tbody.innerHTML = `<tr><td colspan="5" class="text-center py-6 text-slate-400">No bills generated by you today</td></tr>`;
      return;
    }

    tbody.innerHTML = bills.map((b, idx) => {
      const time = new Date(b.created_at).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' });
      return `
        <tr class="hover:bg-slate-50 dark:hover:bg-slate-800/50 transition-colors border-b border-slate-100 dark:border-slate-800">
          <td class="text-xs text-slate-400 font-mono">${idx + 1}</td>
          <td class="font-mono font-bold text-blue-600 dark:text-blue-400 text-xs">${b.invoice_no}</td>
          <td class="text-xs text-slate-500 font-mono">${time}</td>
          <td class="font-semibold text-slate-800 dark:text-slate-100 text-xs">${b.customer_name || 'Walk-in'}</td>
          <td class="font-mono font-bold text-right text-emerald-600 dark:text-emerald-400 text-xs">${API.formatINR(b.final_total)}</td>
        </tr>
      `;
    }).join('');
  },

  renderExpenses(expenses) {
    const tbody = document.getElementById('my-act-expenses-tbody');
    const countEl = document.getElementById('my-act-expenses-count');
    if (countEl) countEl.textContent = `${expenses.length} Expenses`;
    if (!tbody) return;

    if (expenses.length === 0) {
      tbody.innerHTML = `<tr><td colspan="4" class="text-center py-6 text-slate-400">No expenses recorded by you today</td></tr>`;
      return;
    }

    tbody.innerHTML = expenses.map((e, idx) => {
      const statusBadge = (e.status === 'APPROVED' || e.status === 'RECORDED')
        ? '<span class="text-[10px] font-bold px-2 py-0.5 rounded bg-emerald-50 text-emerald-600 border border-emerald-200">RECORDED</span>'
        : (e.status === 'REJECTED'
          ? '<span class="text-[10px] font-bold px-2 py-0.5 rounded bg-rose-50 text-rose-600 border border-rose-200">REJECTED</span>'
          : '<span class="text-[10px] font-bold px-2 py-0.5 rounded bg-amber-50 text-amber-600 border border-amber-200">PENDING</span>');

      return `
        <tr class="hover:bg-slate-50 dark:hover:bg-slate-800/50 transition-colors border-b border-slate-100 dark:border-slate-800">
          <td class="text-xs text-slate-400 font-mono">${idx + 1}</td>
          <td class="text-xs font-semibold text-slate-800 dark:text-slate-100">${e.category || 'General'}</td>
          <td class="font-mono font-bold text-slate-900 dark:text-white text-xs">${API.formatINR(e.amount_paise || (e.amount * 100))}</td>
          <td>${statusBadge}</td>
        </tr>
      `;
    }).join('');
  }
};
