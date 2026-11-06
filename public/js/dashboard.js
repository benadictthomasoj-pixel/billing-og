/**
 * Dashboard Real-Time KPI Cards & Recent Activity Logic
 */

const Dashboard = {
  init() {
    const staff = API.getCurrentStaff();
    if (staff && (staff.role === 'ADMIN' || staff.role === 'STORE_MANAGER')) {
      if (window.App && window.App.currentTab === 'dashboard') {
        this.loadStats();
      }
    }
  },

  async loadStats() {
    const staff = API.getCurrentStaff();
    if (!staff || (staff.role !== 'ADMIN' && staff.role !== 'STORE_MANAGER')) {
      return;
    }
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
      const liabilityEl = document.getElementById('dash-wallet-liability');
      if (liabilityEl) liabilityEl.textContent = API.formatINR(users.total_wallet_liability || 0);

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
                <button class="btn btn-secondary py-1 px-2 text-xs" onclick="Inventory.openStockModal(${p.id}, '${(p.name || '').replace(/'/g, "\\'")}', ${p.stock})">
                  <i class="fa-solid fa-plus"></i> Restock
                </button>
              </td>
            </tr>
          `).join('');
        }
      }

      // Recent Invoices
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
      console.error('Failed to load dashboard statistics', err);
    }
  }
};
