/**
 * Expense Management & Cash-Outflow Controller
 *
 * Implements:
 * - Staff: Recording shop expenses, small cash withdrawals, viewing personal expense history.
 * - Admin: Reviewing all business expenses, approving/rejecting with reasons, category breakdowns.
 * - Strict financial privacy: Staff cannot view business-wide expense summaries or approve expenses.
 */

window.Expenses = {
  currentFilter: 'ALL',
  categories: [],

  async init() {
    this.bindEvents();
    await this.loadCategories();
  },

  async loadCategories() {
    try {
      const res = await API.getExpenseCategories();
      if (res && res.categories) {
        this.categories = res.categories;
        const selectEl = document.getElementById('expense-form-category');
        if (selectEl) {
          selectEl.innerHTML = this.categories.map(c => `<option value="${c}">${c}</option>`).join('');
        }
      }
    } catch (_) {}
  },

  bindEvents() {
    // Quick amount pills for small cash spending (e.g. ₹20, ₹40, ₹100, ₹500)
    document.querySelectorAll('.quick-expense-pill').forEach(btn => {
      btn.addEventListener('click', () => {
        const amt = btn.dataset.amount;
        const amtInput = document.getElementById('expense-form-amount');
        if (amtInput) amtInput.value = amt;
      });
    });

    // Form submit
    const form = document.getElementById('expense-entry-form');
    if (form) {
      form.addEventListener('submit', (e) => {
        e.preventDefault();
        this.submitExpense();
      });
    }

    // Filter change
    const statusFilter = document.getElementById('expense-filter-status');
    if (statusFilter) {
      statusFilter.addEventListener('change', () => this.loadExpenses());
    }
  },

  async loadExpenses() {
    const staff = API.getCurrentStaff();
    const isAdmin = staff && (staff.role === 'ADMIN' || staff.role === 'STORE_MANAGER');

    // Admin view vs Staff view
    const adminAnalytics = document.getElementById('expense-admin-analytics');
    if (adminAnalytics) {
      if (isAdmin) {
        adminAnalytics.classList.remove('hidden');
        this.loadAdminSummary();
      } else {
        adminAnalytics.classList.add('hidden');
      }
    }

    const statusFilter = document.getElementById('expense-filter-status');
    const selectedStatus = statusFilter ? statusFilter.value : '';

    try {
      const res = await API.listExpenses({ status: selectedStatus });
      const expenses = (res && res.data) ? res.data : [];
      this.renderTable(expenses, isAdmin);
    } catch (err) {
      console.error('Error loading expenses:', err);
    }
  },

  async loadAdminSummary() {
    try {
      const res = await API.getExpenseSummary();
      if (res && res.data) {
        const d = res.data;
        const todayEl = document.getElementById('exp-kpi-today');
        const monthEl = document.getElementById('exp-kpi-month');
        const pendingEl = document.getElementById('exp-kpi-pending');
        const pendingCountEl = document.getElementById('exp-kpi-pending-count');

        if (todayEl) todayEl.textContent = API.formatINR(d.today_expenses || 0);
        if (monthEl) monthEl.textContent = API.formatINR(d.month_expenses || 0);
        if (pendingEl) pendingEl.textContent = API.formatINR(d.pending_expenses || 0);
        if (pendingCountEl) pendingCountEl.textContent = `${d.pending_count || 0} Pending`;
      }
    } catch (_) {}
  },

  renderTable(expenses, isAdmin) {
    const tbody = document.getElementById('expenses-table-tbody');
    if (!tbody) return;

    if (!expenses || expenses.length === 0) {
      tbody.innerHTML = `<tr><td colspan="7" class="text-center py-8 text-slate-400">No expense records found</td></tr>`;
      return;
    }

    tbody.innerHTML = expenses.map(e => {
      let statusBadge = '';
      if (e.status === 'APPROVED') {
        statusBadge = `<span class="badge bg-emerald-50 dark:bg-emerald-950/40 text-emerald-600 dark:text-emerald-400 border border-emerald-300 dark:border-emerald-800 text-xs px-2 py-0.5 rounded font-bold">APPROVED</span>`;
      } else if (e.status === 'REJECTED') {
        statusBadge = `<span class="badge bg-rose-50 dark:bg-rose-950/40 text-rose-600 dark:text-rose-400 border border-rose-300 dark:border-rose-800 text-xs px-2 py-0.5 rounded font-bold" title="${e.rejection_reason || ''}">REJECTED</span>`;
      } else {
        statusBadge = `<span class="badge bg-amber-50 dark:bg-amber-950/40 text-amber-600 dark:text-amber-400 border border-amber-300 dark:border-amber-800 text-xs px-2 py-0.5 rounded font-bold">PENDING</span>`;
      }

      let actions = '-';
      if (isAdmin && e.status === 'PENDING') {
        actions = `
          <div class="flex items-center gap-1.5">
            <button class="btn btn-secondary py-1 px-2 text-xs text-emerald-600 hover:bg-emerald-50 dark:hover:bg-emerald-950/40" onclick="Expenses.approve(${e.id})" title="Approve">
              <i class="fa-solid fa-check mr-1"></i> Approve
            </button>
            <button class="btn btn-secondary py-1 px-2 text-xs text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/40" onclick="Expenses.promptReject(${e.id})" title="Reject">
              <i class="fa-solid fa-xmark mr-1"></i> Reject
            </button>
          </div>
        `;
      } else if (e.rejection_reason) {
        actions = `<span class="text-xs text-rose-500 italic" title="${e.rejection_reason}">Reason: ${e.rejection_reason.slice(0, 20)}...</span>`;
      }

      const dateDisplay = new Date(e.expense_date).toLocaleDateString('en-IN', {
        day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit'
      });

      return `
        <tr class="hover:bg-slate-50 dark:hover:bg-slate-800/50 transition-colors border-b border-slate-100 dark:border-slate-800/60">
          <td class="font-mono text-xs text-slate-500">${e.id}</td>
          <td>
            <div class="font-bold text-slate-800 dark:text-slate-100">${e.title}</div>
            <div class="text-[11px] text-slate-500 dark:text-slate-400">${e.description || 'No description'}</div>
          </td>
          <td>
            <span class="text-xs font-semibold px-2 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300">${e.category}</span>
            <div class="text-[10px] text-slate-400 mt-0.5">${e.classification}</div>
          </td>
          <td class="font-mono font-extrabold text-slate-900 dark:text-white text-sm">${API.formatINR(e.amount)}</td>
          <td>
            <span class="text-xs font-bold text-slate-600 dark:text-slate-300">${e.payment_method}</span>
            <div class="text-[10px] text-slate-400">By: ${e.created_by_name || 'Staff'}</div>
          </td>
          <td>${statusBadge}</td>
          <td>${actions}</td>
        </tr>
      `;
    }).join('');
  },

  openAddModal() {
    const modal = document.getElementById('expense-modal');
    if (modal) modal.classList.remove('hidden');
    const titleInput = document.getElementById('expense-form-title');
    if (titleInput) {
      titleInput.value = '';
      setTimeout(() => titleInput.focus(), 100);
    }
  },

  closeAddModal() {
    const modal = document.getElementById('expense-modal');
    if (modal) modal.classList.add('hidden');
  },

  async submitExpense() {
    const title = document.getElementById('expense-form-title')?.value;
    const category = document.getElementById('expense-form-category')?.value;
    const classification = document.getElementById('expense-form-classification')?.value || 'OPERATING_EXPENSE';
    const amount = document.getElementById('expense-form-amount')?.value;
    const paymentMethod = document.getElementById('expense-form-payment-method')?.value || 'CASH';
    const description = document.getElementById('expense-form-description')?.value;

    if (!title || !amount || Number(amount) <= 0) {
      alert('Please enter a valid title and amount.');
      return;
    }

    try {
      const res = await API.createExpense({
        title,
        category,
        classification,
        amount_rupees: Number(amount),
        payment_method: paymentMethod,
        description
      });

      if (res && res.success) {
        this.closeAddModal();
        this.loadExpenses();
        if (window.POS && typeof POS.showToast === 'function') {
          POS.showToast('Expense recorded successfully.', 'success');
        }
      }
    } catch (err) {
      alert(err.message || 'Failed to record expense.');
    }
  },

  async approve(id) {
    if (!confirm('Approve this expense as an official business expenditure?')) return;
    try {
      const res = await API.approveExpense(id);
      if (res && res.success) {
        this.loadExpenses();
        if (window.POS && typeof POS.showToast === 'function') {
          POS.showToast('Expense approved.', 'success');
        }
      }
    } catch (err) {
      alert(err.message || 'Failed to approve expense.');
    }
  },

  promptReject(id) {
    const reason = prompt('Please enter the reason for rejecting this expense:');
    if (reason === null) return; // Cancelled
    if (!reason.trim()) {
      alert('A rejection reason is required.');
      return;
    }
    this.reject(id, reason.trim());
  },

  async reject(id, reason) {
    try {
      const res = await API.rejectExpense(id, reason);
      if (res && res.success) {
        this.loadExpenses();
        if (window.POS && typeof POS.showToast === 'function') {
          POS.showToast('Expense rejected.', 'info');
        }
      }
    } catch (err) {
      alert(err.message || 'Failed to reject expense.');
    }
  }
};

