/**
 * Staff Terminal Authentication & Role Switching Manager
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
      } else {
        // In production with custom passwords, open PIN modal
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
        roleEl.className = 'text-[9px] text-blue-600 dark:text-blue-400 font-bold uppercase tracking-wider';
      } else if (staff.role === 'STORE_MANAGER') {
        roleEl.className = 'text-[9px] text-indigo-600 dark:text-indigo-400 font-bold uppercase tracking-wider';
      } else {
        roleEl.className = 'text-[9px] text-emerald-600 dark:text-emerald-400 font-bold uppercase tracking-wider';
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
    // If not authenticated, cannot close
    if (!API.getStaffToken()) {
      return;
    }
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
      const res = await API.loginStaff('staff', pin);
      if (res && res.success && res.staff) {
        this.activeStaff = res.staff;
        this.updateTopbar(res.staff);
        this.close();

        // Refresh currently active tab and preload data
        if (window.App && typeof window.App.refreshCurrentView === 'function') {
          window.App.refreshCurrentView();
        }
        if (window.Inventory && typeof window.Inventory.loadProducts === 'function') {
          window.Inventory.loadProducts();
        }
        if (window.Customers && typeof window.Customers.loadCustomers === 'function') {
          window.Customers.loadCustomers();
        }

        if (window.POS && typeof window.POS.showToast === 'function') {
          window.POS.showToast(`Terminal unlocked as ${res.staff.name} (${res.staff.role})`, 'success');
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

  logout() {
    API.clearStaffToken();
    this.activeStaff = null;
    this.open('Session terminated. Enter PIN to unlock terminal.');
  }
};

window.StaffAuthModal = StaffAuthModal;

