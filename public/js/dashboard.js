/**
 * Dashboard Controller (Role-Based: Admin Portal vs Staff Portal)
 *
 * Implements:
 * 1. ADMIN PORTAL DASHBOARD:
 *    - Full business visibility: Sales, Net profit, Dividend pool, COGS, Low stock alerts,
 *      Recent transactions with net profit.
 * 2. STAFF PORTAL DASHBOARD:
 *    - Operational day-to-day focus: Today's sales total, Orders count, Products sold,
 *      Total quantity sold, Cash vs UPI sales, Khata dues balance.
 *    - Today's Products Sold Table (Product, Quantity sold, Transactions, Sales value).
 *    - Recent transactions stripped of all profit data.
 *    - STRICT FINANCIAL PRIVACY: Zero profit, zero margin visibility.
 */

window.Dashboard = {
  async init() {
    this.bindEvents();
    if (window.App && window.App.currentTab === 'dashboard') {
      await this.loadStats();
    }
  },

  bindEvents() {
    // Date filter for staff dashboard
    const staffDateFilter = document.getElementById('staff-dash-date-filter');
    if (staffDateFilter) {
      staffDateFilter.addEventListener('change', () => this.loadStaffDashboard());
    }
  },

  async loadStats() {
    const isStaffWorkspace = window.WorkspaceSwitcher && window.WorkspaceSwitcher.currentWorkspace === 'STAFF';
    const staff = API.getCurrentStaff();
    const isAdmin = !isStaffWorkspace && staff && (staff.role === 'ADMIN' || staff.role === 'STORE_MANAGER');

    const adminContainer = document.getElementById('admin-dashboard-container');
    const staffContainer = document.getElementById('staff-dashboard-container');

    if (isAdmin) {
      if (adminContainer) adminContainer.classList.remove('hidden');
      if (staffContainer) staffContainer.classList.add('hidden');
      await this.loadAdminDashboard();
    } else {
      if (adminContainer) adminContainer.classList.add('hidden');
      if (staffContainer) staffContainer.classList.remove('hidden');
      await this.loadStaffDashboard();
    }
  },

  async loadAdminDashboard() {
    try {
      const data = await API.getDashboardStats();
      if (!data) return;

      const today = data.today || {};
      const users = data.users || {};

      const todaySales = today.total_sales !== undefined ? today.total_sales : (today.today_sales || 0);
      const todayProfit = today.total_profit !== undefined ? today.total_profit : (today.today_profit || 0);
      const todayPool = today.mlm_pool_35 !== undefined ? today.mlm_pool_35 : (today.today_dividend_pool || 0);
      const todayOrders = today.total_orders || 0;

      // Update Today's Metrics
      const salesEl = document.getElementById('dash-today-sales');
      if (salesEl) salesEl.textContent = API.formatINR(todaySales);
      const profitEl = document.getElementById('dash-today-profit');
      if (profitEl) profitEl.textContent = API.formatINR(todayProfit);
      const poolEl = document.getElementById('dash-today-pool');
      if (poolEl) poolEl.textContent = API.formatINR(todayPool);
      const ordersEl = document.getElementById('dash-today-orders');
      if (ordersEl) ordersEl.textContent = `${todayOrders} Orders`;

      if (window.FeatureFlags) {
        FeatureFlags.applyVisibility();
      }

      // Customer stats
      const custCountEl = document.getElementById('dash-customer-count');
      if (custCountEl) custCountEl.textContent = users.customer_count || 0;

      // Low stock items
      const lowStockTbody = document.getElementById('dash-low-stock-tbody');
      if (lowStockTbody) {
        if (!data.lowStock || data.lowStock.length === 0) {
          lowStockTbody.innerHTML = `<tr><td colspan="4" style="text-align: center; padding: 20px; color: #059669;"><i class="fa-solid fa-circle-check"></i> All stock levels are healthy</td></tr>`;
        } else {
          lowStockTbody.innerHTML = data.lowStock.map(p => `
            <tr class="hover:bg-slate-50 dark:hover:bg-slate-800/50 transition-colors">
              <td>
                <div class="font-semibold text-slate-800 dark:text-slate-100">${p.name}</div>
                <small class="mono text-slate-400 dark:text-slate-500 text-[11px]">SKU: ${p.sku}</small>
              </td>
              <td>
                <span class="mono font-bold text-rose-600 dark:text-rose-400">${p.stock} left</span>
              </td>
              <td class="mono text-slate-700 dark:text-slate-300">${API.formatINR(p.selling_price)}</td>
              <td>
                <span class="badge bg-amber-50 dark:bg-amber-950/40 text-amber-700 dark:text-amber-300 border border-amber-200 dark:border-amber-800 text-[11px] font-semibold px-2 py-0.5 rounded">
                  <i class="fa-solid fa-triangle-exclamation mr-1"></i> Reorder
                </span>
              </td>
            </tr>
          `).join('');
        }
      }

      // Recent Invoices (Admin sees net profit)
      const recentTbody = document.getElementById('dash-recent-invoices-tbody');
      if (recentTbody) {
        if (!data.recentInvoices || data.recentInvoices.length === 0) {
          recentTbody.innerHTML = `<tr><td colspan="5" style="text-align: center; padding: 20px; color: #64748b;">No recent transactions</td></tr>`;
        } else {
          recentTbody.innerHTML = data.recentInvoices.map(inv => `
            <tr class="hover:bg-slate-50 dark:hover:bg-slate-800/50 transition-colors">
              <td class="mono font-semibold text-blue-600 dark:text-blue-400">${inv.invoice_no}</td>
              <td>
                <div class="font-semibold text-slate-800 dark:text-slate-100">${inv.customer_name}</div>
                <small class="mono text-slate-500 dark:text-slate-400 text-[11px]">${inv.customer_mobile}</small>
              </td>
              <td class="mono font-bold text-emerald-600 dark:text-emerald-400">${API.formatINR(inv.final_total)}</td>
              <td class="mono text-blue-600 dark:text-blue-400 font-semibold">${API.formatINR(inv.net_profit)}</td>
              <td>
                <button class="btn btn-secondary py-1 px-2 text-xs" onclick="Reports.viewInvoiceDetail(${inv.id})">
                  <i class="fa-solid fa-eye"></i>
                </button>
              </td>
            </tr>
          `).join('');
        }
      }
    } catch (err) {
      console.error('Failed to load admin dashboard stats:', err);
    }
  },

  async loadStaffDashboard() {
    try {
      const dateFilterEl = document.getElementById('staff-dash-date-filter');
      const targetDate = dateFilterEl ? dateFilterEl.value : '';

      const res = await API.getStaffDashboard(targetDate);
      if (!res || !res.metrics) return;

      const m = res.metrics;
      const salesEl = document.getElementById('staff-dash-sales');
      const ordersEl = document.getElementById('staff-dash-orders');
      const prodsCountEl = document.getElementById('staff-dash-prods-count');
      const qtySoldEl = document.getElementById('staff-dash-qty-sold');
      const cashSalesEl = document.getElementById('staff-dash-cash-sales');
      const upiSalesEl = document.getElementById('staff-dash-upi-sales');
      const paymentsEl = document.getElementById('staff-dash-payments-received');
      const duesEl = document.getElementById('staff-dash-khata-dues');

      if (salesEl) salesEl.textContent = API.formatINR(m.today_sales_paise || 0);
      if (ordersEl) ordersEl.textContent = `${m.total_orders || 0} Bills`;
      if (prodsCountEl) prodsCountEl.textContent = m.total_products_sold || 0;
      if (qtySoldEl) qtySoldEl.textContent = `${m.total_quantity_sold || 0} Units`;
      if (cashSalesEl) cashSalesEl.textContent = API.formatINR(m.cash_sales_paise || 0);
      if (upiSalesEl) upiSalesEl.textContent = API.formatINR(m.upi_sales_paise || 0);
      if (paymentsEl) paymentsEl.textContent = API.formatINR(m.payments_received_paise || 0);
      if (duesEl) duesEl.textContent = API.formatINR(m.outstanding_khata_paise || 0);

      // Active Customers & Available Inventory
      const activeCustEl = document.getElementById('staff-dash-active-customers');
      if (activeCustEl) activeCustEl.textContent = `${m.active_customers_count || 0} Customers`;

      const invTotalEl = document.getElementById('staff-dash-inventory-total');
      const invUnitsEl = document.getElementById('staff-dash-inventory-units');
      if (invTotalEl) invTotalEl.textContent = `${m.available_inventory?.total_products || 0} SKUs`;
      if (invUnitsEl) invUnitsEl.textContent = `${m.available_inventory?.total_stock_units || 0} In-Stock Units`;

      // Current Shift Status
      const shiftBadgeEl = document.getElementById('staff-dash-shift-badge');
      const shiftOpeningEl = document.getElementById('staff-dash-shift-opening');
      const shiftData = res.current_shift;
      if (shiftBadgeEl) {
        const status = shiftData?.status || 'NOT_STARTED';
        if (status === 'OPEN') {
          shiftBadgeEl.innerHTML = '<span class="inline-flex items-center gap-1 px-2 py-0.5 rounded text-[10px] font-bold bg-emerald-50 text-emerald-600 border border-emerald-200 dark:bg-emerald-950/60 dark:text-emerald-400 dark:border-emerald-800"><span class="w-1.5 h-1.5 rounded-full bg-emerald-500 animate-pulse"></span> Shift Active</span>';
        } else if (status === 'CLOSED') {
          shiftBadgeEl.innerHTML = '<span class="inline-flex items-center gap-1 px-2 py-0.5 rounded text-[10px] font-bold bg-slate-100 text-slate-600 border border-slate-300 dark:bg-slate-800 dark:text-slate-300 dark:border-slate-700">Shift Closed</span>';
        } else {
          shiftBadgeEl.innerHTML = '<span class="inline-flex items-center gap-1 px-2 py-0.5 rounded text-[10px] font-bold bg-amber-50 text-amber-600 border border-amber-200 dark:bg-amber-950/60 dark:text-amber-400 dark:border-amber-800">Shift Not Started</span>';
        }
      }
      if (shiftOpeningEl) {
        const openingPaise = shiftData?.shift?.opening_balance || shiftData?.summary?.opening_balance || 0;
        shiftOpeningEl.textContent = API.formatINR(openingPaise);
      }

      // Render Low-Stock Warnings Alert Table (Zero profit/margins)
      const lowStockTbody = document.getElementById('staff-dash-low-stock-tbody');
      if (lowStockTbody) {
        const lowItems = res.low_stock_items || [];
        if (lowItems.length === 0) {
          lowStockTbody.innerHTML = `<tr><td colspan="4" class="text-center py-5 text-emerald-600 dark:text-emerald-400 font-semibold"><i class="fa-solid fa-circle-check mr-1.5"></i> All stock levels are healthy</td></tr>`;
        } else {
          lowStockTbody.innerHTML = lowItems.slice(0, 6).map(p => `
            <tr class="hover:bg-slate-50 dark:hover:bg-slate-800/50 transition-colors border-b border-slate-100 dark:border-slate-800">
              <td class="font-semibold text-slate-800 dark:text-slate-100 text-xs">${p.name}</td>
              <td class="font-mono text-center text-xs text-slate-400">${p.sku}</td>
              <td class="font-mono text-center font-bold text-rose-600 dark:text-rose-400 text-xs">${p.stock} left</td>
              <td class="text-center">
                <button class="btn btn-secondary py-1 px-2 text-[11px] font-bold" onclick="Inventory.openStockModal(${p.id}, '${(p.name || '').replace(/'/g, "\\'")}', ${p.stock})">
                  <i class="fa-solid fa-plus mr-0.5 text-blue-600"></i> Stock
                </button>
              </td>
            </tr>
          `).join('');
        }
      }

      // Render Staff Operational Activity
      const actTbody = document.getElementById('staff-dash-activity-tbody');
      if (actTbody) {
        const acts = res.staff_activity || [];
        if (acts.length === 0) {
          actTbody.innerHTML = `<tr><td colspan="4" class="text-center py-5 text-slate-400">No operational activity yet today</td></tr>`;
        } else {
          actTbody.innerHTML = acts.map(a => `
            <tr class="hover:bg-slate-50 dark:hover:bg-slate-800/50 transition-colors border-b border-slate-100 dark:border-slate-800 text-xs">
              <td class="font-bold text-blue-600 dark:text-blue-400 font-mono">${a.title}</td>
              <td class="text-slate-600 dark:text-slate-300">${a.description}</td>
              <td class="font-mono font-bold text-right text-emerald-600">${API.formatINR(a.amount_paise)}</td>
              <td class="font-mono text-slate-400 text-[11px] text-right">${new Date(a.timestamp).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' })}</td>
            </tr>
          `).join('');
        }
      }

      // Render Today's Products Sold Table
      const prodsTbody = document.getElementById('staff-dash-products-sold-tbody');
      if (prodsTbody) {
        const prods = res.products_sold || [];
        if (prods.length === 0) {
          prodsTbody.innerHTML = `<tr><td colspan="4" class="text-center py-6 text-slate-400">No products billed today</td></tr>`;
        } else {
          prodsTbody.innerHTML = prods.map(p => `
            <tr class="hover:bg-slate-50 dark:hover:bg-slate-800/50 transition-colors border-b border-slate-100 dark:border-slate-800">
              <td class="font-semibold text-slate-800 dark:text-slate-100">${p.product_name}</td>
              <td class="font-mono text-center font-bold text-blue-600 dark:text-blue-400">${p.quantity_sold}</td>
              <td class="font-mono text-center text-slate-600 dark:text-slate-400">${p.transaction_count}</td>
              <td class="font-mono text-right font-bold text-slate-900 dark:text-white">${API.formatINR(p.sales_amount_paise)}</td>
            </tr>
          `).join('');
        }
      }

      // Render Staff Recent Invoices (NO profit column)
      const staffRecentTbody = document.getElementById('staff-dash-recent-invoices-tbody');
      if (staffRecentTbody) {
        const invs = res.recent_invoices || [];
        if (invs.length === 0) {
          staffRecentTbody.innerHTML = `<tr><td colspan="4" class="text-center py-6 text-slate-400">No recent transactions</td></tr>`;
        } else {
          staffRecentTbody.innerHTML = invs.map(inv => `
            <tr class="hover:bg-slate-50 dark:hover:bg-slate-800/50 transition-colors border-b border-slate-100 dark:border-slate-800">
              <td class="font-mono font-semibold text-blue-600 dark:text-blue-400">${inv.invoice_no}</td>
              <td>
                <div class="font-semibold text-slate-800 dark:text-slate-100">${inv.customer_name}</div>
                <small class="mono text-slate-500 text-[11px]">${inv.customer_mobile}</small>
              </td>
              <td class="font-mono font-bold text-emerald-600">${API.formatINR(inv.final_total)}</td>
              <td>
                <button class="btn btn-secondary py-1 px-2 text-xs" onclick="Reports.viewInvoiceDetail(${inv.id})">
                  <i class="fa-solid fa-eye"></i>
                </button>
              </td>
            </tr>
          `).join('');
        }
      }
    } catch (err) {
      console.error('Failed to load staff dashboard:', err);
    }
  }
};
