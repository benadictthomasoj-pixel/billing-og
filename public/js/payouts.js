/**
 * POS Admin Payouts & Bank Withdrawal Requests Manager
 */

const Payouts = {
  currentFilter: 'PENDING',
  payouts: [],

  init() {
    this.bindEvents();
    const staff = API.getCurrentStaff();
    if (staff && (staff.role === 'ADMIN' || staff.role === 'STORE_MANAGER')) {
      if (window.App && window.App.currentTab === 'payouts') {
        this.loadPayouts();
      }
    }
  },

  bindEvents() {
    const filterSelect = document.getElementById('payouts-status-filter');
    if (filterSelect) {
      filterSelect.addEventListener('change', (e) => {
        this.currentFilter = e.target.value;
        this.loadPayouts();
      });
    }

    const refreshBtn = document.getElementById('btn-refresh-payouts');
    if (refreshBtn) {
      refreshBtn.addEventListener('click', () => {
        this.loadPayouts();
      });
    }
  },

  async loadPayouts() {
    const staff = API.getCurrentStaff();
    if (!staff || (staff.role !== 'ADMIN' && staff.role !== 'STORE_MANAGER')) {
      const tbody = document.getElementById('payouts-table-tbody');
      if (tbody) {
        tbody.innerHTML = `<tr><td colspan="9" style="text-align: center; padding: 40px; color: #ef4444; font-weight: 600;">
          <i class="fa-solid fa-lock text-2xl mb-2 block"></i>
          Access Restricted: Payouts and withdrawal management require Store Manager or Admin privileges.
        </td></tr>`;
      }
      return;
    }

    try {
      const res = await API.getPayouts(this.currentFilter === 'ALL' ? '' : this.currentFilter);
      this.payouts = Array.isArray(res) ? res : (res.payouts || []);

      // Update KPI Badges
      const pendingCountEl = document.getElementById('payouts-pending-count');
      const pendingAmtEl = document.getElementById('payouts-pending-amount');
      const totalCountEl = document.getElementById('payouts-total-count');

      const pending = this.payouts.filter(p => p.status === 'PENDING');
      const pendingCount = res.pending_count !== undefined ? res.pending_count : pending.length;
      const totalPendingAmount = res.total_pending_transfer !== undefined ? res.total_pending_transfer : pending.reduce((sum, p) => {
        const amt = Number(p.net_transfer_amount) || 0;
        return sum + (amt > 100 && Number.isInteger(amt) ? amt / 100 : amt);
      }, 0);
      const totalCount = res.count !== undefined ? res.count : this.payouts.length;

      if (pendingCountEl) pendingCountEl.textContent = pendingCount;
      if (pendingAmtEl) pendingAmtEl.textContent = `₹${totalPendingAmount.toFixed(2)}`;
      if (totalCountEl) totalCountEl.textContent = `${totalCount} Requests`;

      this.renderTable(this.payouts);
    } catch (err) {
      POS.showToast('Failed to load payout requests', 'error');
    }
  },

  renderTable(payouts) {
    const tbody = document.getElementById('payouts-table-tbody');
    if (!tbody) return;

    if (payouts.length === 0) {
      tbody.innerHTML = `
        <tr>
          <td colspan="9" style="text-align: center; padding: 40px; color: #64748b;">
            <i class="fa-solid fa-circle-check text-emerald-400 text-3xl mb-2 block"></i>
            No ${this.currentFilter.toLowerCase()} withdrawal requests found
          </td>
        </tr>
      `;
      return;
    }

    tbody.innerHTML = payouts.map((p, idx) => {
      const isPending = p.status === 'PENDING';
      const isCompleted = p.status === 'COMPLETED';

      const reqAmt = Number(p.requested_amount) > 100 && Number.isInteger(p.requested_amount) ? p.requested_amount / 100 : Number(p.requested_amount || 0);
      const feeAmt = Number(p.service_fee) > 100 && Number.isInteger(p.service_fee) ? p.service_fee / 100 : Number(p.service_fee || 0);
      const netAmt = Number(p.net_transfer_amount) > 100 && Number.isInteger(p.net_transfer_amount) ? p.net_transfer_amount / 100 : Number(p.net_transfer_amount || 0);

      let statusBadge = '';
      if (isPending) {
        statusBadge = `<span class="badge-offline" style="background: rgba(245, 158, 11, 0.15); color: #fbbf24; border-color: rgba(245, 158, 11, 0.4);"><i class="fa-solid fa-clock mr-1"></i> PENDING</span>`;
      } else if (isCompleted) {
        statusBadge = `<span class="badge-offline" style="background: rgba(16, 185, 129, 0.15); color: #34d399; border-color: rgba(16, 185, 129, 0.4);"><i class="fa-solid fa-check mr-1"></i> PAID</span>`;
      } else {
        statusBadge = `<span class="badge-offline" style="background: rgba(239, 68, 68, 0.15); color: #f87171; border-color: rgba(239, 68, 68, 0.4);"><i class="fa-solid fa-xmark mr-1"></i> REJECTED</span>`;
      }

      return `
        <tr class="hover:bg-slate-50 dark:hover:bg-slate-800/50 transition-colors">
          <td class="text-slate-500 dark:text-slate-400 text-xs">#${p.id}</td>
          <td>
            <div class="font-semibold text-slate-800 dark:text-slate-100">${p.customer_name}</div>
            <small class="mono text-slate-500 dark:text-slate-400 text-xs">${p.customer_mobile}</small>
          </td>
          <td>
            <div class="flex items-center gap-1.5">
              <span class="badge-offline bg-blue-50 dark:bg-blue-900/40 text-blue-700 dark:text-blue-300 border-blue-200 dark:border-blue-700 font-mono font-bold text-xs">
                <i class="fa-solid fa-mobile-screen"></i> ${p.payout_address}
              </span>
              <button class="btn btn-secondary py-0.5 px-1.5 text-[10px]" onclick="navigator.clipboard.writeText('${p.payout_address}'); POS.showToast('UPI ID copied!', 'success');" title="Copy UPI ID">
                <i class="fa-regular fa-copy"></i>
              </button>
            </div>
          </td>
          <td class="mono font-semibold text-slate-700 dark:text-slate-300">₹${reqAmt.toFixed(2)}</td>
          <td class="mono font-semibold text-amber-600 dark:text-amber-400">₹${feeAmt.toFixed(2)}</td>
          <td class="mono font-extrabold text-base text-emerald-600 dark:text-emerald-400">₹${netAmt.toFixed(2)}</td>
          <td>${statusBadge}</td>
          <td class="text-slate-500 dark:text-slate-400 text-xs">${new Date(p.created_at).toLocaleString('en-IN')}</td>
          <td>
            ${isPending ? `
              <div class="flex gap-1.5">
                <button class="btn btn-success py-1.5 px-3 text-xs" onclick="Payouts.markAsPaid(${p.id}, '${(p.customer_name || '').replace(/'/g, "\\'")}', ${p.net_transfer_amount})">
                  <i class="fa-solid fa-check"></i> Mark as Paid
                </button>
                <button class="btn btn-danger py-1.5 px-2 text-xs" onclick="Payouts.rejectPayout(${p.id})" title="Reject & Refund">
                  <i class="fa-solid fa-xmark"></i>
                </button>
              </div>
            ` : `
              <small class="mono text-slate-500 dark:text-slate-400 text-[10px]">
                ${p.transaction_ref || 'PROCESSED'}
              </small>
            `}
          </td>
        </tr>
      `;
    }).join('');
  },

  async markAsPaid(payoutId, customerName, amount) {
    const ref = prompt(`Enter UPI Reference / UTR Number for payout #${payoutId} (₹${amount.toFixed(2)} to ${customerName}):`, `UPI-${Date.now().toString().slice(-6)}`);
    if (ref === null) return; // User cancelled

    try {
      const res = await API.completePayout(payoutId, ref);
      POS.showToast(res.message || 'Payout marked as COMPLETED!', 'success');
      this.loadPayouts();
      // Also refresh dashboard & reports
      if (window.App) window.App.refreshAllData();
    } catch (err) {
      POS.showToast(err.message || 'Failed to complete payout', 'error');
    }
  },

  async rejectPayout(payoutId) {
    const reason = prompt(`Reason for rejecting payout #${payoutId} (Amount will be refunded to customer wallet):`, 'Incorrect UPI ID / Verification failed');
    if (reason === null) return;

    try {
      const res = await API.rejectPayout(payoutId, reason);
      POS.showToast(res.message || 'Payout rejected and refunded', 'info');
      this.loadPayouts();
      if (window.App) window.App.refreshAllData();
    } catch (err) {
      POS.showToast(err.message || 'Failed to reject payout', 'error');
    }
  }
};
