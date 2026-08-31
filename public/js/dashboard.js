/**
 * Dashboard & KPI Overview Logic
 */

const Dashboard = {
  init() {
    this.loadStats();
  },

  async loadStats() {
    try {
      const res = await API.getDashboardStats();
      const data = res.data || res;
      if (!data || !data.today) return;

      // Today stats
      document.getElementById('dash-today-sales').textContent = API.formatINR(data.today.today_sales);
      document.getElementById('dash-today-profit').textContent = API.formatINR(data.today.today_profit);
      document.getElementById('dash-today-pool').textContent = API.formatINR(data.today.today_dividend_pool);
      document.getElementById('dash-today-orders').textContent = `${data.today.total_orders} Orders`;

      // Customer stats
      document.getElementById('dash-customer-count').textContent = data.users.customer_count;
      document.getElementById('dash-wallet-liability').textContent = API.formatINR(data.users.total_wallet_liability);

      // Low stock items
      const lowStockTbody = document.getElementById('dash-low-stock-tbody');
      if (lowStockTbody) {
        if (!data.lowStock || data.lowStock.length === 0) {
          lowStockTbody.innerHTML = `<tr><td colspan="4" style="text-align: center; padding: 20px; color: #34d399;"><i class="fa-solid fa-circle-check"></i> All stock levels are healthy</td></tr>`;
        } else {
          lowStockTbody.innerHTML = data.lowStock.map(p => `
            <tr>
              <td>
                <div style="font-weight: 600; color: #fff;">${p.name}</div>
                <small class="mono" style="color: #94a3b8; font-size: 11px;">SKU: ${p.sku}</small>
              </td>
              <td>
                <span class="mono font-bold" style="color: #f87171;">${p.stock} left</span>
              </td>
              <td class="mono">${API.formatINR(p.selling_price)}</td>
              <td>
                <button class="btn btn-secondary" style="padding: 4px 8px; font-size: 11px;" onclick="Inventory.openStockModal(${p.id}, '${p.name.replace(/'/g, "\\'")}', ${p.stock})">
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
            <tr>
              <td class="mono" style="color: #60a5fa; font-weight: 600;">${inv.invoice_no}</td>
              <td>
                <div>${inv.customer_name}</div>
                <small class="mono" style="color: #64748b; font-size: 11px;">${inv.customer_mobile}</small>
              </td>
              <td class="mono font-bold" style="color: #34d399;">${API.formatINR(inv.final_total)}</td>
              <td class="mono text-cyan">${API.formatINR(inv.net_profit)}</td>
              <td>
                <button class="btn btn-secondary" style="padding: 4px 8px; font-size: 11px;" onclick="Reports.viewInvoiceDetail(${inv.id})">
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
