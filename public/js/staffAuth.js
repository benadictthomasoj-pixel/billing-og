/**
 * Staff Terminal Authentication & Role Switching Manager
 *
 * Implements:
 * - Two distinct role-based portals: ADMIN PORTAL vs STAFF PORTAL.
 * - Dynamic sidebar navigation visibility according to authenticated permissions.
 * - Bootstrap Admin PIN (2307) detection and forced PIN change workflow.
 * - Individual staff account authentication.
 */

const StaffAuthModal = {
  activeStaff: null,

  async init() {
    this.bindEvents();

    // Attempt to verify or bootstrap local staff terminal session
    try {
      const staff = await API.initStaffSession();
      if (staff) {
        this.activeStaff = staff;
        this.updateTopbar(staff);
        this.updateRolePortal(staff);
      } else {
        this.open('Terminal Locked — Enter staff PIN to begin');
      }
    } catch (e) {
      this.open('Terminal Locked — Enter staff PIN to begin');
    }
  },

  bindEvents() {
    const input = document.getElementById('staff-pin-input');
    if (input) {
      input.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') {
          e.preventDefault();
          this.submit();
        }
      });
    }

    // Close on backdrop click only if user is already logged in
    const modal = document.getElementById('staff-login-modal');
    if (modal) {
      modal.addEventListener('click', (e) => {
        if (e.target === modal && API.getStaffToken()) {
          this.close();
        }
      });
    }

    // Bind change pin form
    const changePinForm = document.getElementById('force-change-pin-form');
    if (changePinForm) {
      changePinForm.addEventListener('submit', (e) => {
        e.preventDefault();
        this.submitChangePin();
      });
    }
  },

  updateTopbar(staff) {
    if (!staff) staff = API.getCurrentStaff();
    if (!staff) return;

    this.activeStaff = staff;
    const nameEl = document.getElementById('topbar-staff-name');
    const roleEl = document.getElementById('topbar-staff-role');
    const avatarEl = document.getElementById('topbar-staff-avatar');

    if (nameEl) nameEl.textContent = staff.name || staff.username || 'Staff';
    if (roleEl) {
      roleEl.textContent = staff.role || 'STAFF';
      // Style role badge color
      if (staff.role === 'ADMIN') {
        roleEl.className = 'text-[9px] text-blue-600 dark:text-blue-400 font-bold uppercase tracking-wider bg-blue-50 dark:bg-blue-950/40 px-1.5 py-0.5 rounded border border-blue-200 dark:border-blue-800';
      } else if (staff.role === 'STORE_MANAGER') {
        roleEl.className = 'text-[9px] text-indigo-600 dark:text-indigo-400 font-bold uppercase tracking-wider bg-indigo-50 dark:bg-indigo-950/40 px-1.5 py-0.5 rounded border border-indigo-200 dark:border-indigo-800';
      } else {
        roleEl.className = 'text-[9px] text-emerald-600 dark:text-emerald-400 font-bold uppercase tracking-wider bg-emerald-50 dark:bg-emerald-950/40 px-1.5 py-0.5 rounded border border-emerald-200 dark:border-emerald-800';
      }
    }

    if (avatarEl) {
      const initials = (staff.name || staff.username || 'ST')
        .split(' ')
        .map(n => n[0])
        .slice(0, 2)
        .join('')
        .toUpperCase();
      avatarEl.textContent = initials || 'ST';
    }
  },

  updateRolePortal(staff) {
    if (!staff) staff = API.getCurrentStaff();
    if (!staff) return;

    const isAdmin = staff.role === 'ADMIN' || staff.role === 'STORE_MANAGER';
    document.body.dataset.staffRole = staff.role;

    // Show/hide all admin-restricted elements across the UI
    document.querySelectorAll('[data-role="admin"]').forEach(el => {
      if (isAdmin) {
        el.classList.remove('hidden');
      } else {
        el.classList.add('hidden');
      }
    });

    // Show/hide sidebar navigation items
    document.querySelectorAll('.nav-item').forEach(item => {
      const tab = item.dataset.tab;
      const roleReq = item.dataset.role;

      if (roleReq === 'admin' || tab === 'profit-loss' || tab === 'staff-management' || tab === 'settings' || tab === 'payouts') {
        if (isAdmin) {
          item.classList.remove('hidden');
        } else {
          item.classList.add('hidden');
        }
      }
    });

    // If staff is not admin and is currently on an admin tab, redirect to pos or dashboard
    if (!isAdmin && window.App) {
      const adminTabs = ['profit-loss', 'staff-management', 'settings', 'payouts'];
      if (adminTabs.includes(window.App.currentTab)) {
        window.App.switchTab('pos');
      }
    }

    // Refresh dashboard if currently open to switch between Admin and Staff dashboards
    if (window.Dashboard && window.App && window.App.currentTab === 'dashboard') {
      window.Dashboard.loadStats();
    }

    // Check if mandatory PIN change is required (e.g. temporary bootstrap PIN 2307)
    if (staff.must_change_pin) {
      this.openChangePinModal('Initial Setup: Please change your temporary PIN (2307) to a permanent secure PIN.');
    }
  },

  open(message = '') {
    const modal = document.getElementById('staff-login-modal');
    if (!modal) return;

    const subtitleEl = document.getElementById('staff-modal-subtitle');
    if (subtitleEl && message) {
      subtitleEl.textContent = message;
    }

    const errorEl = document.getElementById('staff-login-error');
    if (errorEl) errorEl.classList.add('hidden');

    const pinInput = document.getElementById('staff-pin-input');
    if (pinInput) {
      pinInput.value = '';
      setTimeout(() => pinInput.focus(), 150);
    }

    // If no token exists at all, hide Cancel button (must login to use terminal)
    const cancelBtn = document.getElementById('staff-modal-cancel-btn');
    if (cancelBtn) {
      if (!API.getStaffToken()) {
        cancelBtn.classList.add('hidden');
      } else {
        cancelBtn.classList.remove('hidden');
      }
    }

    modal.classList.remove('hidden');
  },

  close() {
    if (!API.getStaffToken()) return;
    const modal = document.getElementById('staff-login-modal');
    if (modal) modal.classList.add('hidden');
  },

  quickLogin(pin) {
    const pinInput = document.getElementById('staff-pin-input');
    if (pinInput) pinInput.value = pin;
    this.submit();
  },

  async submit() {
    const pinInput = document.getElementById('staff-pin-input');
    const pin = (pinInput?.value || '').trim();
    const errorEl = document.getElementById('staff-login-error');
    const errorTextEl = document.getElementById('staff-login-error-text');
    const submitBtn = document.getElementById('staff-modal-submit-btn');

    if (!pin) {
      if (errorEl) {
        if (errorTextEl) errorTextEl.textContent = 'Please enter a PIN or password.';
        errorEl.classList.remove('hidden');
      }
      return;
    }

    if (submitBtn) {
      submitBtn.disabled = true;
      submitBtn.innerHTML = '<i class="fa-solid fa-spinner fa-spin mr-1.5"></i> Authenticating...';
    }

    try {
      const res = await API.loginStaff('', pin);
      if (res && res.success && res.staff) {
        this.activeStaff = res.staff;
        this.updateTopbar(res.staff);
        this.updateRolePortal(res.staff);
        this.close();

        // Refresh views
        if (window.App && typeof window.App.refreshCurrentView === 'function') {
          window.App.refreshCurrentView();
        }
        if (window.Dashboard && typeof window.Dashboard.loadStats === 'function') {
          window.Dashboard.loadStats();
        }

        if (window.POS && typeof window.POS.showToast === 'function') {
          POS.showToast(`Terminal unlocked as ${res.staff.name} (${res.staff.role})`, 'success');
        }
      }
    } catch (err) {
      if (errorEl) {
        if (errorTextEl) {
          errorTextEl.textContent = err.message || 'Invalid PIN or credentials. Please try again.';
        }
        errorEl.classList.remove('hidden');
      }
      if (pinInput) {
        pinInput.value = '';
        pinInput.focus();
      }
    } finally {
      if (submitBtn) {
        submitBtn.disabled = false;
        submitBtn.innerHTML = '<i class="fa-solid fa-unlock mr-1.5"></i> Unlock Terminal';
      }
    }
  },

  openChangePinModal(message = '') {
    const modal = document.getElementById('force-change-pin-modal');
    if (!modal) return;
    const msgEl = document.getElementById('change-pin-subtitle');
    if (msgEl && message) msgEl.textContent = message;
    modal.classList.remove('hidden');
  },

  closeChangePinModal() {
    const modal = document.getElementById('force-change-pin-modal');
    if (modal) modal.classList.add('hidden');
  },

  async submitChangePin() {
    const currentPin = document.getElementById('change-pin-current')?.value;
    const newPin = document.getElementById('change-pin-new')?.value;
    const confirmPin = document.getElementById('change-pin-confirm')?.value;
    const errorEl = document.getElementById('change-pin-error');

    if (!newPin || newPin.length < 4) {
      if (errorEl) {
        errorEl.textContent = 'New PIN must be at least 4 digits.';
        errorEl.classList.remove('hidden');
      }
      return;
    }

    if (newPin !== confirmPin) {
      if (errorEl) {
        errorEl.textContent = 'New PIN and confirmation PIN do not match.';
        errorEl.classList.remove('hidden');
      }
      return;
    }

    try {
      const res = await API.changeStaffPin(currentPin, newPin);
      if (res && res.success) {
        alert('PIN updated successfully.');
        this.closeChangePinModal();
        if (this.activeStaff) {
          this.activeStaff.must_change_pin = false;
        }
      }
    } catch (err) {
      if (errorEl) {
        errorEl.textContent = err.message || 'Failed to update PIN.';
        errorEl.classList.remove('hidden');
      }
    }
  },

  logout() {
    API.clearStaffToken();
    this.activeStaff = null;
    this.open('Session terminated. Enter PIN to unlock terminal.');
  }
};

window.StaffAuthModal = StaffAuthModal;
