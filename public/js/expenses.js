/**
 * Expense Management & Cash-Outflow Controller
 *
 * Implements:
 * - Direct shop expense recording (Tea/Snacks, supplies, petty cash, etc.)
 * - Operational KPI metrics: Today's expenses, Month expenses, Cash paid out, Total entries
 * - Responsive modal with quick amount buttons (₹20, ₹40, ₹100, ₹500)
 * - Clean table listing with category badges, payee/description, payment mode, and delete action
 */

window.Expenses = {
  currentCategoryFilter: '',

  async init() {
    this.bindEvents();
    await this.loadExpenses();
  },

  bindEvents() {
    // Escape key closes modal
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') {
        this.closeAddModal();
      }
    });

    // Close on backdrop click
    const modal = document.getElementById('expense-modal');
    if (modal) {
      modal.addEventListener('click', (e) => {
        if (e.target === modal) {
          this.closeAddModal();
        }
      });
    }

    // Filter change
    const categoryFilter = document.getElementById('expense-filter-category');
    if (categoryFilter) {
      categoryFilter.addEventListener('change', (e) => {
        this.currentCategoryFilter = e.target.value;
        this.loadExpenses();
      });
    }

    const statusFilter = document.getElementById('expense-filter-status');
    if (statusFilter) {
      statusFilter.addEventListener('change', () => {
        this.loadExpenses();
      });
    }
  },

  openAddModal() {
    const modal = document.getElementById('expense-modal');
    if (!modal) return;

    modal.classList.remove('hidden');
    modal.classList.add('show');
    modal.style.display = 'flex';

    // Clear error
    const errEl = document.getElementById('expense-modal-error');
    if (errEl) errEl.classList.add('hidden');

    // Reset fields
    const amtInput = document.getElementById('expense-amount');
    const descInput = document.getElementById('expense-description');
    const vendorInput = document.getElementById('expense-vendor');
    const receiptInput = document.getElementById('expense-receipt-no');

    if (amtInput) amtInput.value = '';
    if (descInput) descInput.value = '';
    if (vendorInput) vendorInput.value = '';
    if (receiptInput) receiptInput.value = '';

    setTimeout(() => {
      if (amtInput) amtInput.focus();
    }, 150);
  },

  closeAddModal() {
    const modal = document.getElementById('expense-modal');
    if (!modal) return;

    modal.classList.add('hidden');
    modal.classList.remove('show');
    modal.style.display = 'none';
  },

  setAmount(val) {
    const amtInput = document.getElementById('expense-amount');
    if (amtInput) {
      amtInput.value = Number(val).toFixed(2);
      amtInput.focus();
    }
  },

  async submitExpense() {
    const amtInput = document.getElementById('expense-amount');
    const categoryInput = document.getElementById('expense-category');
    const paymentInput = document.getElementById('expense-payment-method');
    const classInput = document.getElementById('expense-classification');
    const vendorInput = document.getElementById('expense-vendor');
    const receiptInput = document.getElementById('expense-receipt-no');
    const descInput = document.getElementById('expense-description');
    const submitBtn = document.getElementById('expense-submit-btn');
    const errEl = document.getElementById('expense-modal-error');
    const errText = document.getElementById('expense-modal-error-text');

    const amount = parseFloat(amtInput?.value) || 0;
    if (amount <= 0) {
      if (errEl && errText) {
        errText.textContent = 'Please enter a valid expense amount greater than zero.';
        errEl.classList.remove('hidden');
      }
      if (amtInput) amtInput.focus();
      return;
    }

    const category = categoryInput?.value || 'Miscellaneous';
    const paymentMethod = paymentInput?.value || 'CASH';
    const classification = classInput?.value || 'OPERATING_EXPENSE';
    const vendor = (vendorInput?.value || '').trim();
    const receiptRef = (receiptInput?.value || '').trim();
    const description = (descInput?.value || '').trim();

    const title = description || (vendor ? `${category} (${vendor})` : `${category} Expense`);

    if (submitBtn) {
      submitBtn.disabled = true;
      submitBtn.innerHTML = '<i class="fa-solid fa-spinner fa-spin mr-1.5"></i> Recording...';
    }

    try {
      const res = await API.createExpense({
        title,
        category,
        classification,
        outflow_classification: classification,
        amount_rupees: amount,
        payment_method: paymentMethod,
        vendor,
        receipt_ref: receiptRef,
        description: description || vendor || category,
        status: 'APPROVED' // Staff notes down the expense directly
      });

      if (res && (res.success || res.expense)) {
        this.closeAddModal();
        await this.loadExpenses();
        if (window.POS && typeof window.POS.showToast === 'function') {
          window.POS.showToast(`Recorded expense of ${API.formatINR(amount * 100)}`, 'success');
        }
      } else {
        throw new Error(res?.message || 'Failed to record expense.');
      }
    } catch (err) {
      if (errEl && errText) {
        errText.textContent = err.message || 'Error recording expense.';
        errEl.classList.remove('hidden');
      }
    } finally {
      if (submitBtn) {
        submitBtn.disabled = false;
        submitBtn.innerHTML = '<i class="fa-solid fa-check mr-1.5"></i> Submit Expense';
      }
    }
  },

  async loadExpenses() {
    const categoryFilter = document.getElementById('expense-filter-category')?.value || this.currentCategoryFilter;
    const statusFilter = document.getElementById('expense-filter-status')?.value || '';

    let expenses = [];
    try {
      const params = {};
      if (categoryFilter) params.category = categoryFilter;
      if (statusFilter) params.status = statusFilter;

      const res = await API.listExpenses(params);
      expenses = (res && (res.data || res.expenses)) ? (res.data || res.expenses) : [];
    } catch (err) {
      console.warn('Notice loading expenses:', err.message);
    }

    this.renderKPIs(expenses);
    this.renderTable(expenses);
  },

  renderKPIs(expenses) {
    const now = new Date();
    const todayYMD = now.toISOString().slice(0, 10);
    const thisYearMonth = todayYMD.slice(0, 7);

    let todayTotalPaise = 0;
    let monthTotalPaise = 0;
    let todayCashPaise = 0;
    let todayCount = 0;

    for (const e of expenses) {
      const amtPaise = e.amount_paise !== undefined ? e.amount_paise : (e.amount || 0);
      const eDate = (e.expense_date || e.created_at || '').slice(0, 10);

      if (eDate === todayYMD) {
        todayTotalPaise += amtPaise;
        todayCount++;
        if (e.payment_method === 'CASH') {
          todayCashPaise += amtPaise;
        }
      }

      if (eDate.startsWith(thisYearMonth)) {
        monthTotalPaise += amtPaise;
      }
    }

    // Update KPI elements (supporting both modern and legacy IDs)
    const todayEl = document.getElementById('expense-kpi-today') || document.getElementById('expense-admin-today-approved');
    const monthEl = document.getElementById('expense-kpi-month') || document.getElementById('expense-admin-mtd-approved');
    const cashEl = document.getElementById('expense-kpi-cash') || document.getElementById('expense-admin-pending-count');
    const countEl = document.getElementById('expense-kpi-count') || document.getElementById('expense-admin-non-operating');

    if (todayEl) todayEl.textContent = API.formatINR(todayTotalPaise);
    if (monthEl) monthEl.textContent = API.formatINR(monthTotalPaise);
    if (cashEl) cashEl.textContent = API.formatINR(todayCashPaise);
    if (countEl) countEl.textContent = `${todayCount} Today (${expenses.length} Total)`;
  },

  renderTable(expenses) {
    const tbody = document.getElementById('expense-table-tbody') || document.getElementById('expenses-table-tbody');
    if (!tbody) return;

    if (!expenses || expenses.length === 0) {
      tbody.innerHTML = `
        <tr>
          <td colspan="8" class="text-center py-12 text-slate-400">
            <i class="fa-solid fa-receipt text-3xl mb-2 block opacity-40"></i>
            <span class="text-xs font-semibold">No expense records found. Click "+ Record Expense" to note down shop expenses.</span>
          </td>
        </tr>
      `;
      return;
    }

    tbody.innerHTML = expenses.map((e, idx) => {
      const amtPaise = e.amount_paise !== undefined ? e.amount_paise : (e.amount || 0);
      const dateObj = new Date(e.expense_date || e.created_at || Date.now());
      const dateStr = dateObj.toLocaleDateString('en-IN', {
        day: '2-digit', month: 'short', year: 'numeric'
      });
      const timeStr = dateObj.toLocaleTimeString('en-IN', {
        hour: '2-digit', minute: '2-digit'
      });

      const paymentBadge = (e.payment_method === 'CASH')
        ? '<span class="px-2 py-0.5 rounded text-[10px] font-bold bg-amber-50 dark:bg-amber-950/40 text-amber-600 dark:text-amber-400 border border-amber-200 dark:border-amber-800"><i class="fa-solid fa-money-bill-wave mr-1"></i>Cash</span>'
        : `<span class="px-2 py-0.5 rounded text-[10px] font-bold bg-blue-50 dark:bg-blue-950/40 text-blue-600 dark:text-blue-400 border border-blue-200 dark:border-blue-800"><i class="fa-solid fa-credit-card mr-1"></i>${e.payment_method}</span>`;

      const displayCategory = this.formatCategoryName(e.category);
      const displayDesc = e.description || e.title || 'Shop Expense';
      const staffName = e.created_by_name || 'Staff';

      return `
        <tr class="hover:bg-slate-50 dark:hover:bg-slate-800/50 transition-colors border-b border-slate-100 dark:border-slate-800/60">
          <td class="font-mono text-xs text-slate-400">${idx + 1}</td>
          <td>
            <div class="font-semibold text-slate-800 dark:text-slate-100 text-xs">${dateStr}</div>
            <div class="text-[10px] text-slate-400 font-mono">${timeStr}</div>
          </td>
          <td>
            <span class="inline-flex items-center gap-1.5 text-xs font-medium text-slate-700 dark:text-slate-300">
              <i class="fa-solid fa-user text-[10px] text-slate-400"></i> ${staffName}
            </span>
          </td>
          <td>
            <span class="px-2.5 py-1 rounded-lg text-xs font-bold bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 border border-slate-200 dark:border-slate-700">
              ${displayCategory}
            </span>
          </td>
          <td>
            <div class="font-medium text-slate-800 dark:text-slate-100 text-xs">${displayDesc}</div>
            ${e.vendor ? `<div class="text-[10px] text-slate-400 flex items-center gap-1 mt-0.5"><i class="fa-solid fa-store text-[9px]"></i> Payee: ${e.vendor}</div>` : ''}
            ${e.receipt_ref ? `<div class="text-[10px] text-slate-400 font-mono">Ref: ${e.receipt_ref}</div>` : ''}
          </td>
          <td>${paymentBadge}</td>
          <td>
            <div class="font-mono font-extrabold text-slate-900 dark:text-white text-sm">${API.formatINR(amtPaise)}</div>
          </td>
          <td>
            <button class="btn btn-secondary py-1 px-2.5 text-xs text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/40 rounded-lg transition" onclick="Expenses.deleteExpense(${e.id})" title="Delete Expense">
              <i class="fa-solid fa-trash pointer-events-none"></i>
            </button>
          </td>
        </tr>
      `;
    }).join('');
  },

  formatCategoryName(cat) {
    if (!cat) return 'Miscellaneous';
    return cat
      .replace(/_/g, ' ')
      .replace(/\b\w/g, c => c.toUpperCase());
  },

  async deleteExpense(id) {
    if (!confirm('Are you sure you want to delete this recorded expense?')) return;
    try {
      const res = await API.deleteExpense(id);
      if (res && res.success) {
        if (window.POS && typeof window.POS.showToast === 'function') {
          window.POS.showToast('Expense deleted successfully.', 'info');
        }
        await this.loadExpenses();
      } else {
        throw new Error(res?.message || 'Failed to delete expense.');
      }
    } catch (err) {
      alert(err.message || 'Failed to delete expense.');
    }
  }
};

window.addEventListener('DOMContentLoaded', () => {
  if (window.Expenses) {
    window.Expenses.bindEvents();
  }
});
