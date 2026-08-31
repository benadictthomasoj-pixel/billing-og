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

    // Sponsor input live-typing auto-lookup & verification
    const sponsorInput = document.getElementById('cust-modal-sponsor');
    const hint = document.getElementById('cust-modal-sponsor-hint');
    let sponsorLookupTimeout = null;

    const verifySponsor = async () => {
      if (!sponsorInput || !hint) return;
      const val = sponsorInput.value.trim();

      if (!val) {
        hint.innerHTML = '';
        return;
      }

      try {
        const response = await fetch(`/api/customers/mobile/${encodeURIComponent(val)}`);
        const data = await response.json().catch(() => ({}));
        const customer = Array.isArray(data) ? data[0] : (data.customer || data);

        if (response.ok && customer && customer.name) {
          hint.innerHTML = `<span class="text-emerald"><i class="fa-solid fa-circle-check"></i> Sponsor: ${customer.name}</span>`;
        } else {
          // Suppress global red error toast on 400, 404, or 500 error, show inline red text
          hint.innerHTML = `<span class="text-rose"><i class="fa-solid fa-circle-xmark"></i> Sponsor not found</span>`;
        }
      } catch (e) {
        // Suppress global red error toast on network or server error
        hint.innerHTML = `<span class="text-rose"><i class="fa-solid fa-circle-xmark"></i> Sponsor not found</span>`;
      }
    };

    if (sponsorInput) {
      sponsorInput.addEventListener('input', () => {
        clearTimeout(sponsorLookupTimeout);
        sponsorLookupTimeout = setTimeout(verifySponsor, 300);
      });
      sponsorInput.addEventListener('blur', () => {
        clearTimeout(sponsorLookupTimeout);
        verifySponsor();
      });
    }
  },

  async loadCustomers() {
    try {
      const res = await API.getCustomers();
      this.customers = Array.isArray(res) ? res : (res.customers || []);
      this.applyFilters();
    } catch (err) {
      POS.showToast('Failed to load customers', 'error');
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
    let filtered = this.customers;
    if (this.showUnpaidOnly) {
      filtered = filtered.filter(c => (c.pending_balance || 0) > 0);
    }
    if (this.searchQuery) {
      const q = this.searchQuery.toLowerCase();
      const qDigits = q.replace(/\D/g, '').replace(/^0+/, '');
      filtered = filtered.filter(c => {
        const nameMatch = c.name && c.name.toLowerCase().includes(q);
        const mobileMatch = c.mobile && c.mobile.includes(q);
        const digitsMatch = qDigits && c.mobile && c.mobile.includes(qDigits);
        return nameMatch || mobileMatch || digitsMatch;
      });
    }
    this.renderTable(filtered);
  },

  renderTable(customers) {
    const tbody = document.getElementById('cust-table-tbody');
    const countEl = document.getElementById('cust-total-count');
    if (!tbody) return;

    if (countEl) {
      countEl.textContent = this.showUnpaidOnly 
        ? `${customers.length} Unpaid (${this.customers.length} Total)` 
        : `${customers.length} Customers`;
    }

    if (customers.length === 0) {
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

    tbody.innerHTML = customers.map((c, idx) => {
      const pendingPaise = c.pending_balance || 0;
      const hasDues = pendingPaise > 0;

      return `
        <tr>
          <td style="color: #64748b; font-size: 11px;">${idx + 1}</td>
          <td>
            <div style="font-weight: 600; color: #fff;">${c.name}</div>
            <small style="color: #64748b; font-size: 11px;">Joined: ${new Date(c.created_at).toLocaleDateString('en-IN')}</small>
          </td>
          <td class="mono font-semibold" style="color: #38bdf8;">
            <i class="fa-solid fa-phone" style="font-size: 11px; margin-right: 4px;"></i> ${c.mobile}
          </td>
          <td>
            ${c.sponsor_name ? `
              <div>
                <strong style="color: #e2e8f0;">${c.sponsor_name}</strong>
                <div class="mono" style="font-size: 11px; color: #94a3b8;">${c.sponsor_mobile}</div>
              </div>
            ` : `<span class="badge-offline" style="background: rgba(255,255,255,0.05); color: #94a3b8; border-color: rgba(255,255,255,0.1);">Root / None</span>`}
          </td>
          <td>
            <div class="mono font-bold" style="color: #34d399; font-size: 1.05rem;">
              ${API.formatINR(c.wallet_balance)}
            </div>
          </td>
          <td>
            <div class="mono font-bold ${hasDues ? 'text-rose-400' : 'text-slate-400'}" style="font-size: 1rem;">
              ${API.formatINR(pendingPaise)}
            </div>
            ${hasDues ? `<span class="badge-offline text-[10px] bg-rose-500/10 text-rose-300 border-rose-500/20">Pending Due</span>` : `<span class="text-[10px] text-emerald-400">Clear</span>`}
          </td>
          <td>
            <div style="display: flex; gap: 6px; flex-wrap: wrap;">
              <!-- Permanent Khata / Ledger Button -->
              <button class="btn" style="padding: 5px 10px; font-size: 11px; font-weight: 700; ${hasDues ? 'background: rgba(239, 68, 68, 0.15); color: #f87171; border: 1px solid rgba(239, 68, 68, 0.4);' : 'background: rgba(255, 255, 255, 0.05); color: #94a3b8; border: 1px solid rgba(255, 255, 255, 0.1);'}" onclick="Customers.openCollectDuesModal(${c.id})" title="${hasDues ? 'Collect Pending Dues' : 'View Customer Khata / Ledger'}">
                <i class="fa-solid fa-book-open mr-1 ${hasDues ? 'text-rose-400' : 'text-slate-400'}"></i> Khata
              </button>
              <button class="btn btn-secondary" style="padding: 5px 10px; font-size: 11px;" onclick="Customers.viewLineage(${c.id}, '${c.name.replace(/'/g, "\\'")}')" title="View Sponsor Tree">
                <i class="fa-solid fa-sitemap text-cyan"></i> Tree
              </button>
              <button class="btn btn-primary" style="padding: 5px 10px; font-size: 11px;" onclick="Customers.selectForPOS(${c.id})" title="Select for POS Billing">
                <i class="fa-solid fa-cart-shopping"></i> Bill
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
    document.getElementById('cust-modal-sponsor-hint').innerHTML = '';
    if (modal) modal.classList.add('show');
  },

  closeCustomerModal() {
    const modal = document.getElementById('customer-modal');
    if (modal) modal.classList.remove('show');
  },

  async saveCustomer() {
    const name = document.getElementById('cust-modal-name').value.trim();
    const mobile = document.getElementById('cust-modal-mobile').value.trim();
    const sponsor_mobile = document.getElementById('cust-modal-sponsor').value.trim();

    if (!name || !mobile) {
      POS.showToast('Name and Mobile Number are required', 'error');
      return;
    }

    try {
      await API.createCustomer({
        name,
        mobile,
        sponsor_mobile: sponsor_mobile || null
      });

      POS.showToast('Customer registered successfully!', 'success');
      this.closeCustomerModal();
      this.loadCustomers();
    } catch (err) {
      POS.showToast(err.message || 'Registration failed', 'error');
    }
  },

  async viewLineage(customerId, customerName) {
    try {
      const res = await API.getCustomerLineage(customerId);
      const modal = document.getElementById('lineage-modal');
      const content = document.getElementById('lineage-modal-content');
      const title = document.getElementById('lineage-modal-title');

      if (title) title.textContent = `Sponsor Lineage: ${customerName}`;

      if (content) {
        content.innerHTML = `
          <div style="display: flex; flex-col; gap: 8px;">
            ${res.lineage.map(node => {
              const isSelf = node.level === 0;
              const rule = COMMISSION_LABELS[node.level] || { title: `Gen ${node.level}`, pct: '10%' };
              const bg = isSelf ? 'rgba(16, 185, 129, 0.1)' : 'rgba(59, 130, 246, 0.08)';
              const border = isSelf ? 'rgba(16, 185, 129, 0.3)' : 'rgba(59, 130, 246, 0.2)';

              return `
                <div style="background: ${bg}; border: 1px solid ${border}; border-radius: 8px; padding: 12px 16px; display: flex; align-items: center; justify-content: space-between;">
                  <div style="display: flex; align-items: center; gap: 12px;">
                    <div style="width: 32px; height: 32px; border-radius: 8px; background: rgba(255,255,255,0.06); display: flex; align-items: center; justify-content: center; font-weight: 700; font-size: 12px; color: ${isSelf ? '#34d399' : '#60a5fa'};">
                      ${isSelf ? 'YOU' : `G${node.level}`}
                    </div>
                    <div>
                      <div style="font-weight: 700; color: #fff;">${node.name}</div>
                      <div class="mono" style="font-size: 11px; color: #94a3b8;">Mobile: ${node.mobile}</div>
                    </div>
                  </div>
                  <div style="text-align: right;">
                    <span class="badge-offline" style="background: rgba(255,255,255,0.05); color: ${isSelf ? '#34d399' : '#60a5fa'}; border-color: ${border};">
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
      // Switch tab to Billing
      if (window.App) {
        window.App.switchTab('billing');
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
      if (totalDueEl) totalDueEl.textContent = API.formatINR(res.total_pending_paise);
      if (countEl) countEl.textContent = `${res.invoices.length} Unpaid Bill${res.invoices.length === 1 ? '' : 's'}`;

      if (listEl) {
        if (res.invoices.length === 0) {
          listEl.innerHTML = '<div class="text-xs text-slate-400 py-3 text-center">No pending unpaid invoices.</div>';
        } else {
          listEl.innerHTML = res.invoices.map(inv => `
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
        amountInput.value = res.total_pending_rupees > 0 ? res.total_pending_rupees : '';
        amountInput.max = res.total_pending_rupees;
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
