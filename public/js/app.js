/**
 * Main Application Router & Controller
 */

window.App = {
  currentTab: 'pos',

  async init() {
    this.bindNavigation();
    this.startLiveClock();

    // 1. Initialize Staff Session first
    if (window.StaffAuthModal) {
      await StaffAuthModal.init();
    }

    // 2. Load Customise Feature Controls (authoritative feature flags)
    if (window.FeatureFlags && typeof FeatureFlags.fetch === 'function') {
      await FeatureFlags.fetch();
    }

    // Initialize Barcode Scanner Wedge listener
    BarcodeScanner.init((scannedCode) => {
      console.log('Barcode Scanned Globally:', scannedCode);
      POS.scanBarcode(scannedCode);
    });

    // Initialize sub-modules
    POS.init();
    Inventory.init();
    Customers.init();
    Reports.init();
    Dashboard.init();
    if (window.SalesHistory) SalesHistory.init();
    if (window.SalesReports) SalesReports.init();
    if (window.KhataManager) KhataManager.init();
    if (window.MyActivityManager) MyActivityManager.init();
    if (window.Expenses) Expenses.init();
    if (window.CashClosing) {
      CashClosing.init();
      CashClosing.checkDailyShiftPrompt();
    }
    if (window.StaffManagement) StaffManagement.init();
    if (window.ProfitLoss) ProfitLoss.init();
    if (window.SettingsManager) {
      SettingsManager.init();
    }
    if (window.BillDesignManager) {
      BillDesignManager.init();
    }
    if (window.OfflineSync) {
      OfflineSync.init();
    }
    if (window.Accounting) {
      Accounting.init();
    }

    // Default screen based on active workspace:
    // Admin defaults to Admin Dashboard; Staff defaults to POS Billing
    const activeWs = (window.WorkspaceSwitcher && window.WorkspaceSwitcher.currentWorkspace) || sessionStorage.getItem('onam_workspace') || 'STAFF';
    const initialHash = window.location.hash ? window.location.hash.replace('#', '') : '';
    
    if (initialHash) {
      this.switchTab(initialHash);
    } else if (activeWs === 'ADMIN') {
      this.switchTab('dashboard');
    } else {
      this.switchTab('pos');
    }

    // Hash change router listener
    window.addEventListener('hashchange', () => {
      const newHash = window.location.hash ? window.location.hash.replace('#', '') : '';
      if (newHash) {
        this.switchTab(newHash);
      }
    });
  },

  refreshCurrentView() {
    this.switchTab(this.currentTab);
  },

  bindNavigation() {
    const navItems = document.querySelectorAll('.nav-item');
    navItems.forEach(item => {
      item.addEventListener('click', () => {
        const tab = item.dataset.tab;
        if (tab) this.switchTab(tab);
      });
    });
  },

  switchTab(tabName) {
    if (tabName === 'billing') tabName = 'pos';
    if (tabName === 'stock') tabName = 'inventory';
    if (tabName === 'payouts' && window.FeatureFlags && !FeatureFlags.isMlmEnabled()) {
      tabName = 'dashboard';
    }

    const currentStaff = API.getCurrentStaff();
    const isStaffUser = currentStaff && (currentStaff.role === 'CASHIER' || currentStaff.role === 'STAFF');
    const isStaffWorkspace = window.WorkspaceSwitcher && window.WorkspaceSwitcher.currentWorkspace === 'STAFF';
    const isAdminWorkspace = !isStaffWorkspace;

    // 1. Staff route protection: Staff cannot access admin-only views
    if ((isStaffUser || isStaffWorkspace) && ['profit-loss', 'staff-management', 'settings', 'payouts', 'accounting'].includes(tabName)) {
      tabName = 'dashboard';
    }

    // 2. Admin route protection: Admin cannot access Billing (POS) operational screen
    if (isAdminWorkspace && ['pos', 'billing'].includes(tabName)) {
      if (window.POS && typeof window.POS.showToast === 'function') {
        window.POS.showToast('Billing (POS) operational screen is restricted to the Staff Portal.', 'warning');
      }
      tabName = 'dashboard';
      if (window.location.hash && ['#pos', '#billing'].includes(window.location.hash)) {
        window.location.hash = '#dashboard';
      }
    }

    this.currentTab = tabName;

    // Update sidebar navigation active state
    document.querySelectorAll('.nav-item').forEach(item => {
      if (item.dataset.tab === tabName) {
        item.classList.add('active');
      } else {
        item.classList.remove('active');
      }
    });

    // Switch view panel
    document.querySelectorAll('.content-view').forEach(view => {
      view.classList.remove('active');
    });

    const targetView = document.getElementById(`view-${tabName}`);
    if (targetView) {
      targetView.classList.add('active');
    }

    // Refresh view specific data
    if (tabName === 'dashboard') {
      Dashboard.loadStats();
    } else if (tabName === 'inventory') {
      Inventory.loadProducts();
    } else if (tabName === 'customers') {
      Customers.loadCustomers();
    } else if (tabName === 'sales-history') {
      if (window.SalesHistory) SalesHistory.load();
    } else if (tabName === 'sales-reports') {
      if (window.SalesReports) SalesReports.load();
    } else if (tabName === 'khata') {
      if (window.KhataManager) KhataManager.load();
    } else if (tabName === 'my-activity') {
      if (window.MyActivityManager) MyActivityManager.load();
    } else if (tabName === 'reports') {
      Reports.loadCurrentTab();
    } else if (tabName === 'expenses') {
      if (window.Expenses) Expenses.loadExpenses();
    } else if (tabName === 'cash-closing') {
      if (window.CashClosing) CashClosing.loadTodaySummary();
    } else if (tabName === 'staff-management') {
      if (window.StaffManagement) StaffManagement.loadStaff();
    } else if (tabName === 'profit-loss') {
      if (window.ProfitLoss) ProfitLoss.loadReport();
    } else if (tabName === 'accounting') {
      if (window.Accounting) Accounting.loadLedger();
    } else if (tabName === 'settings') {
      if (window.SettingsManager) {
        SettingsManager.loadSettings();
      }
      if (window.BackupManager && typeof BackupManager.loadBackups === 'function') {
        BackupManager.loadBackups();
      }
      if (window.UpdateManager && typeof UpdateManager.loadHistory === 'function') {
        UpdateManager.loadHistory();
      }
    } else if (tabName === 'pos') {
      // Auto-focus barcode / SKU search on POS
      setTimeout(() => {
        const pi = document.getElementById('pos-product-search');
        if (pi) pi.focus();
      }, 100);
    }
  },

  openSettings() {
    this.switchTab('settings');
  },

  refreshAllData() {
    Dashboard.loadStats();
    Inventory.loadProducts();
    Customers.loadCustomers();
  },

  startLiveClock() {
    // Timing clock removed from UI: store operates without timing lock
  }
};

