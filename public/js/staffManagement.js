/**
 * Staff Management Controller (Admin Only)
 *
 * Implements:
 * - Staff directory listing.
 * - Account creation modal with role assignment and PIN.
 * - Quick PIN reset.
 * - Account activation/deactivation toggles.
 * - Staff activity inspection (billing metrics & operations).
 */

window.StaffManagement = {
  staffList: [],

  async init() {
    this.bindEvents();
    await this.loadStaff();
  },

  bindEvents() {
    const addBtn = document.getElementById('add-staff-btn');
    if (addBtn) {
      addBtn.addEventListener('click', () => this.openAddModal());
    }

    const form = document.getElementById('staff-create-form');
    if (form) {
      form.addEventListener('submit', (e) => {
        e.preventDefault();
        this.submitCreateStaff();
      });
    }
  },

  async loadStaff() {
    try {
      const res = await API.listStaffUsers();
      if (res && res.data) {
        this.staffList = res.data;
        this.renderTable(res.data);
      }
    } catch (err) {
      console.error('Error loading staff list:', err);
    }
  },

  renderTable(list) {
    const tbody = document.getElementById('staff-table-tbody');
    if (!tbody) return;

    if (!list || list.length === 0) {
      tbody.innerHTML = `<tr><td colspan="6" class="text-center py-8 text-slate-400">No staff accounts found</td></tr>`;
      return;
    }

    tbody.innerHTML = list.map(s => {
      const isActive = s.is_active;
      const statusBadge = isActive
        ? `<span class="badge bg-emerald-50 dark:bg-emerald-950/40 text-emerald-600 dark:text-emerald-400 border border-emerald-300 dark:border-emerald-800 text-xs px-2 py-0.5 rounded font-bold">Active</span>`
        : `<span class="badge bg-slate-100 dark:bg-slate-800 text-slate-500 border border-slate-300 dark:border-slate-700 text-xs px-2 py-0.5 rounded font-bold">Inactive</span>`;

      let roleBadge = `<span class="px-2 py-0.5 text-xs font-bold rounded bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300">${s.role}</span>`;
      if (s.role === 'ADMIN') {
        roleBadge = `<span class="px-2 py-0.5 text-xs font-bold rounded bg-blue-50 dark:bg-blue-950/40 text-blue-600 dark:text-blue-400 border border-blue-200 dark:border-blue-800">ADMIN</span>`;
      }

      return `
        <tr class="hover:bg-slate-50 dark:hover:bg-slate-800/50 transition-colors border-b border-slate-100 dark:border-slate-800">
          <td class="font-mono text-xs text-slate-500">#${s.id}</td>
          <td>
            <div class="font-bold text-slate-800 dark:text-slate-100">${s.name}</div>
            <div class="font-mono text-xs text-slate-500">@${s.username}</div>
          </td>
          <td>${roleBadge}</td>
          <td>${statusBadge}</td>
          <td class="text-xs text-slate-500">${new Date(s.created_at).toLocaleDateString('en-IN')}</td>
          <td>
            <div class="flex items-center gap-1.5">
              <button class="btn btn-secondary py-1 px-2 text-xs" onclick="StaffManagement.openResetPin(${s.id}, '${s.username}')" title="Reset PIN">
                <i class="fa-solid fa-key mr-1 text-amber-500"></i> Reset PIN
              </button>
              <button class="btn btn-secondary py-1 px-2 text-xs" onclick="StaffManagement.toggleActive(${s.id}, ${!isActive})" title="Toggle Active">
                <i class="fa-solid fa-power-off mr-1 ${isActive ? 'text-rose-500' : 'text-emerald-500'}"></i> ${isActive ? 'Deactivate' : 'Activate'}
              </button>
              <button class="btn btn-secondary py-1 px-2 text-xs" onclick="StaffManagement.viewActivity(${s.id})" title="Activity Audit">
                <i class="fa-solid fa-chart-line mr-1 text-blue-500"></i> Activity
              </button>
            </div>
          </td>
        </tr>
      `;
    }).join('');
  },

  openAddModal() {
    const modal = document.getElementById('staff-add-modal');
    if (modal) modal.classList.remove('hidden');
    const userField = document.getElementById('staff-add-username');
    if (userField) {
      userField.value = '';
      setTimeout(() => userField.focus(), 100);
    }
  },

  closeAddModal() {
    const modal = document.getElementById('staff-add-modal');
    if (modal) modal.classList.add('hidden');
  },

  async submitCreateStaff() {
    const username = document.getElementById('staff-add-username')?.value;
    const name = document.getElementById('staff-add-name')?.value;
    const role = document.getElementById('staff-add-role')?.value || 'STAFF';
    const pin = document.getElementById('staff-add-pin')?.value;

    if (!username || !name || !pin || pin.length < 4) {
      alert('Please fill out all fields. PIN must be at least 4 digits.');
      return;
    }

    try {
      const res = await API.createStaffUser({ username, name, role, pin });
      if (res && res.success) {
        this.closeAddModal();
        this.loadStaff();
        if (window.POS && typeof POS.showToast === 'function') {
          POS.showToast(`Staff member @${username} created successfully.`, 'success');
        }
      }
    } catch (err) {
      alert(err.message || 'Failed to create staff account.');
    }
  },

  async toggleActive(id, newStatus) {
    if (!confirm(`${newStatus ? 'Activate' : 'Deactivate'} this staff member?`)) return;
    try {
      const res = await API.updateStaffUser(id, { is_active: newStatus });
      if (res && res.success) {
        this.loadStaff();
      }
    } catch (err) {
      alert(err.message || 'Failed to update staff status.');
    }
  },

  async openResetPin(id, username) {
    const newPin = prompt(`Enter new 4-digit PIN for @${username}:`);
    if (!newPin) return;
    if (newPin.trim().length < 4) {
      alert('PIN must be at least 4 digits.');
      return;
    }

    try {
      const res = await API.resetStaffPin(id, newPin.trim());
      if (res && res.success) {
        alert(`PIN for @${username} was reset successfully.`);
      }
    } catch (err) {
      alert(err.message || 'Failed to reset PIN.');
    }
  },

  async viewActivity(id) {
    try {
      const res = await API.getStaffActivity(id);
      if (res && res.data) {
        const d = res.data;
        const msg = `
Staff: ${d.staff.name} (@${d.staff.username})
Role: ${d.staff.role}
Status: ${d.staff.is_active ? 'Active' : 'Inactive'}

Total Invoices Handled: ${d.metrics.total_invoices_handled}
Total Billed Amount: ₹${(d.metrics.total_billed_rupees || 0).toLocaleString('en-IN', { minimumFractionDigits: 2 })}
        `.trim();
        alert(msg);
      }
    } catch (err) {
      alert(err.message || 'Failed to load staff activity.');
    }
  }
};

