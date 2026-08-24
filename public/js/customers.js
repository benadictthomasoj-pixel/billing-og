/**
 * Customer Directory & MLM Sponsor Tree Management
 */

const Customers = {
  customers: [],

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

    // Sponsor input auto-lookup
    const sponsorInput = document.getElementById('cust-modal-sponsor');
    if (sponsorInput) {
      sponsorInput.addEventListener('blur', async () => {
        const val = sponsorInput.value.trim();
        const hint = document.getElementById('cust-modal-sponsor-hint');
        if (!val) {
          if (hint) hint.textContent = '';
          return;
        }
        try {
          const res = await API.getCustomerByMobile(val);
          if (hint) {
            hint.innerHTML = `<span class="text-emerald"><i class="fa-solid fa-circle-check"></i> Sponsor: ${res.customer.name}</span>`;
          }
        } catch (e) {
          if (hint) {
            hint.innerHTML = `<span class="text-rose"><i class="fa-solid fa-circle-xmark"></i> Sponsor not found</span>`;
          }
        }
      });
    }
  },

  async loadCustomers() {
    try {
      const res = await API.getCustomers();
      this.customers = res.customers || [];
      this.renderTable(this.customers);
    } catch (err) {
      POS.showToast('Failed to load customers', 'error');
    }
  },

  filterCustomers(query) {
    if (!query) {
      this.renderTable(this.customers);
      return;
    }
    const q = query.toLowerCase();
    const filtered = this.customers.filter(c => 
      c.name.toLowerCase().includes(q) || c.mobile.includes(q)
    );
    this.renderTable(filtered);
  },

  renderTable(customers) {
    const tbody = document.getElementById('cust-table-tbody');
    const countEl = document.getElementById('cust-total-count');
    if (!tbody) return;

    if (countEl) countEl.textContent = `${customers.length} Customers`;

    if (customers.length === 0) {
      tbody.innerHTML = `
        <tr>
          <td colspan="6" style="text-align: center; padding: 40px; color: #64748b;">
            <i class="fa-solid fa-users" style="font-size: 24px; margin-bottom: 8px; display: block;"></i>
            No customers found
          </td>
        </tr>
      `;
      return;
    }

    tbody.innerHTML = customers.map((c, idx) => `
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
          <div style="display: flex; gap: 8px;">
            <button class="btn btn-secondary" style="padding: 6px 12px; font-size: 11px;" onclick="Customers.viewLineage(${c.id}, '${c.name.replace(/'/g, "\\'")}')">
              <i class="fa-solid fa-sitemap text-cyan"></i> Sponsor Tree
            </button>
            <button class="btn btn-primary" style="padding: 6px 12px; font-size: 11px;" onclick="Customers.selectForPOS(${c.id})">
              <i class="fa-solid fa-cart-shopping"></i> Bill Customer
            </button>
          </div>
        </td>
      </tr>
    `).join('');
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
      const res = await API.createCustomer({ name, mobile, sponsor_mobile });
      POS.showToast('Customer registered successfully!', 'success');
      this.closeCustomerModal();
      this.loadCustomers();

      // If POS was waiting for this customer, auto-select them!
      POS.setCustomer(res.customer);
      document.getElementById('pos-customer-mobile').value = res.customer.mobile;
    } catch (err) {
      POS.showToast(err.message || 'Failed to register customer', 'error');
    }
  },

  async viewLineage(customerId, customerName) {
    try {
      const res = await API.getCustomerLineage(customerId);
      const lineage = res.lineage || [];
      
      const modal = document.getElementById('lineage-modal');
      const titleEl = document.getElementById('lineage-modal-title');
      const listEl = document.getElementById('lineage-tree-container');

      if (titleEl) titleEl.textContent = `5-Generation Lineage: ${customerName}`;

      if (listEl) {
        listEl.innerHTML = `
          <div style="display: flex; flex-direction: column; gap: 12px;">
            ${lineage.map(node => {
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
      document.getElementById('pos-customer-mobile').value = c.mobile;
      // Switch tab to Billing
      if (window.App) {
        window.App.switchTab('billing');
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
