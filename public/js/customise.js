/**
 * ONAM Customise Feature Controls & Centralized Client Feature Flags
 * 
 * Controls:
 * 1. Five-Level System (MLM_FEATURE_ENABLED) - Default: false
 * 2. Customer Network Features (CUSTOMER_NETWORK_ENABLED) - Default: false
 * 
 * Authoritative backend truth with persistence in config.json.
 */

const FeatureFlags = {
  state: {
    MLM_FEATURE_ENABLED: false,
    CUSTOMER_NETWORK_ENABLED: false,
    updatedAt: null
  },

  isMlmEnabled() {
    return Boolean(this.state.MLM_FEATURE_ENABLED && this.state.CUSTOMER_NETWORK_ENABLED);
  },

  isCustomerNetworkEnabled() {
    return Boolean(this.state.CUSTOMER_NETWORK_ENABLED);
  },

  async fetch() {
    try {
      const res = await API.request('/api/v1/settings/customise');
      if (res && res.settings) {
        this.state = {
          MLM_FEATURE_ENABLED: Boolean(res.settings.MLM_FEATURE_ENABLED),
          CUSTOMER_NETWORK_ENABLED: Boolean(res.settings.CUSTOMER_NETWORK_ENABLED),
          updatedAt: res.settings.updatedAt
        };
      }
    } catch (e) {
      console.warn('[FeatureFlags] Warning fetching settings from server, using safe defaults:', e.message);
      this.state = {
        MLM_FEATURE_ENABLED: false,
        CUSTOMER_NETWORK_ENABLED: false,
        updatedAt: null
      };
    }
    this.applyVisibility();
    return this.state;
  },

  applyVisibility() {
    const mlm = this.isMlmEnabled();
    const network = this.isCustomerNetworkEnabled();

    // 1. Sidebar Navigation: Payout Requests
    const payoutNav = document.querySelector('#sidebar [data-tab="payouts"]');
    if (payoutNav) {
      payoutNav.style.display = mlm ? 'flex' : 'none';
      if (!mlm && payoutNav.classList.contains('active')) {
        if (window.App && typeof App.switchTab === 'function') {
          App.switchTab('pos');
        }
      }
    }

    // 2. Billing (POS): MLM Commission & Dividend Pool Live Preview Container
    const mlmPreview = document.getElementById('pos-mlm-preview-container');
    if (mlmPreview) {
      mlmPreview.style.display = mlm ? 'flex' : 'none';
    }

    // 3. Billing (POS): Redeem Wallet Checkbox Container
    const walletRedeemBox = document.getElementById('pos-wallet-redeem-container');
    if (walletRedeemBox) {
      walletRedeemBox.style.display = mlm ? 'block' : 'none';
    }

    // 4. Dashboard: Today's MLM Pool Card
    const dashPoolCard = document.getElementById('dash-card-mlm-pool');
    if (dashPoolCard) {
      dashPoolCard.style.display = mlm ? 'flex' : 'none';
    }

    // 5. Dashboard: Wallet Liability subtext
    const dashWalletLiab = document.getElementById('dash-wallet-liability-container');
    if (dashWalletLiab) {
      dashWalletLiab.style.display = mlm ? 'block' : 'none';
    }

    // 6. Reports: MLM Commission Logs Subtab & Panel
    const commSubtab = document.querySelector('.report-subtab[data-tab="commissions"]');
    if (commSubtab) {
      commSubtab.style.display = mlm ? 'inline-flex' : 'none';
      if (!mlm && commSubtab.classList.contains('active')) {
        const salesTab = document.querySelector('.report-subtab[data-tab="sales"]');
        if (salesTab) salesTab.click();
      }
    }
    const commPanel = document.getElementById('report-panel-commissions');
    if (commPanel && !mlm) {
      commPanel.style.display = 'none';
    }

    // 7. Customer Modal: Sponsor Search & Input Field
    const sponsorContainer = document.getElementById('cust-modal-sponsor-container');
    if (sponsorContainer) {
      sponsorContainer.style.display = network ? 'block' : 'none';
    }

    // 8. Customer Table: Direct Sponsor (Upline) Column
    const sponsorTh = document.getElementById('cust-th-sponsor');
    if (sponsorTh) {
      sponsorTh.style.display = network ? '' : 'none';
    }
    document.querySelectorAll('.cust-td-sponsor').forEach(td => {
      td.style.display = network ? '' : 'none';
    });

    // 9. Customer Table: View Lineage / Tree Action Button
    document.querySelectorAll('.cust-action-tree-btn').forEach(btn => {
      btn.style.display = network ? 'inline-flex' : 'none';
    });

    // 10. Customer Table: Wallet Balance Column
    const walletTh = document.getElementById('cust-th-wallet');
    if (walletTh) {
      walletTh.style.display = mlm ? '' : 'none';
    }
    document.querySelectorAll('.cust-td-wallet').forEach(td => {
      td.style.display = mlm ? '' : 'none';
    });
  }
};

