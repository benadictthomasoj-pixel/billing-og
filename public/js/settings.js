/**
 * Settings Manager & Storage Monitor
 */
const SettingsManager = {
  init() {
    this.bindEvents();
    this.loadSettings();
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
    // Load store profile from localStorage or defaults
    const store = JSON.parse(localStorage.getItem('pos_store_settings') || '{}');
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
  },

  saveStoreSettings() {
    const store = {
      name: document.getElementById('setting-store-name')?.value.trim() || 'SUPERIOR RETAIL MART',
      address: document.getElementById('setting-store-address')?.value.trim() || '',
      phone: document.getElementById('setting-store-phone')?.value.trim() || '',
      gstin: document.getElementById('setting-store-gstin')?.value.trim() || ''
    };

    localStorage.setItem('pos_store_settings', JSON.stringify(store));
    if (window.POS) {
      POS.showToast('Store settings saved successfully!', 'success');
    }
  },

  async fetchStorage() {
    const label = document.getElementById('setting-storage-label');
    const progress = document.getElementById('setting-storage-progress');

    if (label) label.textContent = 'Fetching storage metrics...';

    try {
      const res = await fetch('/api/v1/reports/settings/storage');
      const data = await res.json();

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
      const res = await fetch('/api/v1/reconnect-db');
      const data = await res.json();
      if (window.POS) {
        POS.showToast(data.message || 'Database pool reconnected!', 'success');
      }
    } catch (err) {
      if (window.POS) {
        POS.showToast('Database reset request failed', 'error');
      }
    } finally {
      if (btn) {
        btn.disabled = false;
        btn.innerHTML = '<i class="fa-solid fa-plug-circle-bolt mr-1.5"></i> Force Reset Supabase Pool';
      }
    }
  }
};
