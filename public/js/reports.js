/**
 * Analytics, Sales, Commission Audit, and GST Reports
 */

const Reports = {
  currentTab: 'sales',

  init() {
    this.bindEvents();
    const staff = API.getCurrentStaff();
    if (staff && (staff.role === 'ADMIN' || staff.role === 'STORE_MANAGER')) {
      if (window.App && window.App.currentTab === 'reports') {
        this.loadCurrentTab();
      }
    }
  },

  bindEvents() {
    // Report Sub-tabs
    const tabs = document.querySelectorAll('.report-subtab');
    tabs.forEach(tab => {
      tab.addEventListener('click', (e) => {
        tabs.forEach(t => t.classList.remove('active', 'bg-blue-600', 'text-white', 'font-bold'));
        e.currentTarget.classList.add('active', 'bg-blue-600', 'text-white', 'font-bold');
        this.currentTab = e.currentTarget.dataset.tab;
        this.loadCurrentTab();
      });
    });

    const filterBtn = document.getElementById('report-sales-filter-btn');
    if (filterBtn) {
      filterBtn.addEventListener('click', () => {
        this.loadSalesReport();
      });
    }

    const settingsBtn = document.getElementById('reports-settings-btn');
    if (settingsBtn) {
      settingsBtn.addEventListener('click', () => {
        this.openSettingsModal();
      });
    }

    const settingsClose = document.getElementById('reports-settings-close');
    if (settingsClose) {
      settingsClose.addEventListener('click', () => {
        this.closeSettingsModal();
      });
    }

    const settingsModal = document.getElementById('reports-settings-modal');
    if (settingsModal) {
      settingsModal.addEventListener('click', (e) => {
        if (e.target === settingsModal) {
          this.closeSettingsModal();
        }
      });
    }

    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') {
        this.closeSettingsModal();
      }
    });

    // Theme Logic: Attach an event listener to the theme dropdown
    const updateTheme = (choice) => {
      const isDark = (choice === 'dark' || choice === 'Dark Mode');
      document.documentElement.classList.toggle('dark', isDark);
      document.body.classList.toggle('dark', isDark);
      if (isDark) {
        document.body.classList.remove('light-theme');
      } else {
        document.body.classList.add('light-theme');
      }
      localStorage.setItem('theme', isDark ? 'dark' : 'light');
      ['setting-theme-select', 'theme-select', 'theme-select-panel'].forEach(id => {
        const el = document.getElementById(id);
        if (el) el.value = isDark ? 'dark' : 'light';
      });
    };

    ['setting-theme-select', 'theme-select', 'theme-select-panel'].forEach(id => {
      const el = document.getElementById(id);
      if (el) {
        el.addEventListener('change', (e) => updateTheme(e.target.value));
      }
    });
  },

  async openSettingsModal() {
    const modal = document.getElementById('reports-settings-modal');
    if (modal) {
      modal.classList.remove('hidden');
      modal.classList.add('show');
      modal.style.display = 'flex';
    }

    const currentTheme = localStorage.getItem('theme') || 'light';
    ['theme-select', 'theme-select-panel'].forEach(id => {
      const el = document.getElementById(id);
      if (el) el.value = currentTheme;
    });

    await this.fetchStorageUsage();
  },

  closeSettingsModal() {
    const modal = document.getElementById('reports-settings-modal');
    if (modal) {
      modal.classList.add('hidden');
      modal.classList.remove('show');
      modal.style.display = 'none';
    }
  },

  async fetchStorageUsage() {
    const labels = [
      document.getElementById('storage-text-label'),
      document.getElementById('storage-text-label-panel')
    ].filter(Boolean);

    const progressBars = [
      document.getElementById('storage-progress'),
      document.getElementById('storage-progress-panel')
    ].filter(Boolean);

    try {
      labels.forEach(l => l.textContent = 'Loading...');
      const data = await API.request('/api/v1/reports/settings/storage');

      const usedBytes = parseInt(data.used_bytes) || 0;
      const limitBytes = parseInt(data.limit_bytes) || 524288000;

      // Convert the returned bytes to Megabytes (bytes / (1024 * 1024)).toFixed(2)
      const usedMb = (usedBytes / (1024 * 1024)).toFixed(2);

      // Update the text label reading X MB / 500 MB Used
      labels.forEach(l => {
        l.textContent = `${usedMb} MB / 500 MB Used`;
      });

      // Set the progress bar percentage ((used_bytes / limit_bytes) * 100)
      const percentage = ((usedBytes / limitBytes) * 100);
      progressBars.forEach(p => {
        p.value = percentage;
      });
    } catch (err) {
      console.error('Failed to fetch storage usage:', err);
      labels.forEach(l => {
        l.textContent = 'Storage check failed';
      });
    }
  },

  loadCurrentTab() {
    if (this.currentTab === 'commissions' && window.FeatureFlags && !FeatureFlags.isMlmEnabled()) {
      this.currentTab = 'sales';
    }
    document.querySelectorAll('.report-content-panel').forEach(p => p.style.display = 'none');
    const activePanel = document.getElementById(`report-panel-${this.currentTab}`);
    if (activePanel) activePanel.style.display = 'flex';

    if (this.currentTab === 'sales') {
      this.loadSalesReport();
    } else if (this.currentTab === 'commissions') {
      this.loadCommissionReport();
    } else if (this.currentTab === 'gst') {
      this.loadGstReport();
    } else if (this.currentTab === 'export') {
      this.loadExportPanel();
    } else if (this.currentTab === 'settings') {
      this.fetchStorageUsage();
      const currentTheme = localStorage.getItem('theme') || 'dark';
      ['theme-select', 'theme-select-panel'].forEach(id => {
        const el = document.getElementById(id);
        if (el) el.value = currentTheme;
      });
    }
  },

  async loadExportPanel() {
    try {
      const res = await API.getBackups();
      this.renderBackupsTable(res.backups || []);
    } catch (err) {
      if (err.status === 403) {
        const tbody = document.getElementById('report-export-tbody');
        if (tbody) {
          tbody.innerHTML = `<tr><td colspan="6" style="text-align: center; padding: 40px; color: #ef4444; font-weight: 600;">
            <i class="fa-solid fa-lock text-2xl mb-2 block"></i>
            Access Restricted: Database backups and exports require Admin privileges.
          </td></tr>`;
        }
        POS.showToast('Backups require Administrator privileges', 'warning');
      } else {
        POS.showToast('Failed to list backups', 'error');
      }
    }
  },

  async downloadFile(url, defaultFilename) {
    try {
      const token = API.getStaffToken();
      const res = await fetch(url, {
        headers: token ? { 'Authorization': `Bearer ${token}` } : {}
      });
      if (!res.ok) throw new Error(`Download failed with status ${res.status}`);
      const blob = await res.blob();
      const blobUrl = window.URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = blobUrl;
      a.download = defaultFilename;
      document.body.appendChild(a);
      a.click();
      a.remove();
      window.URL.revokeObjectURL(blobUrl);
    } catch (err) {
      POS.showToast(err.message || 'Download failed', 'error');
    }
  },

  async triggerManualExport() {
    const btn = document.getElementById('btn-trigger-export');
    const originalHtml = btn ? btn.innerHTML : '';
    if (btn) {
      btn.disabled = true;
      btn.innerHTML = '<i class="fa-solid fa-spinner fa-spin mr-1"></i> Creating Backup...';
    }
    try {
      await API.triggerExport();
      POS.showToast('Full backup generated successfully!', 'success');
      await this.loadExportPanel();
    } catch (err) {
      POS.showToast(err.message || 'Failed to create backup', 'error');
    } finally {
      if (btn) {
        btn.disabled = false;
        btn.innerHTML = originalHtml;
      }
    }
  },

  downloadExcelNow() {
    this.downloadFile('/api/v1/export/excel', 'pos_export.xlsx');
  },

  downloadJsonNow() {
    this.downloadFile('/api/v1/export/json', 'pos_backup.json');
  },

  renderBackupsTable(backups) {
    const tbody = document.getElementById('report-export-tbody');
    const countEl = document.getElementById('report-export-count');
    if (!tbody) return;

    if (countEl) countEl.textContent = `${backups.length} Backup Files`;

    if (!backups || backups.length === 0) {
      tbody.innerHTML = `<tr><td colspan="6" style="text-align: center; padding: 30px; color: #64748b;">No local backup files generated yet. Click "Create Full Backup Now" above.</td></tr>`;
      return;
    }

    tbody.innerHTML = backups.map((b, idx) => {
      const isExcel = b.type === 'excel';
      const icon = isExcel ? 'fa-file-excel text-emerald-400' : 'fa-file-code text-cyan-400';

      return `
        <tr class="hover:bg-slate-50 dark:hover:bg-slate-800/50 transition-colors">
          <td class="text-slate-500 dark:text-slate-400 text-xs">${idx + 1}</td>
          <td>
            <div class="font-semibold text-slate-800 dark:text-slate-100 flex items-center gap-2">
              <i class="fa-solid ${icon}"></i>
              <span>${b.filename}</span>
            </div>
          </td>
          <td>
            <span class="badge-offline bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 border-slate-300 dark:border-slate-700 text-xs">
              ${isExcel ? 'Excel Workbook (.xlsx)' : 'JSON Migration Dump (.json)'}
            </span>
          </td>
          <td class="mono font-semibold text-slate-700 dark:text-slate-300">${b.size_formatted}</td>
          <td class="text-slate-500 dark:text-slate-400 text-xs">${new Date(b.created_at).toLocaleString('en-IN')}</td>
          <td>
            <button onclick="Reports.downloadFile('${b.download_url}', '${b.filename}')" class="btn btn-secondary py-1 px-2.5 text-xs">
              <i class="fa-solid fa-download"></i> Download
            </button>
          </td>
        </tr>
      `;
    }).join('');
  },

  async loadSalesReport() {
    const from = document.getElementById('report-sales-from')?.value || '';
    const to = document.getElementById('report-sales-to')?.value || '';

    try {
      const res = await API.getSalesReport(from, to);
      const invoices = Array.isArray(res) ? res : (res.invoices || []);
      const agg = res.aggregates || invoices.reduce((acc, inv) => {
        acc.subtotal += parseInt(inv.subtotal, 10) || 0;
        acc.gst_total += parseInt(inv.gst_total, 10) || 0;
        acc.final_total += parseInt(inv.final_total, 10) || 0;
        acc.wallet_deducted += parseInt(inv.wallet_deducted, 10) || 0;
        acc.net_profit += parseInt(inv.net_profit, 10) || 0;
        acc.dividend_pool += parseInt(inv.dividend_pool, 10) || 0;
        return acc;
      }, { subtotal: 0, gst_total: 0, final_total: 0, wallet_deducted: 0, net_profit: 0, dividend_pool: 0 });

      document.getElementById('report-sales-revenue').textContent = API.formatINR(agg.final_total);
      document.getElementById('report-sales-gst').textContent = API.formatINR(agg.gst_total);
      document.getElementById('report-sales-profit').textContent = API.formatINR(agg.net_profit);
      document.getElementById('report-sales-pool').textContent = API.formatINR(agg.dividend_pool);

      const tbody = document.getElementById('report-sales-tbody');
      if (!tbody) return;

      if (!invoices || invoices.length === 0) {
        tbody.innerHTML = `<tr><td colspan="8" style="text-align: center; padding: 30px; color: #64748b;">No invoices recorded for selected period</td></tr>`;
        return;
      }

      tbody.innerHTML = invoices.map((inv, idx) => `
        <tr class="hover:bg-slate-50 dark:hover:bg-slate-800/50 transition-colors">
          <td class="text-slate-500 dark:text-slate-400 text-xs">${idx + 1}</td>
          <td>
            <div class="mono font-semibold text-blue-600 dark:text-blue-400">${inv.invoice_no}</div>
            <small class="text-slate-500 dark:text-slate-400 text-xs">${new Date(inv.created_at).toLocaleString('en-IN')}</small>
          </td>
          <td>
            <div class="font-semibold text-slate-800 dark:text-slate-100">${inv.customer_name}</div>
            <small class="mono text-slate-500 dark:text-slate-400 text-xs">${inv.customer_mobile}</small>
          </td>
          <td class="mono text-slate-700 dark:text-slate-300">${API.formatINR(inv.subtotal)}</td>
          <td class="mono text-amber-600 dark:text-amber-400 font-semibold">${API.formatINR(inv.gst_total)}</td>
          <td class="mono font-bold text-emerald-600 dark:text-emerald-400">${API.formatINR(inv.final_total)}</td>
          <td class="mono text-blue-600 dark:text-blue-400 font-semibold">${API.formatINR(inv.net_profit)}</td>
          <td>
            <button class="btn btn-secondary py-1 px-2.5 text-xs" onclick="Reports.viewInvoiceDetail(${inv.id})">
              <i class="fa-solid fa-receipt"></i> View Bill
            </button>
          </td>
        </tr>
      `).join('');
    } catch (err) {
      if (err.status === 403) {
        const tbody = document.getElementById('report-sales-tbody');
        if (tbody) {
          tbody.innerHTML = `<tr><td colspan="8" style="text-align: center; padding: 40px; color: #ef4444; font-weight: 600;">
            <i class="fa-solid fa-lock text-2xl mb-2 block"></i>
            Access Restricted: Sales reports and revenue analytics are restricted to Store Manager and Admin roles.<br>
            <span class="text-xs text-slate-400 font-normal">Click your profile in the top bar to switch to a Manager or Admin account.</span>
          </td></tr>`;
        }
        POS.showToast('Sales reports require Manager or Admin privileges', 'warning');
      } else {
        POS.showToast(err.message || 'Failed to load sales report', 'error');
      }
    }
  },

  async loadCommissionReport() {
    try {
      const res = await API.getCommissionReport();
      const commissions = Array.isArray(res) ? res : (res.commissions || []);
      const totalCommissions = res.totalCommissions !== undefined 
        ? res.totalCommissions 
        : commissions.reduce((sum, c) => sum + parseInt(c.amount || 0, 10), 0);

      const totalEl = document.getElementById('report-comm-total');
      if (totalEl) totalEl.textContent = API.formatINR(totalCommissions);

      const tbody = document.getElementById('report-comm-tbody');
      if (!tbody) return;

      if (!commissions || commissions.length === 0) {
        tbody.innerHTML = `<tr><td colspan="7" style="text-align: center; padding: 30px; color: #64748b;">No commission records found</td></tr>`;
        return;
      }

      tbody.innerHTML = commissions.map((c, idx) => {
        const isSelf = c.generation_level === 0;
        const levelLabel = isSelf ? 'Customer Cashback (30%)' : `Gen ${c.generation_level} Upline (${c.percentage}%)`;

        return `
          <tr class="hover:bg-slate-50 dark:hover:bg-slate-800/50 transition-colors">
            <td class="text-slate-500 dark:text-slate-400 text-xs">${idx + 1}</td>
            <td>
              <span class="badge-offline ${isSelf ? 'bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300 border-emerald-300 dark:border-emerald-800' : 'bg-blue-50 dark:bg-blue-900/40 text-blue-700 dark:text-blue-300 border-blue-200 dark:border-blue-700'} text-xs font-semibold">
                ${levelLabel}
              </span>
            </td>
            <td>
              <div class="font-semibold text-slate-800 dark:text-slate-100">${c.beneficiary_name}</div>
              <small class="mono text-slate-500 dark:text-slate-400 text-xs">${c.beneficiary_mobile}</small>
            </td>
            <td class="mono font-semibold text-blue-600 dark:text-blue-400">${c.invoice_no}</td>
            <td>
              <div class="text-slate-800 dark:text-slate-200 font-medium">${c.customer_name}</div>
              <small class="mono text-slate-500 dark:text-slate-400 text-xs">${c.customer_mobile}</small>
            </td>
            <td class="mono font-bold text-emerald-600 dark:text-emerald-400">+${API.formatINR(c.amount)}</td>
            <td class="text-slate-500 dark:text-slate-400 text-xs">${new Date(c.created_at).toLocaleString('en-IN')}</td>
          </tr>
        `;
      }).join('');
    } catch (err) {
      if (err.status === 403) {
        const tbody = document.getElementById('report-comm-tbody');
        if (tbody) {
          tbody.innerHTML = `<tr><td colspan="7" style="text-align: center; padding: 40px; color: #ef4444; font-weight: 600;">
            <i class="fa-solid fa-lock text-2xl mb-2 block"></i>
            Access Restricted: Commission reports are restricted to Store Manager and Admin roles.
          </td></tr>`;
        }
        POS.showToast('Commission reports require Manager or Admin privileges', 'warning');
      } else {
        POS.showToast('Failed to load commissions', 'error');
      }
    }
  },

  async loadGstReport() {
    try {
      const res = await API.getGstReport();
      const slabs = Array.isArray(res) ? res : (res.slabs || []);
      const totalGst = res.totalGst !== undefined 
        ? res.totalGst 
        : slabs.reduce((sum, s) => sum + parseInt(s.total_gst_amount || 0, 10), 0);
      const totalTaxable = res.totalTaxable !== undefined 
        ? res.totalTaxable 
        : slabs.reduce((sum, s) => sum + parseInt(s.taxable_amount || 0, 10), 0);

      document.getElementById('report-gst-total-tax').textContent = API.formatINR(totalGst);
      document.getElementById('report-gst-total-taxable').textContent = API.formatINR(totalTaxable);

      const tbody = document.getElementById('report-gst-tbody');
      if (!tbody) return;

      if (!slabs || slabs.length === 0) {
        tbody.innerHTML = `<tr><td colspan="7" style="text-align: center; padding: 30px; color: #64748b;">No GST transactions recorded</td></tr>`;
        return;
      }

      tbody.innerHTML = slabs.map(s => `
        <tr>
          <td>
            <span class="badge-offline" style="background: rgba(59, 130, 246, 0.1); color: #60a5fa; border-color: rgba(59, 130, 246, 0.2); font-weight: 700;">
              ${s.gst_rate}% Slab
            </span>
          </td>
          <td class="mono">${s.item_count} items</td>
          <td class="mono">${API.formatINR(s.taxable_amount)}</td>
          <td class="mono" style="color: #fbbf24;">${API.formatINR(s.cgst_amount)}</td>
          <td class="mono" style="color: #fbbf24;">${API.formatINR(s.sgst_amount)}</td>
          <td class="mono font-bold" style="color: #f87171;">${API.formatINR(s.total_gst_amount)}</td>
          <td class="mono font-bold" style="color: #34d399;">${API.formatINR(s.total_with_gst)}</td>
        </tr>
      `).join('');
    } catch (err) {
      if (err.status === 403) {
        const tbody = document.getElementById('report-gst-tbody');
        if (tbody) {
          tbody.innerHTML = `<tr><td colspan="7" style="text-align: center; padding: 40px; color: #ef4444; font-weight: 600;">
            <i class="fa-solid fa-lock text-2xl mb-2 block"></i>
            Access Restricted: GST reports are restricted to Store Manager and Admin roles.
          </td></tr>`;
        }
        POS.showToast('GST reports require Manager or Admin privileges', 'warning');
      } else {
        POS.showToast('Failed to load GST report', 'error');
      }
    }
  },

  async viewInvoiceDetail(invoiceId) {
    try {
      const res = await API.getInvoiceById(invoiceId);
      if (res.invoice) {
        ReceiptManager.showReceiptModal(res.invoice);
      }
    } catch (err) {
      POS.showToast('Failed to load invoice details', 'error');
    }
  }
};
