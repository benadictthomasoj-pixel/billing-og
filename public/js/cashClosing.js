/**
 * Cash Closing & Drawer Reconciliation Frontend Controller
 *
 * Implements:
 * - Real-time calculation of expected physical cash balance:
 *     Opening Cash + Cash Sales + Cash Dues Collected - Cash Expenses Paid - Cash Withdrawals = Expected Cash
 * - Staff cash counting & end-of-shift closing submission.
 * - Admin historical reconciliation log with discrepancy tracking.
 */

window.CashClosing = {
  currentSummary: null,

  async init() {
    this.bindEvents();
    await this.loadTodaySummary();
  },

  bindEvents() {
    const actualInput = document.getElementById('cash-closing-actual-input');
    if (actualInput) {
      actualInput.addEventListener('input', () => this.updateDiscrepancyPreview());
    }

    const form = document.getElementById('cash-closing-form');
    if (form) {
      form.addEventListener('submit', (e) => {
        e.preventDefault();
        this.submitClosing();
      });
    }
  },

  async loadTodaySummary() {
    try {
      const res = await API.getTodayCashStatus();
      if (res && res.data) {
        this.currentSummary = res.data;
        this.renderSummary(res.data);
      }

      const staff = API.getCurrentStaff();
      if (staff && (staff.role === 'ADMIN' || staff.role === 'STORE_MANAGER')) {
        this.loadHistory();
      }
    } catch (err) {
      console.error('Error loading cash summary:', err);
    }
  },

  renderSummary(d) {
    const openingEl = document.getElementById('cc-opening-balance');
    const salesEl = document.getElementById('cc-cash-sales');
    const duesEl = document.getElementById('cc-cash-dues');
    const expensesEl = document.getElementById('cc-cash-expenses');
    const withdrawalsEl = document.getElementById('cc-cash-withdrawals');
    const expectedEl = document.getElementById('cc-expected-balance');

    if (openingEl) openingEl.textContent = API.formatINR(d.opening_balance || 0);
    if (salesEl) salesEl.textContent = `+ ${API.formatINR(d.cash_sales || 0)}`;
    if (duesEl) duesEl.textContent = `+ ${API.formatINR(d.cash_payments_received || 0)}`;
    if (expensesEl) expensesEl.textContent = `- ${API.formatINR(d.cash_expenses_paid || 0)}`;
    if (withdrawalsEl) withdrawalsEl.textContent = `- ${API.formatINR(d.other_cash_withdrawals || 0)}`;
    if (expectedEl) expectedEl.textContent = API.formatINR(d.expected_closing_balance || 0);

    this.updateDiscrepancyPreview();
  },

  updateDiscrepancyPreview() {
    if (!this.currentSummary) return;
    const actualInput = document.getElementById('cash-closing-actual-input');
    const discEl = document.getElementById('cc-discrepancy-preview');
    if (!actualInput || !discEl) return;

    const actualRupees = parseFloat(actualInput.value || 0);
    const actualPaise = Math.round(actualRupees * 100);
    const expectedPaise = this.currentSummary.expected_closing_balance || 0;
    const diffPaise = actualPaise - expectedPaise;

    if (isNaN(actualRupees) || actualInput.value === '') {
      discEl.textContent = '₹0.00';
      discEl.className = 'font-mono font-bold text-slate-500';
      return;
    }

    if (diffPaise === 0) {
      discEl.textContent = '₹0.00 (Balanced)';
      discEl.className = 'font-mono font-bold text-emerald-600 dark:text-emerald-400';
    } else if (diffPaise > 0) {
      discEl.textContent = `+ ${API.formatINR(diffPaise)} (Surplus / Overage)`;
      discEl.className = 'font-mono font-bold text-blue-600 dark:text-blue-400';
    } else {
      discEl.textContent = `- ${API.formatINR(Math.abs(diffPaise))} (Shortage / Deficit)`;
      discEl.className = 'font-mono font-bold text-rose-600 dark:text-rose-400';
    }
  },

  async submitClosing() {
    const actualInput = document.getElementById('cash-closing-actual-input');
    const notesInput = document.getElementById('cash-closing-notes-input');
    const actualVal = actualInput ? actualInput.value : '';

    if (actualVal === '' || isNaN(parseFloat(actualVal))) {
      alert('Please enter the actual counted cash amount.');
      return;
    }

    if (!confirm('Submit official cash closing for today? This records physical cash counts and discrepancy records.')) {
      return;
    }

    try {
      const res = await API.recordCashClosing({
        actual_closing_balance_rupees: parseFloat(actualVal),
        notes: notesInput ? notesInput.value : ''
      });

      if (res && res.success) {
        if (window.POS && typeof POS.showToast === 'function') {
          POS.showToast('Cash closing recorded successfully.', 'success');
        }
        this.loadTodaySummary();
      }
    } catch (err) {
      alert(err.message || 'Failed to submit cash closing.');
    }
  },

  async loadHistory() {
    const container = document.getElementById('cash-closing-history-container');
    const tbody = document.getElementById('cash-closing-history-tbody');
    if (!container || !tbody) return;

    try {
      const res = await API.getCashClosingHistory();
      const list = (res && res.data) ? res.data : [];
      container.classList.remove('hidden');

      if (list.length === 0) {
        tbody.innerHTML = `<tr><td colspan="7" class="text-center py-6 text-slate-400">No past closing records found</td></tr>`;
        return;
      }

      tbody.innerHTML = list.map(c => {
        let discColor = 'text-slate-600 dark:text-slate-400';
        if (c.discrepancy > 0) discColor = 'text-blue-600 dark:text-blue-400 font-bold';
        else if (c.discrepancy < 0) discColor = 'text-rose-600 dark:text-rose-400 font-bold';

        return `
          <tr class="hover:bg-slate-50 dark:hover:bg-slate-800/50 transition-colors border-b border-slate-100 dark:border-slate-800">
            <td class="font-mono text-xs font-semibold">${c.closing_date}</td>
            <td class="font-mono text-xs">${API.formatINR(c.opening_balance)}</td>
            <td class="font-mono text-xs text-emerald-600 font-semibold">+${API.formatINR(c.cash_sales + c.cash_payments_received)}</td>
            <td class="font-mono text-xs text-rose-600 font-semibold">-${API.formatINR(c.cash_expenses_paid + c.other_cash_withdrawals)}</td>
            <td class="font-mono text-xs font-bold">${API.formatINR(c.expected_closing_balance)}</td>
            <td class="font-mono text-xs font-bold text-slate-900 dark:text-white">${API.formatINR(c.actual_closing_balance)}</td>
            <td class="font-mono text-xs ${discColor}">${API.formatINR(c.discrepancy)}</td>
          </tr>
        `;
      }).join('');
    } catch (_) {}
  }
};

