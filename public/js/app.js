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

// Initialize when DOM is ready
document.addEventListener('DOMContentLoaded', () => {
  window.App.init();
});