// Theme Preferences Initialization on DOMContentLoaded
function initTheme() {
  const savedTheme = localStorage.getItem('theme') || 'light';
  const isDark = (savedTheme === 'dark' || savedTheme === 'Dark Mode');
  document.documentElement.classList.toggle('dark', isDark);
  document.body.classList.toggle('dark', isDark);
  if (isDark) {
    document.body.classList.remove('light-theme');
  } else {
    document.body.classList.add('light-theme');
  }

  ['setting-theme-select', 'theme-select', 'theme-select-panel'].forEach(id => {
    const el = document.getElementById(id);
    if (el) {
      el.value = isDark ? 'dark' : 'light';
      el.addEventListener('change', (e) => {
        const choice = e.target.value;
        const isChoiceDark = (choice === 'dark' || choice === 'Dark Mode');
        document.documentElement.classList.toggle('dark', isChoiceDark);
        document.body.classList.toggle('dark', isChoiceDark);
        if (isChoiceDark) {
          document.body.classList.remove('light-theme');
        } else {
          document.body.classList.add('light-theme');
        }
        localStorage.setItem('theme', isChoiceDark ? 'dark' : 'light');
        ['setting-theme-select', 'theme-select', 'theme-select-panel'].forEach(otherId => {
          const otherEl = document.getElementById(otherId);
          if (otherEl) otherEl.value = isChoiceDark ? 'dark' : 'light';
        });
      });
    }
  });
}

// Initialize when DOM is ready
document.addEventListener('DOMContentLoaded', () => {
  initTheme();
  window.App.init();
});
