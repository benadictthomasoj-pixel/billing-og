/**
 * Settings Manager & Storage Monitor
 */
const SettingsManager = {
  init() {
    this.bindEvents();
    this.loadSettings();
    if (window.BillDesignManager && typeof BillDesignManager.init === 'function') {
      BillDesignManager.init();
    }
    if (window.CustomiseManager && typeof CustomiseManager.init === 'function') {
      CustomiseManager.init();
    }
    if (window.UpdateManager && typeof UpdateManager.init === 'function') {
      UpdateManager.init();
    }
    if (window.BackupManager && typeof BackupManager.init === 'function') {
      BackupManager.init();
    }
  },

  bindEvents() {
    const themeSelect = document.getElementById('setting-theme-select');
    if (themeSelect) {
      themeSelect.addEventListener('change', (e) => {
        const choice = e.target.value;
        const isDark = (choice === 'dark' || choice === 'Dark Mode');
        document.documentElement.classList.toggle('dark', isDark);
        document.body.classList.toggle('dark', isDark);
        if (isDark) {
          document.body.classList.remove('light-theme');
        } else {
          document.body.classList.add('light-theme');
        }
        localStorage.setItem('theme', isDark ? 'dark' : 'light');

        // Sync other theme selects
        ['setting-theme-select', 'theme-select', 'theme-select-panel'].forEach(id => {
          const el = document.getElementById(id);
          if (el) el.value = isDark ? 'dark' : 'light';
        });
        if (window.POS) {
          POS.showToast(`Theme updated to ${isDark ? 'Dark Mode' : 'Light Mode'}`, 'success');
        }
      });
    }

    const form = document.getElementById('settings-store-form');
    if (form) {
      form.addEventListener('submit', (e) => {
        e.preventDefault();
        this.saveStoreSettings();
      });
    }
  },

  async loadSettings() {
    // Load store profile from server config.json if available, fallback to localStorage
    let store = JSON.parse(localStorage.getItem('pos_store_settings') || '{}');
    try {
      const res = await API.request('/api/v1/setup/status');
      if (res && res.config) {
        store = {
          name: res.config.shopName || store.name,
          address: res.config.address || store.address,
          phone: res.config.phoneNumber || store.phone,
          gstin: res.config.gstin || store.gstin
        };
        localStorage.setItem('pos_store_settings', JSON.stringify(store));
      }
    } catch (_) {}

    const nameInput = document.getElementById('setting-store-name');
    const addrInput = document.getElementById('setting-store-address');
    const phoneInput = document.getElementById('setting-store-phone');
    const gstinInput = document.getElementById('setting-store-gstin');

    if (nameInput) nameInput.value = store.name || 'SUPERIOR RETAIL MART';
    if (addrInput) addrInput.value = store.address || '123 Main Commercial Street, Metro City';
    if (phoneInput) phoneInput.value = store.phone || '9876500000';
    if (gstinInput) gstinInput.value = store.gstin || '29ABCDE1234F1Z5';

    // Sync theme select
    const themeSelect = document.getElementById('setting-theme-select');
    if (themeSelect) {
      themeSelect.value = localStorage.getItem('theme') || 'light';
    }

    // Fetch storage metrics
    await this.fetchStorage();

    // Refresh System Information and Updates
    if (window.UpdateManager && typeof UpdateManager.loadSystemInfo === 'function') {
      UpdateManager.loadSystemInfo();
    }
    if (window.UpdateManager && typeof UpdateManager.loadHistory === 'function') {
      UpdateManager.loadHistory();
    }

    // Refresh Complete Backup Archives & History
    if (window.BackupManager && typeof BackupManager.loadBackups === 'function') {
      BackupManager.loadBackups();
    }

    // Refresh Customise Feature Controls
    if (window.FeatureFlags && typeof FeatureFlags.fetch === 'function') {
      await FeatureFlags.fetch();
      if (window.CustomiseManager && typeof CustomiseManager.renderState === 'function') {
        CustomiseManager.renderState();
      }
    }
  },

  async saveStoreSettings() {
    const store = {
      name: document.getElementById('setting-store-name')?.value.trim() || 'SUPERIOR RETAIL MART',
      address: document.getElementById('setting-store-address')?.value.trim() || '',
      phone: document.getElementById('setting-store-phone')?.value.trim() || '',
      gstin: document.getElementById('setting-store-gstin')?.value.trim() || ''
    };

    localStorage.setItem('pos_store_settings', JSON.stringify(store));

    // Also persist to server-side config.json
    try {
      await API.request('/api/v1/setup/save', {
        method: 'POST',
        body: JSON.stringify({
          shopName: store.name,
          ownerName: 'Store Administrator',
          phoneNumber: store.phone,
          address: store.address,
          gstin: store.gstin
        })
      });
    } catch (e) {
      console.warn('Notice saving store settings to server config:', e.message);
    }

    if (window.POS) {
      POS.showToast('Store settings saved successfully!', 'success');
    }
  },

  async fetchStorage() {
    const label = document.getElementById('setting-storage-label');
    const progress = document.getElementById('setting-storage-progress');

    if (label) label.textContent = 'Fetching storage metrics...';

    try {
      const data = await API.request('/api/v1/reports/settings/storage');

      const usedBytes = parseInt(data.used_bytes) || 0;
      const limitBytes = parseInt(data.limit_bytes) || 524288000;
      const usedMb = (usedBytes / (1024 * 1024)).toFixed(2);
      const percentage = Math.min(((usedBytes / limitBytes) * 100), 100);

      if (label) label.textContent = `${usedMb} MB / 500 MB Used (${percentage.toFixed(1)}%)`;
      if (progress) progress.value = percentage;
    } catch (err) {
      if (label) label.textContent = 'Storage check unavailable';
    }
  },

  async reconnectDB() {
    const btn = document.getElementById('setting-btn-reconnect');
    if (btn) {
      btn.disabled = true;
      btn.innerHTML = '<i class="fa-solid fa-spinner fa-spin"></i> Resetting Pool...';
    }
    try {
      const data = await API.request('/api/v1/reconnect-db');
      if (window.POS) {
        POS.showToast(data.message || 'Database pool reconnected!', 'success');
      }
    } catch (err) {
      if (window.POS) {
        POS.showToast(err.message || 'Database reset request failed', 'error');
      }
    } finally {
      if (btn) {
        btn.disabled = false;
        btn.innerHTML = '<i class="fa-solid fa-plug-circle-bolt mr-1.5"></i> Force Reset Supabase Pool';
      }
    }
  }
};
