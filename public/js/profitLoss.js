/**
 * Profit & Loss and Accounting Controller (Admin Only)
 *
 * Implements:
 * - Period selection: Daily, Weekly, Monthly, Yearly, Custom.
 * - Accounting formulas:
 *     Net Sales = Sales Revenue excluding GST, adjusted for discounts.
 *     Cost of Goods Sold (COGS) = Cost of products sold.
 *     Gross Profit = Net Sales - COGS.
 *     Net Operating Profit = Gross Profit - Approved Operating Expenses.
 * - Non-operating outflows (Owner withdrawals, transfers, supplier payments) excluded.
 * - Missing product cost warning flags.
 * - Breakdown view: day-by-day (weekly), week-by-week (monthly), month-by-month (yearly).
 */

window.ProfitLoss = {
  currentPeriod: 'daily',

  async init() {
    this.bindEvents();
  },

  bindEvents() {
    document.querySelectorAll('.pnl-period-btn').forEach(btn => {
      btn.addEventListener('click', () => {
        document.querySelectorAll('.pnl-period-btn').forEach(b => b.classList.remove('active', 'bg-blue-600', 'text-white'));
        btn.classList.add('active', 'bg-blue-600', 'text-white');
        this.currentPeriod = btn.dataset.period || 'daily';
        this.loadReport();
      });
    });

    const filterBtn = document.getElementById('pnl-custom-filter-btn');
    if (filterBtn) {
      filterBtn.addEventListener('click', () => {
        this.currentPeriod = 'custom';
        this.loadReport();
      });
    }
  },

  async loadReport() {
    const staff = API.getCurrentStaff();
    if (!staff || (staff.role !== 'ADMIN' && staff.role !== 'STORE_MANAGER')) {
      return;
    }

    let startDate = '';
    let endDate = '';
    const now = new Date();

    if (this.currentPeriod === 'daily') {
      startDate = now.toISOString().slice(0, 10);
      endDate = startDate;
    } else if (this.currentPeriod === 'weekly') {
      const past7 = new Date(now);
      past7.setDate(now.getDate() - 7);
      startDate = past7.toISOString().slice(0, 10);
      endDate = now.toISOString().slice(0, 10);
    } else if (this.currentPeriod === 'monthly') {
      const past30 = new Date(now);
      past30.setDate(now.getDate() - 30);
      startDate = past30.toISOString().slice(0, 10);
      endDate = now.toISOString().slice(0, 10);
    } else if (this.currentPeriod === 'yearly') {
      const past365 = new Date(now);
      past365.setDate(now.getDate() - 365);
      startDate = past365.toISOString().slice(0, 10);
      endDate = now.toISOString().slice(0, 10);
    } else if (this.currentPeriod === 'custom') {
      startDate = document.getElementById('pnl-date-from')?.value || '';
      endDate = document.getElementById('pnl-date-to')?.value || '';
    }

    try {
      const res = await API.getProfitLoss({
        startDate,
        endDate,
        period: this.currentPeriod
      });

      if (res && res.data) {
        this.renderMetrics(res.data.metrics);
        this.renderBreakdown(res.data.breakdown);
      }
    } catch (err) {
      console.error('Error loading Profit & Loss report:', err);
    }
  },

  renderMetrics(m) {
    if (!m) return;

    const netSalesEl = document.getElementById('pnl-kpi-net-sales');
    const cogsEl = document.getElementById('pnl-kpi-cogs');
    const grossProfitEl = document.getElementById('pnl-kpi-gross-profit');
    const expensesEl = document.getElementById('pnl-kpi-expenses');
    const netProfitEl = document.getElementById('pnl-kpi-net-profit');
    const missingCostWarning = document.getElementById('pnl-missing-cost-warning');

    if (netSalesEl) netSalesEl.textContent = API.formatINR(m.net_sales_paise || 0);
    if (cogsEl) cogsEl.textContent = API.formatINR(m.cogs_paise || 0);
    if (grossProfitEl) grossProfitEl.textContent = API.formatINR(m.gross_profit_paise || 0);
    if (expensesEl) expensesEl.textContent = API.formatINR(m.approved_operating_expenses_paise || 0);
    if (netProfitEl) {
      netProfitEl.textContent = API.formatINR(m.net_operating_profit_paise || 0);
      netProfitEl.className = (m.net_operating_profit_paise >= 0)
        ? 'text-2xl font-black text-emerald-600 dark:text-emerald-400 font-mono'
        : 'text-2xl font-black text-rose-600 dark:text-rose-400 font-mono';
    }

    if (missingCostWarning) {
      if (m.has_missing_cost) {
        missingCostWarning.classList.remove('hidden');
        missingCostWarning.innerHTML = `
          <i class="fa-solid fa-triangle-exclamation mr-1.5 text-amber-500"></i>
          Notice: ${m.missing_cost_items_count} item(s) sold lacked recorded purchase cost. Profit calculation may be incomplete.
        `;
      } else {
        missingCostWarning.classList.add('hidden');
      }
    }
  },

  renderBreakdown(breakdown) {
    const tbody = document.getElementById('pnl-breakdown-tbody');
    if (!tbody) return;

    if (!breakdown || breakdown.length === 0) {
      tbody.innerHTML = `<tr><td colspan="5" class="text-center py-6 text-slate-400">No transactions recorded in this period</td></tr>`;
      return;
    }

    tbody.innerHTML = breakdown.map(b => `
      <tr class="hover:bg-slate-50 dark:hover:bg-slate-800/50 transition-colors border-b border-slate-100 dark:border-slate-800">
        <td class="font-bold text-slate-800 dark:text-slate-100">${b.label}</td>
        <td class="font-mono text-xs text-slate-500">${b.invoices_count} orders</td>
        <td class="font-mono font-bold text-slate-800 dark:text-slate-200">${API.formatINR(b.net_sales)}</td>
        <td class="font-mono text-slate-600 dark:text-slate-400">${API.formatINR(b.cogs)}</td>
        <td class="font-mono font-extrabold ${b.gross_profit >= 0 ? 'text-emerald-600 dark:text-emerald-400' : 'text-rose-600 dark:text-rose-400'}">${API.formatINR(b.gross_profit)}</td>
      </tr>
    `).join('');
  }
};

