/**
 * Customer Directory & MLM Sponsor Tree Management
 */

const Customers = {
  customers: [],
  showUnpaidOnly: false,
  searchQuery: '',

  init() {
    this.bindEvents();
    this.bindHistoryEvents();
    if (API.getStaffToken()) {
      this.loadCustomers();
    }
  },

  bindEvents() {
    const searchInput = document.getElementById('cust-search');
    if (searchInput) {
      searchInput.addEventListener('input', (e) => {
        this.filterCustomers(e.target.value.trim());
      });
    }

    const filterUnpaidBtn = document.getElementById('cust-filter-unpaid-btn');
    if (filterUnpaidBtn) {
      filterUnpaidBtn.addEventListener('click', () => {
        this.toggleUnpaidFilter();
      });
    }

    const addBtn = document.getElementById('cust-add-btn');
    if (addBtn) {
      addBtn.addEventListener('click', () => {
        this.openCustomerModal();
      });
    }

    const saveBtn = document.getElementById('customer-modal-save');
    if (saveBtn) {
      saveBtn.addEventListener('click', () => {
        this.saveCustomer();
      });
    }

    // Sponsor input live-typing autocomplete & predictive search logic
    const sponsorInput = document.getElementById('cust-modal-sponsor');
    const sponsorResults = document.getElementById('sponsor-search-results');
    const hint = document.getElementById('cust-modal-sponsor-hint');
    let sponsorLookupTimeout = null;

    const performSponsorSearch = async () => {
      if (!sponsorInput || !sponsorResults) return;
      const query = sponsorInput.value.trim();

      if (!query) {
        sponsorResults.innerHTML = '';
        sponsorResults.classList.add('hidden');
        if (hint) hint.innerHTML = '';
        return;
      }

      try {
        const res = await API.searchCustomers(query);
        const list = Array.isArray(res) ? res : (res.customers || []);

        if (list.length === 0) {
          sponsorResults.innerHTML = `
            <li class="p-3 text-xs text-slate-500 dark:text-slate-400 text-center font-medium">
              <i class="fa-solid fa-circle-xmark mr-1 text-rose-500"></i> No matching sponsor found
            </li>
          `;
          sponsorResults.classList.remove('hidden');
          if (hint) hint.innerHTML = `<span class="text-rose-600 dark:text-rose-400"><i class="fa-solid fa-circle-xmark"></i> Sponsor not found</span>`;
          return;
        }

        sponsorResults.innerHTML = list.map(c => {
          const mob = c.mobile || c.mobile_number || '';
          return `
            <li class="sponsor-result-item p-2.5 hover:bg-slate-50 dark:hover:bg-slate-700/80 cursor-pointer flex items-center justify-between transition-colors" data-mobile="${mob}" data-name="${c.name}">
              <div>
                <div class="font-bold text-slate-800 dark:text-white text-sm">${c.name}</div>
                <div class="text-xs text-slate-500 dark:text-slate-400 font-mono">${mob}</div>
              </div>
              <span class="badge-offline bg-blue-50 dark:bg-blue-900/40 text-blue-600 dark:text-blue-400 border-blue-200 dark:border-blue-800 text-[10px] font-bold">
                Select
              </span>
            </li>
          `;
        }).join('');

        sponsorResults.classList.remove('hidden');

        // Attach click handlers to option items
        sponsorResults.querySelectorAll('.sponsor-result-item').forEach(item => {
          item.addEventListener('click', () => {
            const mob = item.getAttribute('data-mobile');
            const name = item.getAttribute('data-name');
            sponsorInput.value = mob;
            sponsorResults.innerHTML = '';
            sponsorResults.classList.add('hidden');
            if (hint) hint.innerHTML = `<span class="text-emerald-600 dark:text-emerald-400 font-semibold"><i class="fa-solid fa-circle-check"></i> Verified Sponsor: ${name} (${mob})</span>`;
          });
        });
      } catch (err) {
        console.error('Sponsor search error:', err);
      }
    };

    if (sponsorInput) {
      sponsorInput.addEventListener('input', () => {
        clearTimeout(sponsorLookupTimeout);
        sponsorLookupTimeout = setTimeout(performSponsorSearch, 300);
      });
      sponsorInput.addEventListener('focus', () => {
        if (sponsorInput.value.trim()) {
          performSponsorSearch();
        }
      });
    }

    // Dismiss search results dropdown when clicking outside
    document.addEventListener('click', (e) => {
      if (sponsorInput && sponsorResults && !sponsorInput.contains(e.target) && !sponsorResults.contains(e.target)) {
        sponsorResults.classList.add('hidden');
      }
    });
  },

  async loadCustomers() {
    try {
      const res = await API.getCustomers();
      const serverList = Array.isArray(res) ? res : (res.customers || []);
      const pendingCusts = window.OfflineQueue ? await OfflineQueue.getPendingCustomers() : [];
      const pendingList = (pendingCusts || []).map(p => p.offline_customer).filter(Boolean);

      const mergedMap = new Map();
      serverList.forEach(c => mergedMap.set(c.mobile, c));
      pendingList.forEach(c => {
        if (!mergedMap.has(c.mobile)) {
          mergedMap.set(c.mobile, c);
        }
      });
      this.customers = Array.from(mergedMap.values());
      this.applyFilters();
    } catch (err) {
      const isDbErr = err.data && (err.data.code === 'DATABASE_UNCONFIGURED' || err.data.code === 'DATABASE_UNAVAILABLE');
      if (isDbErr) {
        POS.showToast('Database offline or configuration missing', 'error');
        const tbody = document.getElementById('cust-table-tbody');
        if (tbody) {
          tbody.innerHTML = `
            <tr>
              <td colspan="7" style="text-align: center; padding: 40px; color: #ef4444;">
                <i class="fa-solid fa-triangle-exclamation" style="font-size: 24px; margin-bottom: 8px; display: block;"></i>
                Database Offline or Not Configured<br/>
                <span style="font-size: 12px; color: #94a3b8;">${err.message || 'Please check database credentials or network connectivity.'}</span>
              </td>
            </tr>
          `;
        }
      }
      // Offline fallback: use local queue and existing memory list
      if (window.OfflineQueue) {
        try {
          const pendingCusts = await OfflineQueue.getPendingCustomers();
          const pendingList = (pendingCusts || []).map(p => p.offline_customer).filter(Boolean);
          if (pendingList.length > 0 && this.customers.length === 0) {
            this.customers = pendingList;
            this.applyFilters();
          }
        } catch (e) {}
      }
    }
  },

  toggleUnpaidFilter() {
    this.showUnpaidOnly = !this.showUnpaidOnly;
    const btn = document.getElementById('cust-filter-unpaid-btn');
    if (btn) {
      if (this.showUnpaidOnly) {
        btn.className = 'btn bg-rose-600 hover:bg-rose-700 text-white border border-rose-500 transition text-xs font-bold shadow-lg shadow-rose-950/50';
        btn.innerHTML = '<i class="fa-solid fa-users text-xs"></i> Show All Customers';
      } else {
        btn.className = 'btn border border-rose-500/60 text-rose-400 hover:bg-rose-500 hover:text-white transition text-xs';
        btn.innerHTML = '<i class="fa-solid fa-filter text-xs"></i> Show Unpaid Only';
      }
    }
    this.applyFilters();
  },

  filterCustomers(query) {
    this.searchQuery = query || '';
    this.applyFilters();
  },

  applyFilters() {
    let filtered = this.customers || [];
    if (this.showUnpaidOnly) {
      filtered = filtered.filter(c => c && (Number(c.pending_balance) || 0) > 0);
    }
    if (this.searchQuery) {
      const q = String(this.searchQuery || '').toLowerCase();
      const qDigits = q.replace(/\D/g, '').replace(/^0+/, '');
      filtered = filtered.filter(c => {
        if (!c) return false;
        const nameMatch = c.name && c.name.toLowerCase().includes(q);
        const mobileMatch = c.mobile && String(c.mobile).includes(q);
        const digitsMatch = qDigits && c.mobile && String(c.mobile).includes(qDigits);
        return nameMatch || mobileMatch || digitsMatch;
      });
    }
    this.renderTable(filtered);
  },

  renderTable(customers) {
    const tbody = document.getElementById('cust-table-tbody');
    const countEl = document.getElementById('cust-total-count');
    if (!tbody) return;

    const list = customers || [];

    if (countEl) {
      countEl.textContent = this.showUnpaidOnly 
        ? `${list.length} Unpaid (${(this.customers || []).length} Total)` 
        : `${list.length} Customers`;
    }

    if (list.length === 0) {
      tbody.innerHTML = `
        <tr>
          <td colspan="7" style="text-align: center; padding: 40px; color: #64748b;">
            <i class="fa-solid fa-users" style="font-size: 24px; margin-bottom: 8px; display: block;"></i>
            ${this.showUnpaidOnly ? 'No customers with unpaid dues found' : 'No customers found'}
          </td>
        </tr>
      `;
      return;
    }

    tbody.innerHTML = list.map((c, idx) => {
      if (!c) return '';
      const pendingPaise = Number(c.pending_balance) || 0;
      const hasDues = pendingPaise > 0;
      const safeName = (c.name || 'Customer').replace(/'/g, "\\'");

      return `
        <tr class="hover:bg-slate-50 dark:hover:bg-slate-800/50 transition-colors">
          <td class="text-slate-500 dark:text-slate-400 text-xs">${idx + 1}</td>
          <td>
            <div class="font-semibold text-slate-800 dark:text-slate-100 text-sm flex items-center gap-1.5">
              <span>${c.name || 'Unnamed'}</span>
              ${c.is_offline ? `<span class="badge-offline bg-amber-50 dark:bg-amber-950/60 text-amber-700 dark:text-amber-300 border-amber-300 dark:border-amber-700 text-[10px] font-bold">Offline</span>` : ''}
            </div>
            <small class="text-slate-500 dark:text-slate-400 text-[11px]">Joined: ${new Date(c.created_at || Date.now()).toLocaleDateString('en-IN')}</small>
          </td>
          <td class="mono font-semibold text-blue-600 dark:text-blue-400">
            <i class="fa-solid fa-phone text-[11px] mr-1"></i> ${c.mobile || '-'}
          </td>
          <td class="cust-td-sponsor" style="${window.FeatureFlags && !FeatureFlags.isCustomerNetworkEnabled() ? 'display:none;' : ''}">
            ${c.sponsor_name ? `
              <div>
                <strong class="text-slate-800 dark:text-slate-200">${c.sponsor_name}</strong>
                <div class="mono text-[11px] text-slate-500 dark:text-slate-400">${c.sponsor_mobile || ''}</div>
              </div>
            ` : `<span class="badge-offline bg-slate-100 dark:bg-slate-800 text-slate-500 dark:text-slate-400 border-slate-300 dark:border-slate-700">Root / None</span>`}
          </td>
          <td>
            <div class="mono font-bold ${hasDues ? 'text-rose-600 dark:text-rose-400' : 'text-slate-500 dark:text-slate-400'} text-base">
              ${API.formatINR(pendingPaise)}
            </div>
            ${hasDues ? `<span class="badge-offline text-[10px] bg-rose-100 dark:bg-rose-950/60 text-rose-700 dark:text-rose-300 border-rose-300 dark:border-rose-800">Pending Due</span>` : `<span class="text-[10px] text-emerald-600 dark:text-emerald-400">Clear</span>`}
          </td>
          <td>
            <div class="flex gap-1.5 flex-wrap">
              <!-- Customer Purchase History Button -->
              <button class="btn btn-secondary py-1 px-2.5 text-xs font-semibold text-blue-600 dark:text-blue-400 bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-700 hover:bg-blue-50 dark:hover:bg-slate-700" onclick="Customers.openPurchaseHistoryModal(${typeof c.id === 'number' ? c.id : `'${c.id}'`})" title="View Customer Purchase History & Bills">
                <i class="fa-solid fa-clock-rotate-left mr-1 text-blue-600 dark:text-blue-400"></i> History
              </button>
              <!-- Permanent Khata / Ledger Button -->
              <button class="btn py-1 px-2.5 text-xs font-bold ${hasDues ? 'bg-rose-50 dark:bg-rose-950/60 text-rose-700 dark:text-rose-300 border border-rose-300 dark:border-rose-800' : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 border border-slate-300 dark:border-slate-700'}" onclick="Customers.openCollectDuesModal(${typeof c.id === 'number' ? c.id : `'${c.id}'`})" title="${hasDues ? 'Collect Pending Dues' : 'View Customer Khata / Ledger'}">
                <i class="fa-solid fa-book-open mr-1 ${hasDues ? 'text-rose-600 dark:text-rose-400' : 'text-slate-500 dark:text-slate-400'}"></i> Khata
              </button>
              ${(window.FeatureFlags && FeatureFlags.isCustomerNetworkEnabled()) ? `
                <button class="btn btn-secondary cust-action-tree-btn py-1 px-2.5 text-xs" onclick="Customers.viewLineage(${typeof c.id === 'number' ? c.id : `'${c.id}'`}, '${safeName}')" title="View Sponsor Tree">
                  <i class="fa-solid fa-sitemap text-blue-600 dark:text-blue-400"></i> Tree
                </button>
              ` : ''}
              ${(window.WorkspaceSwitcher && window.WorkspaceSwitcher.currentWorkspace === 'STAFF') ? `
                <button class="btn btn-primary py-1 px-2.5 text-xs" onclick="Customers.selectForPOS(${typeof c.id === 'number' ? c.id : `'${c.id}'`})" title="Select for POS Billing">
                  <i class="fa-solid fa-check"></i> POS
                </button>
              ` : ''}
            </div>
          </td>
        </tr>
      `;
    }).join('');
  },

  openCustomerModal() {
    const modal = document.getElementById('customer-modal');
    document.getElementById('cust-modal-name').value = '';
    document.getElementById('cust-modal-mobile').value = '';
    document.getElementById('cust-modal-sponsor').value = '';

    const sponsorContainer = document.getElementById('cust-modal-sponsor-container');
    if (sponsorContainer) {
      sponsorContainer.style.display = (window.FeatureFlags && !FeatureFlags.isCustomerNetworkEnabled()) ? 'none' : 'block';
    }

    const sponsorResults = document.getElementById('sponsor-search-results');
    if (sponsorResults) {
      sponsorResults.innerHTML = '';
      sponsorResults.classList.add('hidden');
    }
    const hint = document.getElementById('cust-modal-sponsor-hint');
    if (hint) hint.innerHTML = '';
    if (modal) modal.classList.add('show');
    setTimeout(() => {
      const nameInput = document.getElementById('cust-modal-name');
      if (nameInput) nameInput.focus();
    }, 100);
  },

  closeCustomerModal() {
    const modal = document.getElementById('customer-modal');
    if (modal) modal.classList.remove('show');
  },

  async saveCustomer() {
    const name = document.getElementById('cust-modal-name').value.trim();
    const rawMobile = document.getElementById('cust-modal-mobile').value.trim();
    const cleanMobile = rawMobile.replace(/\D/g, '');
    const sponsor_mobile = document.getElementById('cust-modal-sponsor').value.trim();

    if (!name) {
      POS.showToast('Full Name is required', 'error');
      const ni = document.getElementById('cust-modal-name');
      if (ni) ni.focus();
      return;
    }

    if (!cleanMobile || cleanMobile.length !== 10) {
      POS.showToast('Please enter a valid 10-digit Indian mobile number', 'error');
      const mi = document.getElementById('cust-modal-mobile');
      if (mi) mi.focus();
      return;
    }

    // 1. Check if customer already exists in memory
    const existingLocal = (this.customers || []).find(c => c && c.mobile === cleanMobile);
    if (existingLocal) {
      this.closeCustomerModal();
      if (window.POS) {
        window.POS.selectCustomer(existingLocal);
      }
      return;
    }

    // 2. INSTANT OPTIMISTIC LOCK (0ms Latency for cashier)
    const effectiveSponsorMobile = (window.FeatureFlags && FeatureFlags.isCustomerNetworkEnabled() && sponsor_mobile)
      ? sponsor_mobile
      : null;

    const tempId = `temp_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`;
    const optimisticCust = {
      id: tempId,
      name,
      mobile: cleanMobile,
      sponsor_mobile: effectiveSponsorMobile,
      pending_balance: 0,
      is_offline: typeof navigator !== 'undefined' ? !navigator.onLine : false,
      created_at: new Date().toISOString()
    };

    // Close modal immediately
    this.closeCustomerModal();

    // Lock to POS instantly
    if (window.POS) {
      window.POS.selectCustomer(optimisticCust);
    }

    // Prepend to customer directory immediately
    this.customers.unshift(optimisticCust);
    this.applyFilters();

    // Reset search filter
    const custSearchInput = document.getElementById('cust-search');
    if (custSearchInput) custSearchInput.value = '';
    this.searchQuery = '';

    // 3. ASYNCHRONOUS BACKGROUND PERSISTENCE (Never blocks the POS)
    (async () => {
      try {
        if (typeof navigator !== 'undefined' && !navigator.onLine) {
          if (window.OfflineQueue) {
            await OfflineQueue.savePendingCustomer({
              name,
              mobile: cleanMobile,
              sponsor_mobile: effectiveSponsorMobile
            });
            if (window.OfflineSync) window.OfflineSync.updateUI();
          }
          return;
        }

        // Try API
        let serverCust = null;
        try {
          const res = await API.createCustomer({
            name,
            mobile: cleanMobile,
            sponsor_mobile: effectiveSponsorMobile
          });
          serverCust = (res && res.customer) ? res.customer : res;
        } catch (apiErr) {
          if (apiErr.message && apiErr.message.toLowerCase().includes('already exists')) {
            try {
              const existingCust = await API.getCustomerByMobile(cleanMobile);
              if (existingCust) serverCust = existingCust;
            } catch (e) {}
          } else if (window.OfflineQueue) {
            // Network failure or timeout -> save into offline queue
            await OfflineQueue.savePendingCustomer({
              name,
              mobile: cleanMobile,
              sponsor_mobile: sponsor_mobile || null
            });
            if (window.OfflineSync) window.OfflineSync.updateUI();
            return;
          }
        }

        if (serverCust && serverCust.id) {
          // Re-link real ID into memory and POS
          optimisticCust.id = serverCust.id;
          optimisticCust.is_offline = false;
          if (serverCust.sponsor_name) optimisticCust.sponsor_name = serverCust.sponsor_name;
          if (serverCust.sponsor_mobile) optimisticCust.sponsor_mobile = serverCust.sponsor_mobile;

          if (window.POS && window.POS.customer && window.POS.customer.mobile === cleanMobile) {
            window.POS.customer.id = serverCust.id;
            window.POS.customer.is_offline = false;
          }

          if (window.OfflineQueue) {
            await OfflineQueue.updatePendingBillsCustomerId(tempId, serverCust.id);
          }
        }
      } catch (bgErr) {
        console.warn('Background customer sync notice:', bgErr);
      }
    })();
  },

  async viewLineage(customerId, customerName) {
    if (window.FeatureFlags && !FeatureFlags.isCustomerNetworkEnabled()) {
      if (window.POS) {
        POS.showToast('Customer Network features are currently disabled in Settings.', 'info');
      }
      return;
    }
    const titleEl = document.getElementById('lineage-modal-title');
    const container = document.getElementById('lineage-tree-container');
    const modal = document.getElementById('lineage-modal');

    if (titleEl) titleEl.textContent = `5-Gen Lineage: ${customerName}`;
    if (container) container.innerHTML = `<div style="text-align: center; padding: 20px; color: #64748b;"><i class="fa-solid fa-spinner fa-spin"></i> Loading tree...</div>`;

    try {
      const res = await API.getCustomerLineage(customerId);
      const lineage = Array.isArray(res) ? res : (res.lineage || []);
      if (!lineage || lineage.length === 0) {
        if (container) container.innerHTML = `<div style="text-align: center; padding: 20px; color: #64748b;">No upline data found for this customer.</div>`;
      } else {
        const COMMISSION_LABELS = [
          { title: 'Self (Buyer)', pct: '30%' },
          { title: 'Gen 1 (Direct Sponsor)', pct: '20%' },
          { title: 'Gen 2 Upline', pct: '20%' },
          { title: 'Gen 3 Upline', pct: '10%' },
          { title: 'Gen 4 Upline', pct: '10%' },
          { title: 'Gen 5 Upline', pct: '10%' }
        ];

        container.innerHTML = `
          <div class="flex flex-col gap-2">
            ${res.lineage.map(node => {
              const isSelf = node.level === 0;
              const rule = COMMISSION_LABELS[node.level] || { title: `Gen ${node.level}`, pct: '10%' };

              return `
                <div class="${isSelf ? 'bg-emerald-50 dark:bg-emerald-950/40 border-emerald-300 dark:border-emerald-800' : 'bg-blue-50/50 dark:bg-slate-800 border-blue-200 dark:border-slate-700'} border rounded-xl p-3 flex items-center justify-between">
                  <div class="flex items-center gap-3">
                    <div class="w-8 h-8 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 flex items-center justify-center font-bold text-xs ${isSelf ? 'text-emerald-600 dark:text-emerald-400' : 'text-blue-600 dark:text-blue-400'}">
                      ${isSelf ? 'YOU' : `G${node.level}`}
                    </div>
                    <div>
                      <div class="font-bold text-slate-800 dark:text-white text-sm">${node.name}</div>
                      <div class="mono text-xs text-slate-500 dark:text-slate-400">Mobile: ${node.mobile}</div>
                    </div>
                  </div>
                  <div class="text-right">
                    <span class="badge-offline bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-300 border-slate-300 dark:border-slate-700 text-xs">
                      ${rule.title} (${rule.pct})
                    </span>
                  </div>
                </div>
              `;
            }).join('')}
          </div>
        `;
      }

      if (modal) modal.classList.add('show');
    } catch (err) {
      POS.showToast(err.message || 'Failed to fetch lineage', 'error');
    }
  },

  closeLineageModal() {
    const modal = document.getElementById('lineage-modal');
    if (modal) modal.classList.remove('show');
  },

  selectForPOS(customerId) {
    if (window.WorkspaceSwitcher && window.WorkspaceSwitcher.currentWorkspace === 'ADMIN') {
      if (window.POS && typeof window.POS.showToast === 'function') {
        window.POS.showToast('Billing (POS) is restricted to the Staff Portal.', 'warning');
      }
      return;
    }
    const c = this.customers.find(item => item.id === customerId);
    if (c) {
      POS.setCustomer(c);
      const searchInput = document.getElementById('pos-customer-search');
      if (searchInput) searchInput.value = c.name;
      // Switch tab to POS Billing screen
      if (window.App) {
        window.App.switchTab('pos');
      }
    }
  },

  // =========================================================================
  // COLLECT PENDING DUES (KHATA INSTALLMENTS & MLM UNLOCK)
  // =========================================================================

  activeDuesCustomerId: null,

  openCollectDuesModalFromPOS() {
    if (POS.customer) {
      this.openCollectDuesModal(POS.customer.id);
    }
  },

  async openCollectDuesModal(customerId) {
    try {
      this.activeDuesCustomerId = customerId;
      const res = await API.getUnpaidInvoices(customerId);
      const invoices = Array.isArray(res) ? res : (res.invoices || []);
      const totalPendingPaise = res.total_pending_paise !== undefined 
        ? Number(res.total_pending_paise) 
        : invoices.reduce((sum, inv) => sum + parseInt(inv.balance_due || 0, 10), 0);
      const totalPendingRupees = res.total_pending_rupees !== undefined
        ? Number(res.total_pending_rupees)
        : parseFloat((totalPendingPaise / 100).toFixed(2));

      if (totalPendingPaise === 0) {
        const custInList = this.customers.find(c => Number(c.id) === Number(customerId));
        if (custInList && Number(custInList.pending_balance || 0) !== 0) {
          custInList.pending_balance = 0;
          this.applyFilters();
        }
        if (POS.customer && Number(POS.customer.id) === Number(customerId)) {
          POS.customer.pending_balance = 0;
          const dueAlert = document.getElementById('pos-customer-due-alert');
          if (dueAlert) dueAlert.classList.add('hidden');
        }
      }

      const customer = this.customers.find(c => Number(c.id) === Number(customerId)) || (Number(POS.customer?.id) === Number(customerId) ? POS.customer : null);

      const modal = document.getElementById('collect-dues-modal');
      const nameEl = document.getElementById('collect-dues-customer-name');
      const mobileEl = document.getElementById('collect-dues-customer-mobile');
      const totalDueEl = document.getElementById('collect-dues-total-pending');
      const countEl = document.getElementById('collect-dues-invoice-count');
      const listEl = document.getElementById('collect-dues-invoices-list');
      const amountInput = document.getElementById('collect-dues-amount-input');
      const noteInput = document.getElementById('collect-dues-note-input');

      if (nameEl) nameEl.textContent = customer ? customer.name : `Customer #${customerId}`;
      if (mobileEl) mobileEl.textContent = customer?.mobile ? `+91 ${customer.mobile}` : '';
      if (totalDueEl) totalDueEl.textContent = API.formatINR(totalPendingPaise);
      if (countEl) countEl.textContent = `${invoices.length} Unpaid Bill${invoices.length === 1 ? '' : 's'}`;

      if (listEl) {
        if (invoices.length === 0) {
          listEl.innerHTML = '<div class="text-xs text-slate-400 py-3 text-center">No pending unpaid invoices.</div>';
        } else {
          listEl.innerHTML = invoices.map(inv => `
            <div class="bg-slate-900/90 border border-slate-700/60 p-2.5 rounded-lg flex items-center justify-between text-xs">
              <div>
                <div class="font-bold text-white flex items-center gap-2">
                  <span>${inv.invoice_no}</span>
                  <span class="badge-offline text-[9px] py-0 px-1.5 ${inv.payment_status === 'UNPAID' ? 'bg-rose-500/20 text-rose-300 border-rose-500/30' : 'bg-amber-500/20 text-amber-300 border-amber-500/30'}">
                    ${inv.payment_status}
                  </span>
                </div>
                <div class="text-[10px] text-slate-400 mt-0.5">${new Date(inv.created_at).toLocaleDateString('en-IN')}</div>
              </div>
              <div class="text-right">
                <div class="font-mono font-bold text-rose-400">${API.formatINR(inv.balance_due)} Due</div>
                <div class="text-[10px] text-slate-400">Total: ${API.formatINR(inv.final_total)}</div>
              </div>
            </div>
          `).join('');
        }
      }

      if (amountInput) {
        amountInput.value = totalPendingRupees > 0 ? totalPendingRupees : '';
        amountInput.max = totalPendingRupees;
      }
      if (noteInput) noteInput.value = '';

      if (modal) modal.classList.add('show');
      setTimeout(() => {
        if (amountInput) amountInput.focus();
      }, 100);
    } catch (err) {
      POS.showToast(err.message || 'Failed to fetch pending invoices', 'error');
    }
  },

  closeCollectDuesModal() {
    const modal = document.getElementById('collect-dues-modal');
    if (modal) modal.classList.remove('show');
    this.activeDuesCustomerId = null;
  },

  async submitDuesPayment() {
    if (this.isSubmittingDues) return;
    if (!this.activeDuesCustomerId) return;
    const customerId = this.activeDuesCustomerId;
    const amountInput = document.getElementById('collect-dues-amount-input');
    const noteInput = document.getElementById('collect-dues-note-input');
    const submitBtn = document.getElementById('collect-dues-submit-btn');

    const amount = parseFloat(amountInput.value);
    if (isNaN(amount) || amount <= 0) {
      POS.showToast('Please enter a valid payment amount', 'warning');
      if (amountInput) amountInput.focus();
      return;
    }

    this.isSubmittingDues = true;
    if (submitBtn) {
      submitBtn.disabled = true;
      submitBtn.innerHTML = '<i class="fa-solid fa-spinner fa-spin"></i> Processing...';
    }

    const clientTxnId = `PAY-${customerId}-${Date.now()}-${Math.random().toString(36).substring(2, 7).toUpperCase()}`;

    try {
      const res = await API.payCustomerDues(
        customerId,
        amount,
        noteInput ? noteInput.value.trim() : '',
        clientTxnId
      );

      if (res && res.duplicate) {
        POS.showToast('Payment was already processed previously (Idempotent response).', 'info');
      }

      const remainingPaise = res?.data?.remaining_pending_paise !== undefined
        ? Number(res.data.remaining_pending_paise)
        : 0;

      // Close modal now that backend payment succeeded
      this.closeCollectDuesModal();

      // Update in-memory customer in Customers list immediately
      const targetInList = this.customers.find(c => Number(c.id) === Number(customerId));
      if (targetInList) {
        targetInList.pending_balance = remainingPaise;
      }

      // Update active POS customer and warning banner immediately
      if (POS.customer && Number(POS.customer.id) === Number(customerId)) {
        POS.customer.pending_balance = remainingPaise;
        const dueAlert = document.getElementById('pos-customer-due-alert');
        const dueAmountEl = document.getElementById('pos-customer-due-amount');

        if (dueAlert && dueAmountEl) {
          if (remainingPaise <= 0) {
            dueAlert.classList.add('hidden');
          } else {
            dueAlert.classList.remove('hidden');
            dueAmountEl.textContent = API.formatINR(remainingPaise);
          }
        }
      }

      if (remainingPaise <= 0) {
        POS.showToast(res.message || '✅ All pending dues cleared for customer!', 'success');
      } else {
        POS.showToast(`Partial payment recorded. Remaining dues: ${API.formatINR(remainingPaise)}`, 'info');
      }

      // Update UI customer list if currently open
      this.applyFilters();

      // Non-blocking refresh of affected customer's balance from backend to guarantee authoritative consistency
      if (typeof API !== 'undefined' && API.getCustomerById) {
        API.getCustomerById(customerId).then(freshCust => {
          if (freshCust) {
            const idx = this.customers.findIndex(c => Number(c.id) === Number(customerId));
            if (idx !== -1) {
              this.customers[idx] = { 
                ...this.customers[idx], 
                ...freshCust,
                pending_balance: Number(freshCust.pending_balance || 0)
              };
            }
            if (POS.customer && Number(POS.customer.id) === Number(customerId)) {
              POS.customer.pending_balance = Number(freshCust.pending_balance || 0);
              const alertEl = document.getElementById('pos-customer-due-alert');
              const amtEl = document.getElementById('pos-customer-due-amount');
              if (alertEl && amtEl) {
                if (POS.customer.pending_balance <= 0) {
                  alertEl.classList.add('hidden');
                } else {
                  alertEl.classList.remove('hidden');
                  amtEl.textContent = API.formatINR(POS.customer.pending_balance);
                }
              }
            }
            this.applyFilters();
          }
        }).catch(err => {
          console.warn('Background customer balance refresh error:', err);
        });
      }
    } catch (err) {
      // Failed payment must NEVER hide or clear the warning
      POS.showToast(err.message || 'Payment recording failed', 'error');
    } finally {
      this.isSubmittingDues = false;
      if (submitBtn) {
        submitBtn.disabled = false;
        submitBtn.innerHTML = '<i class="fa-solid fa-check mr-1.5"></i> Record Payment';
      }
    }
  },

  // ==========================================
  // CUSTOMER PURCHASE HISTORY & BILLS MANAGER
  // ==========================================
  historyState: {
    customerId: null,
    customer: null,
    summary: null,
    invoices: [],
    pagination: { page: 1, limit: 10, total_count: 0, total_pages: 1 },
    filters: {
      search: '',
      status: 'ALL',
      dateRange: 'all',
      startDate: '',
      endDate: ''
    },
    isLoading: false
  },

  bindHistoryEvents() {
    if (this._historyEventsBound) return;
    this._historyEventsBound = true;

    // Search filter with debounce
    const searchInput = document.getElementById('hist-filter-search');
    if (searchInput) {
      let searchTimeout = null;
      searchInput.addEventListener('input', (e) => {
        clearTimeout(searchTimeout);
        searchTimeout = setTimeout(() => {
          this.historyState.filters.search = e.target.value.trim();
          this.historyState.pagination.page = 1;
          this.loadHistoryInvoices();
        }, 250);
      });
    }

    // Status filter buttons
    document.querySelectorAll('.hist-status-btn').forEach(btn => {
      btn.addEventListener('click', (e) => {
        const status = e.currentTarget.getAttribute('data-status') || 'ALL';
        this.historyState.filters.status = status;
        this.historyState.pagination.page = 1;
        document.querySelectorAll('.hist-status-btn').forEach(b => {
          b.classList.remove('active-filter', 'bg-blue-600', 'text-white');
          b.classList.add('text-slate-600', 'dark:text-slate-300');
        });
        e.currentTarget.classList.add('active-filter', 'bg-blue-600', 'text-white');
        e.currentTarget.classList.remove('text-slate-600', 'dark:text-slate-300');
        this.loadHistoryInvoices();
      });
    });

    // Date range dropdown
    const dateSelect = document.getElementById('hist-filter-daterange');
    if (dateSelect) {
      dateSelect.addEventListener('change', (e) => {
        const val = e.target.value;
        this.historyState.filters.dateRange = val;
        const customContainer = document.getElementById('hist-custom-date-container');
        if (val === 'custom') {
          if (customContainer) customContainer.classList.remove('hidden');
        } else {
          if (customContainer) customContainer.classList.add('hidden');
          this.historyState.pagination.page = 1;
          this.loadHistoryInvoices();
        }
      });
    }

    // Custom date apply
    const applyDateBtn = document.getElementById('hist-apply-custom-date');
    if (applyDateBtn) {
      applyDateBtn.addEventListener('click', () => {
        const start = document.getElementById('hist-start-date')?.value;
        const end = document.getElementById('hist-end-date')?.value;
        if (!start || !end) {
          if (typeof POS !== 'undefined' && POS.showToast) {
            POS.showToast('Please select both start and end dates', 'warning');
          }
          return;
        }
        this.historyState.filters.startDate = start;
        this.historyState.filters.endDate = end;
        this.historyState.pagination.page = 1;
        this.loadHistoryInvoices();
      });
    }

    // Close on backdrop click
    const modal = document.getElementById('customer-history-modal');
    if (modal) {
      modal.addEventListener('click', (e) => {
        if (e.target === modal) {
          this.closePurchaseHistoryModal();
        }
      });
    }

    // Close on Escape key
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') {
        const histModal = document.getElementById('customer-history-modal');
        if (histModal && histModal.classList.contains('show')) {
          this.closePurchaseHistoryModal();
        }
      }
    });
  },

  async openPurchaseHistoryModal(customerId) {
    const id = Number(customerId);
    if (!id || isNaN(id)) return;

    this.historyState.customerId = id;
    this.historyState.filters = {
      search: '',
      status: 'ALL',
      dateRange: 'all',
      startDate: '',
      endDate: ''
    };
    this.historyState.pagination.page = 1;

    // Reset filter controls in DOM
    const searchInput = document.getElementById('hist-filter-search');
    if (searchInput) searchInput.value = '';

    document.querySelectorAll('.hist-status-btn').forEach(b => {
      const isAll = b.getAttribute('data-status') === 'ALL';
      if (isAll) {
        b.classList.add('active-filter', 'bg-blue-600', 'text-white');
        b.classList.remove('text-slate-600', 'dark:text-slate-300');
      } else {
        b.classList.remove('active-filter', 'bg-blue-600', 'text-white');
        b.classList.add('text-slate-600', 'dark:text-slate-300');
      }
    });

    const dateSelect = document.getElementById('hist-filter-daterange');
    if (dateSelect) dateSelect.value = 'all';

    const customDateContainer = document.getElementById('hist-custom-date-container');
    if (customDateContainer) customDateContainer.classList.add('hidden');

    this.closeInvoiceDetailView();
    this.closePaymentsDetailView();

    // Show modal
    const modal = document.getElementById('customer-history-modal');
    if (modal) modal.classList.add('show');

    // Display skeleton loaders
    document.getElementById('history-modal-customer-name').textContent = 'Loading Customer...';
    document.getElementById('history-modal-customer-id').textContent = `ID: #${id}`;
    document.getElementById('history-modal-customer-mobile').textContent = '--';
    document.getElementById('history-modal-customer-joined').textContent = '--';

    document.getElementById('hist-stat-bills').innerHTML = '<span class="animate-pulse text-slate-400">...</span>';
    document.getElementById('hist-stat-value').innerHTML = '<span class="animate-pulse text-blue-400">...</span>';
    document.getElementById('hist-stat-paid').innerHTML = '<span class="animate-pulse text-emerald-400">...</span>';
    document.getElementById('hist-stat-due').innerHTML = '<span class="animate-pulse text-rose-400">...</span>';
    document.getElementById('hist-stat-pending-bills').innerHTML = '<span class="animate-pulse text-amber-400">...</span>';
    document.getElementById('hist-stat-last-date').textContent = 'Loading...';

    const tbody = document.getElementById('history-table-tbody');
    if (tbody) {
      tbody.innerHTML = `
        <tr>
          <td colspan="11" class="text-center p-8 text-slate-500 dark:text-slate-400">
            <i class="fa-solid fa-circle-notch fa-spin mr-2 text-blue-500 text-lg"></i>
            <span>Loading customer purchase history...</span>
          </td>
        </tr>
      `;
    }

    // Load summary and first invoice page in parallel
    await Promise.all([
      this.loadHistorySummary(),
      this.loadHistoryInvoices()
    ]);
  },

  async loadHistorySummary() {
    try {
      const res = await API.getCustomerHistorySummary(this.historyState.customerId);
      if (!res || !res.success) return;

      const c = res.customer || {};
      const s = res.summary || {};

      this.historyState.customer = c;
      this.historyState.summary = s;

      document.getElementById('history-modal-customer-name').textContent = c.name || 'Unnamed Customer';
      document.getElementById('history-modal-customer-id').textContent = `ID: #${c.id}`;
      document.getElementById('history-modal-customer-mobile').textContent = c.mobile || 'No Mobile';
      document.getElementById('history-modal-customer-joined').textContent = c.created_at 
        ? new Date(c.created_at).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' })
        : 'N/A';

      document.getElementById('hist-stat-bills').textContent = s.total_bills || 0;
      document.getElementById('hist-stat-value').textContent = API.formatINR(s.total_purchase_value || 0);
      document.getElementById('hist-stat-paid').textContent = API.formatINR(s.total_paid || 0);
      document.getElementById('hist-stat-due').textContent = API.formatINR(s.total_outstanding || 0);
      document.getElementById('hist-stat-pending-bills').textContent = s.total_pending_bills || 0;
      document.getElementById('hist-stat-last-date').textContent = s.last_purchase_date
        ? new Date(s.last_purchase_date).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' })
        : 'Never';
    } catch (err) {
      console.error('Failed to load customer history summary:', err);
      document.getElementById('hist-stat-bills').textContent = '0';
      document.getElementById('hist-stat-value').textContent = '₹0.00';
      document.getElementById('hist-stat-paid').textContent = '₹0.00';
      document.getElementById('hist-stat-due').textContent = '₹0.00';
      document.getElementById('hist-stat-pending-bills').textContent = '0';
      document.getElementById('hist-stat-last-date').textContent = 'Error';
    }
  },

  async loadHistoryInvoices() {
    this.historyState.isLoading = true;
    const tbody = document.getElementById('history-table-tbody');
    if (tbody) {
      tbody.innerHTML = `
        <tr>
          <td colspan="11" class="text-center p-8 text-slate-500 dark:text-slate-400">
            <i class="fa-solid fa-circle-notch fa-spin mr-2 text-blue-500 text-lg"></i>
            <span>Loading invoices...</span>
          </td>
        </tr>
      `;
    }

    try {
      const res = await API.getCustomerHistory(this.historyState.customerId, {
        page: this.historyState.pagination.page,
        limit: this.historyState.pagination.limit,
        search: this.historyState.filters.search,
        status: this.historyState.filters.status,
        dateRange: this.historyState.filters.dateRange,
        startDate: this.historyState.filters.startDate,
        endDate: this.historyState.filters.endDate
      });

      this.historyState.invoices = (res && res.invoices) ? res.invoices : [];
      this.historyState.pagination = (res && res.pagination) ? res.pagination : { page: 1, limit: 10, total_count: 0, total_pages: 1 };

      this.renderHistoryTable();
      this.updateHistoryPagination();
    } catch (err) {
      console.error('Failed to load customer history invoices:', err);
      if (tbody) {
        tbody.innerHTML = `
          <tr>
            <td colspan="11" class="text-center p-8 text-rose-500">
              <i class="fa-solid fa-triangle-exclamation mr-2 text-lg"></i>
              <span>Error loading purchase history: ${escapeHtml(err.message || 'Server error')}</span>
            </td>
          </tr>
        `;
      }
    } finally {
      this.historyState.isLoading = false;
    }
  },

  renderHistoryTable() {
    const tbody = document.getElementById('history-table-tbody');
    if (!tbody) return;

    const list = this.historyState.invoices || [];

    if (list.length === 0) {
      tbody.innerHTML = `
        <tr>
          <td colspan="11" class="text-center p-12 text-slate-500 dark:text-slate-400">
            <div class="w-12 h-12 rounded-2xl bg-slate-100 dark:bg-slate-800 flex items-center justify-center mx-auto mb-3 text-slate-400 text-xl">
              <i class="fa-solid fa-receipt"></i>
            </div>
            <div class="font-bold text-sm text-slate-700 dark:text-slate-200">No purchase records found</div>
            <div class="text-xs text-slate-400 mt-1">This customer does not have any invoices matching your selected filters.</div>
          </td>
        </tr>
      `;
      return;
    }

    tbody.innerHTML = list.map((inv, idx) => {
      const duePaise = Number(inv.balance_due || 0);
      const paidPaise = Number(inv.amount_paid || 0);
      const isPaid = inv.payment_status === 'PAID' || duePaise <= 0;
      const isPartial = inv.payment_status === 'PARTIAL' || (duePaise > 0 && paidPaise > 0);

      let statusBadge = '';
      if (isPaid) {
        statusBadge = `<span class="badge-offline bg-emerald-50 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300 border-emerald-300 dark:border-emerald-800 text-[10px] font-bold">PAID</span>`;
      } else if (isPartial) {
        statusBadge = `<span class="badge-offline bg-amber-50 dark:bg-amber-950/60 text-amber-700 dark:text-amber-300 border-amber-300 dark:border-amber-800 text-[10px] font-bold">PARTIAL</span>`;
      } else {
        statusBadge = `<span class="badge-offline bg-rose-50 dark:bg-rose-950/60 text-rose-700 dark:text-rose-300 border-rose-300 dark:border-rose-800 text-[10px] font-bold">UNPAID</span>`;
      }

      const itemCount = inv.item_count || (inv.items ? inv.items.length : 0);
      const totalQty = inv.total_quantity || itemCount;

      const dateStr = inv.created_at
        ? new Date(inv.created_at).toLocaleString('en-IN', {
            dateStyle: 'medium',
            timeStyle: 'short'
          })
        : '-';

      return `
        <tr class="hover:bg-slate-50 dark:hover:bg-slate-800/40 transition-colors">
          <td class="p-3 font-mono font-bold text-blue-600 dark:text-blue-400">
            ${escapeHtml(inv.invoice_no)}
          </td>
          <td class="p-3 text-slate-600 dark:text-slate-300 whitespace-nowrap">
            ${dateStr}
          </td>
          <td class="p-3 text-slate-600 dark:text-slate-300">
            <span class="inline-flex items-center gap-1 font-semibold text-[11px] bg-slate-100 dark:bg-slate-800 px-2 py-0.5 rounded-full">
              <i class="fa-solid fa-box text-[10px] text-slate-400"></i> ${itemCount} items (${totalQty} pcs)
            </span>
          </td>
          <td class="p-3 font-mono text-slate-600 dark:text-slate-300">
            ${API.formatINR(inv.subtotal || 0)}
          </td>
          <td class="p-3 font-mono text-slate-600 dark:text-slate-300">
            ${API.formatINR(inv.gst_total || 0)}
          </td>
          <td class="p-3 font-mono text-slate-500 dark:text-slate-400">
            ${API.formatINR(inv.discount_amount || 0)}
          </td>
          <td class="p-3 font-mono font-bold text-slate-900 dark:text-white">
            ${API.formatINR(inv.final_total || 0)}
          </td>
          <td class="p-3 font-mono font-bold text-emerald-600 dark:text-emerald-400">
            ${API.formatINR(inv.amount_paid || 0)}
          </td>
          <td class="p-3 font-mono font-bold ${duePaise > 0 ? 'text-rose-600 dark:text-rose-400' : 'text-slate-400'}">
            ${API.formatINR(duePaise)}
          </td>
          <td class="p-3 whitespace-nowrap">
            ${statusBadge}
          </td>
          <td class="p-3 text-center">
            <div class="flex items-center justify-center gap-1.5 flex-wrap">
              <button class="btn btn-secondary py-1 px-2.5 text-[11px] font-semibold text-blue-600 dark:text-blue-400 hover:bg-blue-50 dark:hover:bg-slate-700" onclick="Customers.viewHistoryInvoice(${inv.id})" title="View Purchased Products & Line Items">
                <i class="fa-solid fa-eye mr-1"></i> View Bill
              </button>
              <button class="btn btn-secondary py-1 px-2.5 text-[11px] font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-700" onclick="Customers.printHistoryInvoice(${inv.id})" title="Print Receipt / Bill">
                <i class="fa-solid fa-print mr-1"></i> Print
              </button>
              <button class="btn btn-secondary py-1 px-2.5 text-[11px] font-semibold text-emerald-600 dark:text-emerald-400 hover:bg-emerald-50 dark:hover:bg-slate-700" onclick="Customers.viewHistoryPayments(${inv.id})" title="View Payment History & Khata Reconciliation">
                <i class="fa-solid fa-receipt mr-1"></i> Payments
              </button>
            </div>
          </td>
        </tr>
      `;
    }).join('');
  },

  updateHistoryPagination() {
    const p = this.historyState.pagination;
    const total = p.total_count || 0;
    const page = p.page || 1;
    const limit = p.limit || 10;
    const totalPages = p.total_pages || 1;

    const from = total === 0 ? 0 : (page - 1) * limit + 1;
    const to = Math.min(page * limit, total);

    const infoEl = document.getElementById('history-page-info');
    if (infoEl) {
      infoEl.textContent = `Showing ${from} - ${to} of ${total} invoices`;
    }

    const numEl = document.getElementById('hist-page-number');
    if (numEl) {
      numEl.textContent = `Page ${page} of ${totalPages}`;
    }

    const prevBtn = document.getElementById('hist-prev-page-btn');
    if (prevBtn) prevBtn.disabled = page <= 1;

    const nextBtn = document.getElementById('hist-next-page-btn');
    if (nextBtn) nextBtn.disabled = page >= totalPages;
  },

  prevHistoryPage() {
    if (this.historyState.pagination.page > 1) {
      this.historyState.pagination.page--;
      this.loadHistoryInvoices();
    }
  },

  nextHistoryPage() {
    if (this.historyState.pagination.page < this.historyState.pagination.total_pages) {
      this.historyState.pagination.page++;
      this.loadHistoryInvoices();
    }
  },

  resetHistoryFilters() {
    this.historyState.filters = {
      search: '',
      status: 'ALL',
      dateRange: 'all',
      startDate: '',
      endDate: ''
    };
    this.historyState.pagination.page = 1;

    const searchInput = document.getElementById('hist-filter-search');
    if (searchInput) searchInput.value = '';

    document.querySelectorAll('.hist-status-btn').forEach(b => {
      if (b.getAttribute('data-status') === 'ALL') {
        b.classList.add('active-filter', 'bg-blue-600', 'text-white');
        b.classList.remove('text-slate-600', 'dark:text-slate-300');
      } else {
        b.classList.remove('active-filter', 'bg-blue-600', 'text-white');
        b.classList.add('text-slate-600', 'dark:text-slate-300');
      }
    });

    const dateSelect = document.getElementById('hist-filter-daterange');
    if (dateSelect) dateSelect.value = 'all';

    const customContainer = document.getElementById('hist-custom-date-container');
    if (customContainer) customContainer.classList.add('hidden');

    this.loadHistoryInvoices();
  },

  refreshCurrentHistory() {
    if (!this.historyState.customerId) return;
    this.loadHistorySummary();
    this.loadHistoryInvoices();
  },

  closePurchaseHistoryModal() {
    const modal = document.getElementById('customer-history-modal');
    if (modal) modal.classList.remove('show');
    this.closeInvoiceDetailView();
    this.closePaymentsDetailView();
  },

  async viewHistoryInvoice(invoiceId) {
    try {
      this.closePaymentsDetailView();
      const customerId = this.historyState.customerId;
      const res = await API.getCustomerHistoryInvoice(customerId, invoiceId);
      if (!res || !res.success) throw new Error('Could not fetch invoice details');

      const inv = res.invoice;
      const items = res.items || [];

      const titleEl = document.getElementById('detail-invoice-title');
      if (titleEl) {
        titleEl.textContent = `Invoice Details: ${inv.invoice_no} (${items.length} Items)`;
      }

      const printBtn = document.getElementById('detail-print-btn');
      if (printBtn) {
        printBtn.onclick = () => this.printHistoryInvoice(inv.id);
      }

      const itemsContainer = document.getElementById('detail-items-container');
      if (itemsContainer) {
        itemsContainer.innerHTML = `
          <table class="w-full text-left border-collapse text-xs mt-2">
            <thead class="bg-slate-200/70 dark:bg-slate-700/70 text-slate-600 dark:text-slate-300 font-bold border-b border-slate-300 dark:border-slate-600">
              <tr>
                <th class="p-2">#</th>
                <th class="p-2">Product Name</th>
                <th class="p-2">SKU / Code</th>
                <th class="p-2 text-right">Quantity</th>
                <th class="p-2 text-right">Unit Price</th>
                <th class="p-2 text-right">GST %</th>
                <th class="p-2 text-right">GST Amount</th>
                <th class="p-2 text-right">Line Total</th>
              </tr>
            </thead>
            <tbody class="divide-y divide-slate-200/80 dark:divide-slate-700">
              ${items.map((it, i) => `
                <tr class="hover:bg-white/80 dark:hover:bg-slate-700/50">
                  <td class="p-2 text-slate-400">${i + 1}</td>
                  <td class="p-2 font-semibold text-slate-800 dark:text-white">${escapeHtml(it.product_name)}</td>
                  <td class="p-2 font-mono text-slate-500">${escapeHtml(it.sku || '-')}</td>
                  <td class="p-2 text-right font-bold text-slate-800 dark:text-white">${it.quantity}</td>
                  <td class="p-2 text-right font-mono">${API.formatINR(it.selling_price)}</td>
                  <td class="p-2 text-right font-mono">${it.gst_rate}%</td>
                  <td class="p-2 text-right font-mono text-slate-600 dark:text-slate-400">${API.formatINR(it.item_gst)}</td>
                  <td class="p-2 text-right font-mono font-bold text-slate-900 dark:text-white">${API.formatINR(it.item_total)}</td>
                </tr>
              `).join('')}
            </tbody>
          </table>
        `;
      }

      const summaryContainer = document.getElementById('detail-summary-container');
      if (summaryContainer) {
        summaryContainer.innerHTML = `
          <div class="flex items-center gap-4">
            <div>
              <span class="text-slate-400">Subtotal:</span>
              <strong class="ml-1 font-mono">${API.formatINR(inv.subtotal)}</strong>
            </div>
            <div>
              <span class="text-slate-400">Total GST:</span>
              <strong class="ml-1 font-mono">${API.formatINR(inv.gst_total)}</strong>
            </div>
            <div>
              <span class="text-slate-400">Discount:</span>
              <strong class="ml-1 font-mono text-amber-600">${API.formatINR(inv.discount_amount || 0)}</strong>
            </div>
          </div>
          <div class="flex items-center gap-4 mt-2 sm:mt-0 font-bold">
            <div>
              <span>Final Total:</span>
              <span class="ml-1 font-mono text-blue-600 text-sm">${API.formatINR(inv.final_total)}</span>
            </div>
            <div>
              <span class="text-emerald-600">Paid:</span>
              <span class="ml-1 font-mono text-emerald-600">${API.formatINR(inv.amount_paid)}</span>
            </div>
            <div>
              <span class="${Number(inv.balance_due) > 0 ? 'text-rose-600' : 'text-slate-400'}">Balance Due:</span>
              <span class="ml-1 font-mono ${Number(inv.balance_due) > 0 ? 'text-rose-600' : 'text-slate-400'}">${API.formatINR(inv.balance_due)}</span>
            </div>
          </div>
        `;
      }

      const detailView = document.getElementById('history-invoice-detail-view');
      if (detailView) {
        detailView.classList.remove('hidden');
        detailView.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
      }
    } catch (err) {
      console.error('Failed to view invoice detail:', err);
      if (typeof POS !== 'undefined' && POS.showToast) {
        POS.showToast(err.message || 'Could not load invoice details', 'error');
      }
    }
  },

  closeInvoiceDetailView() {
    const detailView = document.getElementById('history-invoice-detail-view');
    if (detailView) detailView.classList.add('hidden');
  },

  async viewHistoryPayments(invoiceId) {
    try {
      this.closeInvoiceDetailView();
      const customerId = this.historyState.customerId;
      const res = await API.getCustomerHistoryPayments(customerId, invoiceId);
      if (!res || !res.success) throw new Error('Could not fetch payment history');

      const inv = res.invoice;
      const payments = res.payments || [];
      const recon = res.reconciliation || {};

      const titleEl = document.getElementById('payments-detail-title');
      if (titleEl) {
        titleEl.textContent = `Payment History & Khata: ${inv.invoice_no}`;
      }

      const recContainer = document.getElementById('payments-records-container');
      if (recContainer) {
        if (payments.length === 0) {
          recContainer.innerHTML = `
            <div class="p-4 text-center text-slate-500 dark:text-slate-400 text-xs">
              <i class="fa-solid fa-receipt mr-1 text-slate-400"></i> No payment records recorded for this invoice yet.
            </div>
          `;
        } else {
          recContainer.innerHTML = `
            <table class="w-full text-left border-collapse text-xs mt-2">
              <thead class="bg-emerald-100/60 dark:bg-emerald-950/40 text-emerald-900 dark:text-emerald-200 font-bold border-b border-emerald-200 dark:border-emerald-800">
                <tr>
                  <th class="p-2">#</th>
                  <th class="p-2">Payment Date & Time</th>
                  <th class="p-2 text-right">Amount Received</th>
                  <th class="p-2">Payment Method</th>
                  <th class="p-2">Payment Note / Reference</th>
                </tr>
              </thead>
              <tbody class="divide-y divide-slate-200/80 dark:divide-slate-700">
                ${payments.map((p, i) => `
                  <tr class="hover:bg-white/80 dark:hover:bg-slate-700/50">
                    <td class="p-2 text-slate-400">${i + 1}</td>
                    <td class="p-2 text-slate-600 dark:text-slate-300 font-mono">
                      ${new Date(p.payment_date || p.created_at || Date.now()).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' })}
                    </td>
                    <td class="p-2 text-right font-mono font-bold text-emerald-600 dark:text-emerald-400">
                      ${API.formatINR(p.amount_received)}
                    </td>
                    <td class="p-2">
                      <span class="inline-flex items-center gap-1 font-semibold text-[11px] bg-slate-100 dark:bg-slate-800 px-2 py-0.5 rounded-full">
                        <i class="fa-solid fa-money-bill-wave text-slate-400 text-[10px]"></i> Cash / Khata Dues
                      </span>
                    </td>
                    <td class="p-2 text-slate-600 dark:text-slate-300">
                      ${escapeHtml(p.payment_note || 'Direct payment')}
                    </td>
                  </tr>
                `).join('')}
              </tbody>
            </table>
          `;
        }
      }

      const reconContainer = document.getElementById('payments-reconciliation-container');
      if (reconContainer) {
        const isFlagged = recon.flagged_for_investigation;
        reconContainer.innerHTML = `
          <div class="flex flex-wrap items-center justify-between gap-3 bg-white dark:bg-slate-800 p-3 rounded-lg border border-slate-200 dark:border-slate-700">
            <div class="flex items-center gap-4">
              <div>
                <span class="text-slate-400">Original Total:</span>
                <strong class="ml-1 font-mono">${API.formatINR(recon.original_bill_total || inv.final_total)}</strong>
              </div>
              <div>
                <span class="text-emerald-600">Total Payments:</span>
                <strong class="ml-1 font-mono text-emerald-600">${API.formatINR(recon.cumulative_payments || 0)}</strong>
              </div>
              <div>
                <span class="${Number(recon.remaining_balance) > 0 ? 'text-rose-600' : 'text-slate-400'}">Remaining Balance:</span>
                <strong class="ml-1 font-mono ${Number(recon.remaining_balance) > 0 ? 'text-rose-600' : 'text-slate-400'}">${API.formatINR(recon.remaining_balance || inv.balance_due)}</strong>
              </div>
            </div>

            <div>
              ${isFlagged ? `
                <span class="badge-offline bg-rose-100 text-rose-700 border-rose-300 text-xs font-bold">
                  <i class="fa-solid fa-flag mr-1"></i> Discrepancy Flagged for Investigation
                </span>
              ` : `
                <span class="badge-offline bg-emerald-50 text-emerald-700 border-emerald-300 text-xs font-bold">
                  <i class="fa-solid fa-circle-check mr-1"></i> Payments Reconciled with Khata
                </span>
              `}
            </div>
          </div>
        `;
      }

      const paymentsView = document.getElementById('history-payments-detail-view');
      if (paymentsView) {
        paymentsView.classList.remove('hidden');
        paymentsView.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
      }
    } catch (err) {
      console.error('Failed to view payments detail:', err);
      if (typeof POS !== 'undefined' && POS.showToast) {
        POS.showToast(err.message || 'Could not load payment records', 'error');
      }
    }
  },

  closePaymentsDetailView() {
    const paymentsView = document.getElementById('history-payments-detail-view');
    if (paymentsView) paymentsView.classList.add('hidden');
  },

  async printHistoryInvoice(invoiceId) {
    try {
      const customerId = this.historyState.customerId;
      const res = await API.getCustomerHistoryInvoice(customerId, invoiceId);
      if (!res || !res.success) throw new Error('Could not fetch invoice for printing');

      const inv = res.invoice;
      const items = res.items || [];
      const payments = res.payments || [];
      const customer = res.customer || this.historyState.customer || {};

      const invoiceData = {
        id: inv.id,
        invoice_no: inv.invoice_no,
        created_at: inv.created_at,
        customer_name: customer.name || 'Customer',
        customer_mobile: customer.mobile || '',
        subtotal: inv.subtotal,
        gst_total: inv.gst_total,
        discount_amount: inv.discount_amount || 0,
        final_total: inv.final_total,
        amount_paid: inv.amount_paid || 0,
        balance_due: inv.balance_due || 0,
        payment_status: inv.payment_status || 'PAID',
        items: items.map(item => ({
          name: item.product_name,
          sku: item.sku,
          quantity: item.quantity,
          selling_price: item.selling_price,
          gst_rate: item.gst_rate,
          item_subtotal: item.item_subtotal,
          item_gst: item.item_gst,
          item_total: item.item_total
        })),
        payments: payments
      };

      if (typeof ReceiptManager !== 'undefined' && ReceiptManager.showReceiptModal) {
        ReceiptManager.showReceiptModal(invoiceData);
      } else {
        window.print();
      }
    } catch (err) {
      console.error('Failed to print invoice:', err);
      if (typeof POS !== 'undefined' && POS.showToast) {
        POS.showToast(err.message || 'Could not load invoice for printing', 'error');
      }
    }
  }
};

const COMMISSION_LABELS = {
  0: { title: 'Self Cashback', pct: '30%' },
  1: { title: 'Gen 1 Direct Upline', pct: '20%' },
  2: { title: 'Gen 2 Upline', pct: '20%' },
  3: { title: 'Gen 3 Upline', pct: '10%' },
  4: { title: 'Gen 4 Upline', pct: '10%' },
  5: { title: 'Gen 5 Upline', pct: '10%' }
};

window.Customers = Customers;

