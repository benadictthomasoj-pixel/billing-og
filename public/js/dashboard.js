/**
 * Dashboard Real-Time KPI Cards & Recent Activity Logic
 */

const Dashboard = {
  init() {
    this.loadStats();
  },

  async loadStats() {
    try {
      const data = await API.getDashboardStats();
      if (!data) return;

      // Update Today's Metrics
      document.getElementById('dash-today-sales').textContent = API.formatINR(data.today.total_sales);
      document.getElementById('dash-today-profit').textContent = API.formatINR(data.today.total_profit);
      document.getElementById('dash-today-pool').textContent = API.formatINR(data.today.mlm_pool_35);
      document.getElementById('dash-today-orders').textContent = `${data.today.total_orders} Orders`;

      // Customer stats
      document.getElementById('dash-customer-count').textContent = data.users.customer_count;
      document.getElementById('dash-wallet-liability').textContent = API.formatINR(data.users.total_wallet_liability);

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
