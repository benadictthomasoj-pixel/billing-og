/**
 * Main Application Router & Controller
 */

window.App = {
  currentTab: 'pos',

  init() {
    this.bindNavigation();
    this.startLiveClock();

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

    // Default to POS Billing screen
    this.switchTab('pos');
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
    if (tabName === 'settings') {
      this.openSettings();
      return;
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
    } else if (tabName === 'pos') {
      // Auto-focus barcode / SKU search on POS
      setTimeout(() => {
        const pi = document.getElementById('pos-product-search');
        if (pi) pi.focus();
      }, 100);
    }
  },

  openSettings() {
    this.switchTab('reports');
    // Switch to settings sub-tab in Reports
    const settingsSubTab = document.querySelector('.report-subtab[data-tab="settings"]');
    if (settingsSubTab) {
      settingsSubTab.click();
    } else if (window.Reports && Reports.openSettingsModal) {
      Reports.openSettingsModal();
    }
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
  const savedTheme = localStorage.getItem('theme') || 'dark';
  if (savedTheme === 'light') {
    document.body.classList.add('light-theme');
  } else {
    document.body.classList.remove('light-theme');
  }

  ['theme-select', 'theme-select-panel'].forEach(id => {
    const el = document.getElementById(id);
    if (el) {
      el.value = savedTheme;
      el.addEventListener('change', (e) => {
        const choice = e.target.value;
        if (choice === 'light') {
          document.body.classList.add('light-theme');
        } else {
          document.body.classList.remove('light-theme');
        }
        localStorage.setItem('theme', choice);
        ['theme-select', 'theme-select-panel'].forEach(otherId => {
          const otherEl = document.getElementById(otherId);
          if (otherEl) otherEl.value = choice;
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
