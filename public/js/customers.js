/**
 * Customer Directory & MLM Sponsor Tree Management
 */

const Customers = {
  customers: [],
  showUnpaidOnly: false,
  searchQuery: '',

  init() {
    this.bindEvents();
    this.loadCustomers();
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
      filtered = filtered.filter(c => c && (c.pending_balance || 0) > 0);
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
      const pendingPaise = c.pending_balance || 0;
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
          <td>
            ${c.sponsor_name ? `
              <div>
                <strong class="text-slate-800 dark:text-slate-200">${c.sponsor_name}</strong>
                <div class="mono text-[11px] text-slate-500 dark:text-slate-400">${c.sponsor_mobile || ''}</div>
              </div>
            ` : `<span class="badge-offline bg-slate-100 dark:bg-slate-800 text-slate-500 dark:text-slate-400 border-slate-300 dark:border-slate-700">Root / None</span>`}
          </td>
          <td>
            <div class="mono font-bold text-emerald-600 dark:text-emerald-400 text-base">
              ${API.formatINR(c.wallet_balance || 0)}
            </div>
          </td>
          <td>
            <div class="mono font-bold ${hasDues ? 'text-rose-600 dark:text-rose-400' : 'text-slate-500 dark:text-slate-400'} text-base">
              ${API.formatINR(pendingPaise)}
            </div>
            ${hasDues ? `<span class="badge-offline text-[10px] bg-rose-100 dark:bg-rose-950/60 text-rose-700 dark:text-rose-300 border-rose-300 dark:border-rose-800">Pending Due</span>` : `<span class="text-[10px] text-emerald-600 dark:text-emerald-400">Clear</span>`}
          </td>
          <td>
            <div class="flex gap-1.5 flex-wrap">
              <!-- Permanent Khata / Ledger Button -->
              <button class="btn py-1 px-2.5 text-xs font-bold ${hasDues ? 'bg-rose-50 dark:bg-rose-950/60 text-rose-700 dark:text-rose-300 border border-rose-300 dark:border-rose-800' : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 border border-slate-300 dark:border-slate-700'}" onclick="Customers.openCollectDuesModal(${typeof c.id === 'number' ? c.id : `'${c.id}'`})" title="${hasDues ? 'Collect Pending Dues' : 'View Customer Khata / Ledger'}">
                <i class="fa-solid fa-book-open mr-1 ${hasDues ? 'text-rose-600 dark:text-rose-400' : 'text-slate-500 dark:text-slate-400'}"></i> Khata
              </button>
              <button class="btn btn-secondary py-1 px-2.5 text-xs" onclick="Customers.viewLineage(${typeof c.id === 'number' ? c.id : `'${c.id}'`}, '${safeName}')" title="View Sponsor Tree">
                <i class="fa-solid fa-sitemap text-blue-600 dark:text-blue-400"></i> Tree
              </button>
              <button class="btn btn-primary py-1 px-2.5 text-xs" onclick="Customers.selectForPOS(${typeof c.id === 'number' ? c.id : `'${c.id}'`})" title="Select for POS Billing">
                <i class="fa-solid fa-check"></i> POS
              </button>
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
    const tempId = `temp_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`;
    const optimisticCust = {
      id: tempId,
      name,
      mobile: cleanMobile,
      sponsor_mobile: sponsor_mobile || null,
      wallet_balance: 0,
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
              sponsor_mobile: sponsor_mobile || null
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
            sponsor_mobile: sponsor_mobile || null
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

      const customer = this.customers.find(c => c.id === customerId) || (POS.customer?.id === customerId ? POS.customer : null);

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
    if (!this.activeDuesCustomerId) return;
    const amountInput = document.getElementById('collect-dues-amount-input');
    const noteInput = document.getElementById('collect-dues-note-input');
    const submitBtn = document.getElementById('collect-dues-submit-btn');

    const amount = parseFloat(amountInput.value);
    if (isNaN(amount) || amount <= 0) {
      POS.showToast('Please enter a valid payment amount', 'warning');
      if (amountInput) amountInput.focus();
      return;
    }

    if (submitBtn) {
      submitBtn.disabled = true;
      submitBtn.innerHTML = '<i class="fa-solid fa-spinner fa-spin"></i> Processing...';
    }

    try {
      const res = await API.payCustomerDues(
        this.activeDuesCustomerId,
        amount,
        noteInput ? noteInput.value.trim() : ''
      );

      POS.showToast(res.message || 'Pending payment recorded successfully!', 'success');
      this.closeCollectDuesModal();

      // Refresh customers list
      await this.loadCustomers();

      // If active customer in POS matches, update their status
      if (POS.customer && POS.customer.id === this.activeDuesCustomerId) {
        const updatedCust = this.customers.find(c => c.id === this.activeDuesCustomerId);
        if (updatedCust) {
          POS.setCustomer(updatedCust);
        }
      }

      if (window.App) {
        window.App.refreshAllData();
      }
    } catch (err) {
      POS.showToast(err.message || 'Payment recording failed', 'error');
    } finally {
      if (submitBtn) {
        submitBtn.disabled = false;
        submitBtn.innerHTML = '<i class="fa-solid fa-check mr-1.5"></i> Record Payment';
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

