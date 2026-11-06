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
    Payouts.init();
    Reports.init();
    Dashboard.init();
    if (window.Expenses) Expenses.init();
    if (window.CashClosing) CashClosing.init();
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

    // Default to POS Billing screen
    this.switchTab('pos');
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
    if (tabName === 'payouts' && window.FeatureFlags && !FeatureFlags.isMlmEnabled()) {
      tabName = 'pos';
    }

    const currentStaff = API.getCurrentStaff();
    const isStaffUser = currentStaff && (currentStaff.role === 'CASHIER' || currentStaff.role === 'STAFF');

    // Admin-only views protection on frontend router
    if (isStaffUser && ['profit-loss', 'staff-management', 'settings', 'payouts'].includes(tabName)) {
      tabName = 'pos';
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
    } else if (tabName === 'payouts') {
      Payouts.loadPayouts();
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
    } else if (tabName === 'settings') {
      if (window.SettingsManager) {
        SettingsManager.loadSettings();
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
    Payouts.loadPayouts();
  },

  startLiveClock() {
    const clockEl = document.getElementById('live-clock');
    const updateTime = () => {
      if (clockEl) {
        const now = new Date();
        clockEl.textContent = now.toLocaleTimeString('en-IN', {
          hour: '2-digit',
          minute: '2-digit',
          second: '2-digit',
          hour12: true
        });
      }
    };
    updateTime();
    setInterval(updateTime, 1000);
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