window.FeatureFlags = FeatureFlags;

const CustomiseManager = {
  isSaving: false,
  pendingChange: null,

  init() {
    this.bindEvents();
    this.renderState();
  },

  bindEvents() {
    const mlmToggle = document.getElementById('toggle-mlm-feature');
    if (mlmToggle) {
      mlmToggle.addEventListener('click', (e) => {
        e.preventDefault();
        this.handleMlmToggle();
      });
    }

    const netToggle = document.getElementById('toggle-network-feature');
    if (netToggle) {
      netToggle.addEventListener('click', (e) => {
        e.preventDefault();
        this.handleNetworkToggle();
      });
    }

    const confirmCancelBtn = document.getElementById('customise-confirm-cancel');
    if (confirmCancelBtn) {
      confirmCancelBtn.addEventListener('click', () => {
        this.closeConfirmModal();
      });
    }

    const confirmActionBtn = document.getElementById('customise-confirm-action');
    if (confirmActionBtn) {
      confirmActionBtn.addEventListener('click', () => {
        this.executePendingChange();
      });
    }

    const prereqActionBtn = document.getElementById('customise-prereq-action');
    if (prereqActionBtn) {
      prereqActionBtn.addEventListener('click', () => {
        this.executePrereqChange();
      });
    }
  },

  checkAdminPrivilege() {
    const role = (window.StaffAuth && StaffAuth.currentStaff) ? StaffAuth.currentStaff.role : 'ADMIN';
    if (role !== 'ADMIN' && role !== 'ADMINISTRATOR') {
      if (window.POS) {
        POS.showToast('Administrator privileges required to change Customise settings.', 'warning');
      }
      return false;
    }
    return true;
  },

  renderState() {
    const mlmActive = FeatureFlags.isMlmEnabled();
    const netActive = FeatureFlags.isCustomerNetworkEnabled();

    // Five-Level System Toggle & Status
    const mlmCheckbox = document.getElementById('toggle-mlm-feature');
    const mlmBadge = document.getElementById('customise-mlm-badge');
    const mlmDesc = document.getElementById('customise-mlm-status-text');

    if (mlmCheckbox) {
      mlmCheckbox.checked = mlmActive;
    }
    if (mlmBadge) {
      if (mlmActive) {
        mlmBadge.className = 'text-[11px] font-bold px-2.5 py-1 rounded-full bg-emerald-50 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-400 border border-emerald-300 dark:border-emerald-800 flex items-center gap-1.5';
        mlmBadge.innerHTML = '<span class="w-2 h-2 rounded-full bg-emerald-500 animate-pulse"></span> ON – Five-Level System Enabled';
      } else {
        mlmBadge.className = 'text-[11px] font-bold px-2.5 py-1 rounded-full bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-400 border border-slate-200 dark:border-slate-700 flex items-center gap-1.5';
        mlmBadge.innerHTML = '<span class="w-2 h-2 rounded-full bg-slate-400"></span> OFF – Five-Level System Disabled';
      }
    }
    if (mlmDesc) {
      mlmDesc.textContent = mlmActive 
        ? 'Active: Five-generation commission calculations, dividend pool, and affiliate bonuses are enabled.'
        : 'Disabled: Operating in standard retail billing mode without affiliate or multi-level commission logic.';
    }

    // Customer Network Features Toggle & Status
    const netCheckbox = document.getElementById('toggle-network-feature');
    const netBadge = document.getElementById('customise-network-badge');
    const netDesc = document.getElementById('customise-network-status-text');

    if (netCheckbox) {
      netCheckbox.checked = netActive;
    }
    if (netBadge) {
      if (netActive) {
        netBadge.className = 'text-[11px] font-bold px-2.5 py-1 rounded-full bg-emerald-50 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-400 border border-emerald-300 dark:border-emerald-800 flex items-center gap-1.5';
        netBadge.innerHTML = '<span class="w-2 h-2 rounded-full bg-emerald-500 animate-pulse"></span> ON – Customer Network Features Enabled';
      } else {
        netBadge.className = 'text-[11px] font-bold px-2.5 py-1 rounded-full bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-400 border border-slate-200 dark:border-slate-700 flex items-center gap-1.5';
        netBadge.innerHTML = '<span class="w-2 h-2 rounded-full bg-slate-400"></span> OFF – Customer Network Features Disabled';
      }
    }
    if (netDesc) {
      netDesc.textContent = netActive
        ? 'Active: Customer sponsor trees, referral IDs, and upline/downline relationships are displayed.'
        : 'Disabled: Customer registration requires only retail fields (name, phone, address). Sponsor relationships are hidden.';
    }

    // Synchronize rest of app UI immediately
    FeatureFlags.applyVisibility();
  },

  handleMlmToggle() {
    if (!this.checkAdminPrivilege()) return;
    if (this.isSaving) return;

    const currentMlm = FeatureFlags.isMlmEnabled();
    const currentNet = FeatureFlags.isCustomerNetworkEnabled();
    const willEnable = !currentMlm;

    // Dependency Rule: Five-Level System cannot be enabled unless Customer Network is ON
    if (willEnable && !currentNet) {
      this.showPrereqModal({
        title: 'Customer Network Prerequisite Required',
        message: 'Customer Network Features must be enabled before activating the Five-Level System.\n\nWould you like to enable Customer Network Features first?',
        prereqType: 'ENABLE_NETWORK_FIRST'
      });
      return;
    }

    // Normal Confirmation Dialog
    this.showConfirmModal({
      title: willEnable ? 'Enable Five-Level MLM System?' : 'Disable Five-Level MLM System?',
      message: willEnable
        ? 'Are you sure you want to activate the Five-Level System?\n\nThis will enable the 35% dividend pool, customer cashback, upline commission distributions, and payout requests. Normal retail billing calculations and existing data remain preserved.'
        : 'Are you sure you want to disable the Five-Level System?\n\nThis will deactivate new commission calculations, dividend distributions, and payout workflows. All existing historical commission records, wallet balances, and customer network data will remain strictly preserved in the database.',
      confirmButtonText: willEnable ? 'Yes, Enable Five-Level System' : 'Yes, Disable Five-Level System',
      isDestructive: !willEnable,
      payload: {
        MLM_FEATURE_ENABLED: willEnable,
        CUSTOMER_NETWORK_ENABLED: currentNet
      }
    });
  },

  handleNetworkToggle() {
    if (!this.checkAdminPrivilege()) return;
    if (this.isSaving) return;

    const currentMlm = FeatureFlags.isMlmEnabled();
    const currentNet = FeatureFlags.isCustomerNetworkEnabled();
    const willEnable = !currentNet;

    // Dependency Rule: Cannot disable Customer Network while Five-Level System is ON
    if (!willEnable && currentMlm) {
      this.showPrereqModal({
        title: 'Five-Level System Dependency Active',
        message: 'The Five-Level System depends on Customer Network Features. Please disable the Five-Level System first.\n\nWould you like to disable the Five-Level System now?',
        prereqType: 'DISABLE_MLM_FIRST'
      });
      return;
    }

    // Normal Confirmation Dialog
    this.showConfirmModal({
      title: willEnable ? 'Enable Customer Network Features?' : 'Disable Customer Network Features?',
      message: willEnable
        ? 'Are you sure you want to enable Customer Network Features?\n\nThis will restore sponsor and referral input fields in customer registration and display upline sponsor trees on customer profiles.'
        : 'Are you sure you want to disable Customer Network Features?\n\nThis will hide sponsor and referral inputs from customer registration and hide sponsor columns from customer tables. All existing relationships are safely preserved.',
      confirmButtonText: willEnable ? 'Yes, Enable Customer Network' : 'Yes, Disable Customer Network',
      isDestructive: !willEnable,
      payload: {
        CUSTOMER_NETWORK_ENABLED: willEnable,
        MLM_FEATURE_ENABLED: currentMlm
      }
    });
  },

  showConfirmModal({ title, message, confirmButtonText, isDestructive, payload }) {
    this.pendingChange = payload;

    const modal = document.getElementById('customise-confirm-modal');
    const titleEl = document.getElementById('customise-confirm-title');
    const bodyEl = document.getElementById('customise-confirm-body');
    const actionBtn = document.getElementById('customise-confirm-action');
    const prereqBtn = document.getElementById('customise-prereq-action');

    if (titleEl) titleEl.textContent = title;
    if (bodyEl) bodyEl.innerText = message;
    if (actionBtn) {
      actionBtn.textContent = confirmButtonText || 'Confirm & Apply';
      actionBtn.className = isDestructive
        ? 'btn bg-rose-600 hover:bg-rose-700 text-white font-bold py-2 px-4 rounded-xl text-xs transition shadow-sm'
        : 'btn bg-blue-600 hover:bg-blue-700 text-white font-bold py-2 px-4 rounded-xl text-xs transition shadow-sm';
      actionBtn.style.display = 'inline-flex';
    }
    if (prereqBtn) {
      prereqBtn.style.display = 'none';
    }

    if (modal) {
      modal.classList.remove('hidden');
      modal.classList.add('flex');
    }
  },

  showPrereqModal({ title, message, prereqType }) {
    this.pendingPrereqType = prereqType;

    const modal = document.getElementById('customise-confirm-modal');
    const titleEl = document.getElementById('customise-confirm-title');
    const bodyEl = document.getElementById('customise-confirm-body');
    const actionBtn = document.getElementById('customise-confirm-action');
    const prereqBtn = document.getElementById('customise-prereq-action');

    if (titleEl) titleEl.textContent = title;
    if (bodyEl) bodyEl.innerText = message;

    if (actionBtn) {
      actionBtn.style.display = 'none';
    }

    if (prereqBtn) {
      prereqBtn.style.display = 'inline-flex';
      if (prereqType === 'ENABLE_NETWORK_FIRST') {
        prereqBtn.textContent = 'Enable Customer Network Features First';
        prereqBtn.className = 'btn bg-blue-600 hover:bg-blue-700 text-white font-bold py-2 px-4 rounded-xl text-xs transition shadow-sm';
      } else {
        prereqBtn.textContent = 'Disable Five-Level System First';
        prereqBtn.className = 'btn bg-rose-600 hover:bg-rose-700 text-white font-bold py-2 px-4 rounded-xl text-xs transition shadow-sm';
      }
    }

    if (modal) {
      modal.classList.remove('hidden');
      modal.classList.add('flex');
    }
  },

  closeConfirmModal() {
    this.pendingChange = null;
    this.pendingPrereqType = null;
    const modal = document.getElementById('customise-confirm-modal');
    if (modal) {
      modal.classList.add('hidden');
      modal.classList.remove('flex');
    }
  },

  async executePrereqChange() {
    if (!this.pendingPrereqType) return;
    const type = this.pendingPrereqType;
    this.closeConfirmModal();

    if (type === 'ENABLE_NETWORK_FIRST') {
      await this.saveSettingsToServer({
        CUSTOMER_NETWORK_ENABLED: true,
        MLM_FEATURE_ENABLED: false
      }, 'Customer Network Features enabled. You may now activate the Five-Level System.');
    } else if (type === 'DISABLE_MLM_FIRST') {
      await this.saveSettingsToServer({
        MLM_FEATURE_ENABLED: false,
        CUSTOMER_NETWORK_ENABLED: true
      }, 'Five-Level System disabled. You may now disable Customer Network Features if desired.');
    }
  },

  async executePendingChange() {
    if (!this.pendingChange) return;
    const payload = this.pendingChange;
    this.closeConfirmModal();
    await this.saveSettingsToServer(payload);
  },

  async saveSettingsToServer(payload, customSuccessMessage = null) {
    this.isSaving = true;
    const spinner = document.getElementById('customise-saving-indicator');
    if (spinner) spinner.classList.remove('hidden');

    try {
      const res = await API.request('/api/v1/settings/customise', {
        method: 'POST',
        body: JSON.stringify(payload)
      });

      if (res && res.success && res.settings) {
        FeatureFlags.state = {
          MLM_FEATURE_ENABLED: Boolean(res.settings.MLM_FEATURE_ENABLED),
          CUSTOMER_NETWORK_ENABLED: Boolean(res.settings.CUSTOMER_NETWORK_ENABLED),
          updatedAt: res.settings.updatedAt
        };

        this.renderState();

        const successMsg = customSuccessMessage || res.message || 'Customise settings updated successfully.';
        if (window.POS) {
          POS.showToast(successMsg, 'success');
        }
      } else {
        throw new Error(res?.message || 'Server rejected settings update');
      }
    } catch (err) {
      console.error('[CustomiseManager] Failed to update settings:', err);
      // Revert visual switches to current confirmed state
      this.renderState();
      if (window.POS) {
        POS.showToast(err.message || 'Failed to update feature settings', 'error');
      }
    } finally {
      this.isSaving = false;
      if (spinner) spinner.classList.add('hidden');
    }
  }
};

window.CustomiseManager = CustomiseManager;

