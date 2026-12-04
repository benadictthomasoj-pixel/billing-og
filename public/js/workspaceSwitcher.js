/**
 * ONAM Workspace Switcher & Common Staff Portal Manager
 *
 * Implements:
 * 1. Top-Right Profile Dropdown with EXACTLY TWO options:
 *    - ONAM Admin (Full administrative workspace - requires Admin password)
 *    - ONAM Staff (Common staff operational workspace - switches directly without Admin password)
 * 2. Active Workspace Indicator beside the selected option.
 * 3. Dedicated Admin Password Authentication Dialog.
 * 4. Common Staff Portal used by all staff members:
 *    - 10 Permitted Staff Modules:
 *      1. Dashboard
 *      2. Billing (POS)
 *      3. Inventory (zero cost prices / margins)
 *      4. Customers
 *      5. Sales History
 *      6. Sales Reports (zero profit / margins)
 *      7. Expenses (pending staff submissions)
 *      8. Khata (customer dues collection)
 *      9. Cash Closing (shift opening & closing reconciliation)
 *      10. My Activity (personal accountability ledger)
 * 5. Strict Financial Privacy: zero gross/net profit, zero margins, zero COGS exposed to staff.
 */

window.WorkspaceSwitcher = {
  currentWorkspace: 'STAFF', // Default workspace is STAFF portal

  async init() {
    this.bindEvents();

    // Default to STAFF portal automatically when application is opened
    // Respect explicit ADMIN session only if active during current session
    const sessionWs = sessionStorage.getItem('onam_workspace');
    if (sessionWs === 'ADMIN') {
      this.currentWorkspace = 'ADMIN';
    } else {
      this.currentWorkspace = 'STAFF';
    }

    this.applyWorkspace(this.currentWorkspace, false);
  },

  bindEvents() {
    // Close dropdown on click outside
    document.addEventListener('click', (e) => {
      const dropdown = document.getElementById('workspace-dropdown-menu');
      const btn = document.getElementById('topbar-staff-btn');
      if (dropdown && !dropdown.classList.contains('hidden')) {
        if (!dropdown.contains(e.target) && !btn.contains(e.target)) {
          this.closeDropdown();
        }
      }
    });

    // Close admin auth modal on backdrop click
    const authModal = document.getElementById('admin-auth-modal');
    if (authModal) {
      authModal.addEventListener('click', (e) => {
        if (e.target === authModal) {
          this.closeAdminAuthModal();
        }
      });
    }

    // Escape key closes dropdown and modal
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') {
        this.closeDropdown();
        this.closeAdminAuthModal();
      }
    });

    // Bind Admin Password Form Enter Key
    const passInput = document.getElementById('admin-auth-password-input');
    if (passInput) {
      passInput.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') {
          e.preventDefault();
          this.submitAdminAuth();
        }
      });
    }
  },

  toggleDropdown(event) {
    if (event) event.stopPropagation();
    const dropdown = document.getElementById('workspace-dropdown-menu');
    const arrow = document.getElementById('topbar-dropdown-arrow');
    if (!dropdown) return;

    const isHidden = dropdown.classList.contains('hidden');
    if (isHidden) {
      this.updateDropdownIndicators();
      dropdown.classList.remove('hidden');
      if (arrow) arrow.style.transform = 'rotate(180deg)';
    } else {
      dropdown.classList.add('hidden');
      if (arrow) arrow.style.transform = 'rotate(0deg)';
    }
  },

  closeDropdown() {
    const dropdown = document.getElementById('workspace-dropdown-menu');
    const arrow = document.getElementById('topbar-dropdown-arrow');
    if (dropdown) dropdown.classList.add('hidden');
    if (arrow) arrow.style.transform = 'rotate(0deg)';
  },

  updateDropdownIndicators() {
    const adminActiveBadge = document.getElementById('workspace-active-badge-admin');
    const staffActiveBadge = document.getElementById('workspace-active-badge-staff');
    const adminBtn = document.getElementById('workspace-opt-admin');
    const staffBtn = document.getElementById('workspace-opt-staff');

    if (this.currentWorkspace === 'ADMIN') {
      if (adminActiveBadge) adminActiveBadge.classList.remove('hidden');
      if (staffActiveBadge) staffActiveBadge.classList.add('hidden');
      if (adminBtn) adminBtn.classList.add('bg-blue-50/50', 'dark:bg-slate-800/80');
      if (staffBtn) staffBtn.classList.remove('bg-emerald-50/50', 'dark:bg-slate-800/80');
    } else {
      if (adminActiveBadge) adminActiveBadge.classList.add('hidden');
      if (staffActiveBadge) staffActiveBadge.classList.remove('hidden');
      if (adminBtn) adminBtn.classList.remove('bg-blue-50/50', 'dark:bg-slate-800/80');
      if (staffBtn) staffBtn.classList.add('bg-emerald-50/50', 'dark:bg-slate-800/80');
    }
  },

  selectWorkspace(target) {
    if (target === this.currentWorkspace) {
      this.closeDropdown();
      return;
    }

    if (target === 'ADMIN') {
      // Require Admin password verification
      this.closeDropdown();
      this.openAdminAuthModal();
    } else if (target === 'STAFF') {
      // Open common Staff Portal directly WITHOUT requesting Admin password
      this.closeDropdown();
      this.applyWorkspace('STAFF', true);
    }
  },

  openAdminAuthModal() {
    const modal = document.getElementById('admin-auth-modal');
    const input = document.getElementById('admin-auth-password-input');
    const errorEl = document.getElementById('admin-auth-error');
    if (!modal) return;

    if (errorEl) errorEl.classList.add('hidden');
    if (input) {
      input.value = '';
      setTimeout(() => input.focus(), 150);
    }
    modal.classList.remove('hidden');
    modal.classList.add('show');
    modal.style.display = 'flex';
  },

  closeAdminAuthModal() {
    const modal = document.getElementById('admin-auth-modal');
    if (modal) {
      modal.classList.add('hidden');
      modal.classList.remove('show');
      modal.style.display = 'none';
    }
  },

  quickUnlock(pin) {
    const input = document.getElementById('admin-auth-password-input');
    if (input) input.value = pin;
    this.submitAdminAuth();
  },

  async submitAdminAuth() {
    const input = document.getElementById('admin-auth-password-input');
    const errorEl = document.getElementById('admin-auth-error');
    const errorTextEl = document.getElementById('admin-auth-error-text');
    const submitBtn = document.getElementById('admin-auth-submit-btn');

    const password = (input?.value || '').trim();
    if (!password) {
      if (errorEl && errorTextEl) {
        errorTextEl.textContent = 'Please enter Admin password or PIN.';
        errorEl.classList.remove('hidden');
      }
      return;
    }

    if (submitBtn) {
      submitBtn.disabled = true;
      submitBtn.innerHTML = '<i class="fa-solid fa-spinner fa-spin mr-1.5"></i> Verifying...';
    }

    try {
      // Verify against secure backend authentication (try admin username first, then fallback to PIN-only)
      let res;
      try {
        res = await API.loginStaff('admin', password);
      } catch (err1) {
        try {
          res = await API.loginStaff('', password);
        } catch (err2) {
          res = await API.loginStaff('admin', password, 'ADMIN');
        }
      }

      if (res && res.success && res.staff) {
        // Ensure role is admin or manager
        if (res.staff.role !== 'ADMIN' && res.staff.role !== 'STORE_MANAGER') {
          throw new Error('Supplied credentials do not have administrator permissions.');
        }

        this.closeAdminAuthModal();
        this.applyWorkspace('ADMIN', true);

        if (window.POS && typeof window.POS.showToast === 'function') {
          POS.showToast('Switched to Admin Portal', 'success');
        }
      } else {
        throw new Error('Invalid Admin password or PIN.');
      }
    } catch (err) {
      if (errorEl && errorTextEl) {
        errorTextEl.textContent = err.message || 'Incorrect Admin password. Access denied.';
        errorEl.classList.remove('hidden');
      }
      if (input) {
        input.value = '';
        input.focus();
      }
    } finally {
      if (submitBtn) {
        submitBtn.disabled = false;
        submitBtn.innerHTML = '<i class="fa-solid fa-shield-halved mr-1.5"></i> Unlock ONAM Admin';
      }
    }
  },

  applyWorkspace(workspace, showToastNotification = true) {
    this.currentWorkspace = workspace;
    sessionStorage.setItem('onam_workspace', workspace);
    localStorage.setItem('onam_workspace', workspace);
    document.body.dataset.workspace = workspace;

    // Update Topbar Profile appearance
    this.updateTopbar();
    this.updateDropdownIndicators();

    // Adjust Sidebar Navigation
    this.updateSidebar();

    // Protect Admin-only tabs on frontend router
    const adminTabs = ['profit-loss', 'staff-management', 'settings', 'payouts', 'accounting'];
    if (workspace === 'STAFF' && window.App && adminTabs.includes(window.App.currentTab)) {
      window.App.switchTab('dashboard');
    }

    // Protect Staff-only operational tabs (Billing POS) from Admin
    const staffOnlyTabs = ['pos', 'billing'];
    if (workspace === 'ADMIN' && window.App && staffOnlyTabs.includes(window.App.currentTab)) {
      window.App.switchTab('dashboard');
    }

    // Refresh active view
    if (window.App && typeof window.App.refreshCurrentView === 'function') {
      window.App.refreshCurrentView();
    }

    // Explicitly reload inventory and expenses to ensure role permissions apply instantly
    if (window.App && window.App.currentTab === 'inventory' && window.Inventory) {
      window.Inventory.loadProducts();
    }
    if (window.App && window.App.currentTab === 'expenses' && window.Expenses) {
      window.Expenses.loadExpenses();
    }

    if (showToastNotification && window.POS && typeof window.POS.showToast === 'function') {
      if (workspace === 'STAFF') {
        POS.showToast('Switched to Staff Portal', 'info');
      }
    }
  },

  updateTopbar() {
    const avatarEl = document.getElementById('topbar-staff-avatar');
    const nameEl = document.getElementById('topbar-staff-name');
    const roleEl = document.getElementById('topbar-staff-role');

    if (this.currentWorkspace === 'ADMIN') {
      if (avatarEl) {
        avatarEl.textContent = 'AD';
        avatarEl.className = 'w-7 h-7 rounded-full bg-blue-50 dark:bg-slate-800 border border-blue-200 dark:border-slate-700 flex items-center justify-center font-bold text-xs text-blue-600 dark:text-blue-400';
      }
      if (nameEl) nameEl.textContent = 'Admin';
      if (roleEl) {
        roleEl.textContent = 'ADMIN';
        roleEl.className = 'text-[9px] text-blue-600 dark:text-blue-400 font-bold uppercase tracking-wider bg-blue-50 dark:bg-blue-950/40 px-1.5 py-0.5 rounded border border-blue-200 dark:border-blue-800';
      }
    } else {
      if (avatarEl) {
        avatarEl.textContent = 'ST';
        avatarEl.className = 'w-7 h-7 rounded-full bg-emerald-50 dark:bg-slate-800 border border-emerald-200 dark:border-slate-700 flex items-center justify-center font-bold text-xs text-emerald-600 dark:text-emerald-400';
      }
      if (nameEl) nameEl.textContent = 'Staff Portal';
      if (roleEl) {
        roleEl.textContent = 'STAFF';
        roleEl.className = 'text-[9px] text-emerald-600 dark:text-emerald-400 font-bold uppercase tracking-wider bg-emerald-50 dark:bg-emerald-950/40 px-1.5 py-0.5 rounded border border-emerald-200 dark:border-emerald-800';
      }
    }
  },

  updateSidebar() {
    const isAdmin = this.currentWorkspace === 'ADMIN';

    // Update visibility of sidebar nav-items
    document.querySelectorAll('.nav-item').forEach(item => {
      const tab = item.dataset.tab;

      if (isAdmin) {
        // ADMIN SIDEBAR:
        // Shows permitted admin areas including secure Inventory management
        const adminAllowedTabs = [
          'dashboard', 'inventory', 'accounting', 'customers', 'sales-history', 'sales-reports', 'reports',
          'expenses', 'cash-closing', 'profit-loss', 'staff-management', 'settings'
        ];

        if (adminAllowedTabs.includes(tab)) {
          item.classList.remove('hidden');
        } else {
          item.classList.add('hidden');
        }
      } else {
        // STAFF SIDEBAR:
        // Must show EXACTLY the 10 permitted modules:
        // 1. Dashboard, 2. Billing (POS), 3. Inventory, 4. Customers, 5. Sales History,
        // 6. Sales Reports, 7. Expenses, 8. Khata, 9. Cash Closing, 10. My Activity
        const staffAllowedTabs = [
          'dashboard', 'pos', 'inventory', 'customers',
          'sales-history', 'sales-reports', 'expenses', 'khata', 'cash-closing', 'my-activity'
        ];

        if (staffAllowedTabs.includes(tab)) {
          item.classList.remove('hidden');
        } else {
          item.classList.add('hidden');
        }
      }
    });

    // Update settings button in topbar
    const topSettingsBtn = document.getElementById('topbar-settings-btn');
    if (topSettingsBtn) {
      if (isAdmin) {
        topSettingsBtn.classList.remove('hidden');
      } else {
        topSettingsBtn.classList.add('hidden');
      }
    }

    // Hide/show admin-only elements across all views
    document.querySelectorAll('[data-role="admin"]').forEach(el => {
      if (isAdmin) {
        el.classList.remove('hidden');
      } else {
        el.classList.add('hidden');
      }
    });
  }
};

window.addEventListener('DOMContentLoaded', () => {
  window.WorkspaceSwitcher.init();
});

