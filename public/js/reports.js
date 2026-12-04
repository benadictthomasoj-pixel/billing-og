/**
 * Analytics, Sales, Commission Audit, and GST Reports
 */

const Reports = {
  currentTab: 'sales',

  financialPeriod: 'today',
  currentFinancialData: null,

  init() {
    this.bindEvents();
    this.bindFinancialEvents();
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

    if (this.currentTab === 'financial') {
      this.loadFinancialReport();
    } else if (this.currentTab === 'sales') {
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
        acc.net_profit += parseInt(inv.net_profit, 10) || 0;
        acc.dividend_pool += parseInt(inv.dividend_pool, 10) || 0;
        return acc;
      }, { subtotal: 0, gst_total: 0, final_total: 0, net_profit: 0, dividend_pool: 0 });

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
  },

  // =========================================================================
  // ADMIN COMPREHENSIVE DAILY & PERIODIC FINANCIAL REPORTS
  // =========================================================================

  bindFinancialEvents() {
    document.querySelectorAll('.fin-period-pill').forEach(btn => {
      btn.addEventListener('click', () => {
        document.querySelectorAll('.fin-period-pill').forEach(b => {
          b.classList.remove('active', 'bg-blue-600', 'text-white', 'font-bold');
          b.classList.add('bg-white', 'dark:bg-slate-800', 'text-slate-700', 'dark:text-slate-300');
        });
        btn.classList.add('active', 'bg-blue-600', 'text-white', 'font-bold');
        btn.classList.remove('bg-white', 'dark:bg-slate-800', 'text-slate-700', 'dark:text-slate-300');
        this.financialPeriod = btn.dataset.period || 'today';

        const customDateRange = document.getElementById('fin-custom-date-container');
        if (customDateRange) {
          if (this.financialPeriod === 'custom') {
            customDateRange.classList.remove('hidden');
          } else {
            customDateRange.classList.add('hidden');
          }
        }

        this.loadFinancialReport();
      });
    });

    const filterBtn = document.getElementById('fin-custom-filter-btn');
    if (filterBtn) {
      filterBtn.addEventListener('click', () => {
        this.financialPeriod = 'custom';
        this.loadFinancialReport();
      });
    }

    const exportCsvBtn = document.getElementById('fin-export-csv-btn');
    if (exportCsvBtn) {
      exportCsvBtn.addEventListener('click', () => {
        this.exportFinancialReportCSV();
      });
    }
  },

  async loadFinancialReport() {
    const staff = (typeof API !== 'undefined' && API.getCurrentStaff) ? API.getCurrentStaff() : null;
    if (!staff || (staff.role !== 'ADMIN' && staff.role !== 'STORE_MANAGER')) {
      const panel = document.getElementById('report-panel-financial');
      if (panel) {
        panel.innerHTML = `
          <div class="p-8 text-center bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl">
            <i class="fa-solid fa-lock text-3xl text-rose-500 mb-3 block"></i>
            <h3 class="text-base font-bold text-slate-800 dark:text-white">Admin Financial Privacy Protected</h3>
            <p class="text-xs text-slate-500 mt-1">Financial performance, profit margins, and business reports require Administrator credentials.</p>
          </div>
        `;
      }
      return;
    }

    let startDate = '';
    let endDate = '';
    if (this.financialPeriod === 'custom') {
      startDate = document.getElementById('fin-date-from')?.value || '';
      endDate = document.getElementById('fin-date-to')?.value || '';
    }

    try {
      const res = await API.getFinancialReport({
        period: this.financialPeriod,
        startDate,
        endDate
      });

      if (res && res.success && res.data) {
        this.currentFinancialData = res.data;
        this.renderFinancialReport(res.data);
      }
    } catch (err) {
      console.error('Failed to load financial report:', err);
      if (err.status === 403) {
        POS.showToast('Financial reports are restricted to Admin', 'warning');
      } else {
        POS.showToast('Failed to load financial report', 'error');
      }
    }
  },

  renderFinancialReport(d) {
    const ov = d.overview || {};
    const reg = d.cash_register || {};
    const sales = d.sales_breakdown || {};
    const pnl = d.profit_calculation || {};

    // 1. 8 Overview Cards
    const cardOpen = document.getElementById('fin-card-opening');
    const cardClose = document.getElementById('fin-card-closing');
    const cardSales = document.getElementById('fin-card-sales');
    const cardInvoices = document.getElementById('fin-card-invoices');
    const cardGross = document.getElementById('fin-card-gross-profit');
    const cardMargin = document.getElementById('fin-card-margin');
    const cardExp = document.getElementById('fin-card-expenses');
    const cardNet = document.getElementById('fin-card-net-profit');
    const cardDisc = document.getElementById('fin-card-discrepancy');

    if (cardOpen) cardOpen.textContent = API.formatINR(ov.opening_cash || 0);
    if (cardClose) cardClose.textContent = API.formatINR(ov.closing_cash || 0);
    if (cardSales) cardSales.textContent = API.formatINR(ov.total_sales || 0);
    if (cardInvoices) cardInvoices.textContent = `${ov.total_invoices || 0} Bills`;

    if (cardGross) cardGross.textContent = API.formatINR(ov.gross_profit || 0);
    if (cardMargin) cardMargin.textContent = `${(ov.gross_profit_margin_pct || 0).toFixed(1)}% Margin`;

    if (cardExp) cardExp.textContent = API.formatINR(ov.approved_operating_expenses || 0);
    if (cardNet) {
      cardNet.textContent = API.formatINR(ov.net_operating_profit || 0);
      cardNet.className = (ov.net_operating_profit >= 0)
        ? 'text-2xl font-black text-emerald-600 dark:text-emerald-400 font-mono mt-1'
        : 'text-2xl font-black text-rose-600 dark:text-rose-400 font-mono mt-1';
    }

    if (cardDisc) {
      const disc = ov.net_cash_discrepancy || 0;
      if (disc === 0) {
        cardDisc.textContent = '₹0.00 (Balanced)';
        cardDisc.className = 'text-xl font-black text-slate-700 dark:text-slate-300 font-mono mt-1';
      } else if (disc > 0) {
        cardDisc.textContent = `+${API.formatINR(disc)} (Surplus)`;
        cardDisc.className = 'text-xl font-black text-blue-600 dark:text-blue-400 font-mono mt-1';
      } else {
        cardDisc.textContent = `-${API.formatINR(Math.abs(disc))} (Shortage)`;
        cardDisc.className = 'text-xl font-black text-rose-600 dark:text-rose-400 font-mono mt-1';
      }
    }

    // 2. Cash Register Summary Details
    const rOpen = document.getElementById('fin-reg-opening');
    const rCashIn = document.getElementById('fin-reg-cash-in');
    const rCashOut = document.getElementById('fin-reg-cash-out');
    const rExpected = document.getElementById('fin-reg-expected');
    const rActual = document.getElementById('fin-reg-actual');
    const rStatus = document.getElementById('fin-reg-status');

    if (rOpen) rOpen.textContent = API.formatINR(reg.opening_cash || 0);
    if (rCashIn) rCashIn.textContent = `+${API.formatINR(reg.cash_sales_in || 0)}`;
    if (rCashOut) rCashOut.textContent = `-${API.formatINR(reg.cash_expenses_out || 0)}`;
    if (rExpected) rExpected.textContent = API.formatINR(reg.expected_cash || 0);
    if (rActual) rActual.textContent = API.formatINR(reg.closing_cash || 0);
    if (rStatus) {
      const isClosed = reg.is_shift_closed;
      rStatus.innerHTML = isClosed
        ? `<span class="badge text-xs font-bold px-2 py-0.5 rounded-full bg-slate-200 text-slate-800 dark:bg-slate-800 dark:text-slate-200">CLOSED</span>`
        : `<span class="badge text-xs font-bold px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300">OPEN / ACTIVE</span>`;
    }

    // 3. Sales Breakdown Details
    const sCash = document.getElementById('fin-pay-cash');
    const sUpi = document.getElementById('fin-pay-upi');
    const sCard = document.getElementById('fin-pay-card');
    const sTaxable = document.getElementById('fin-pay-taxable');
    const sGst = document.getElementById('fin-pay-gst');
    const sDiscount = document.getElementById('fin-pay-discount');

    if (sCash) sCash.textContent = API.formatINR(sales.cash_sales || 0);
    if (sUpi) sUpi.textContent = API.formatINR(sales.upi_sales || 0);
    if (sCard) sCard.textContent = API.formatINR(sales.card_sales || 0);
    if (sTaxable) sTaxable.textContent = API.formatINR(sales.taxable_revenue || 0);
    if (sGst) sGst.textContent = API.formatINR(sales.gst_collected || 0);
    if (sDiscount) sDiscount.textContent = API.formatINR(sales.discount_amount || 0);

    // 4. Profitability Details
    const pNetSales = document.getElementById('fin-prof-net-sales');
    const pCogs = document.getElementById('fin-prof-cogs');
    const pGross = document.getElementById('fin-prof-gross');
    const pExpenses = document.getElementById('fin-prof-expenses');
    const pNetProfit = document.getElementById('fin-prof-net-profit');

    if (pNetSales) pNetSales.textContent = API.formatINR(pnl.net_sales_revenue || 0);
    if (pCogs) pCogs.textContent = API.formatINR(pnl.cogs || 0);
    if (pGross) pGross.textContent = API.formatINR(pnl.gross_profit || 0);
    if (pExpenses) pExpenses.textContent = API.formatINR(pnl.operating_expenses || 0);
    if (pNetProfit) {
      pNetProfit.textContent = API.formatINR(pnl.net_operating_profit || 0);
      pNetProfit.className = (pnl.net_operating_profit >= 0)
        ? 'font-mono font-black text-base text-emerald-600 dark:text-emerald-400'
        : 'font-mono font-black text-base text-rose-600 dark:text-rose-400';
    }

    // 5. Product-Wise Profit Analysis Table
    const prodTbody = document.getElementById('fin-products-tbody');
    const prodCountEl = document.getElementById('fin-products-count');
    if (prodTbody) {
      const items = d.product_profit_analysis || [];
      if (prodCountEl) prodCountEl.textContent = `${items.length} Products Sold`;

      if (items.length === 0) {
        prodTbody.innerHTML = `<tr><td colspan="8" class="text-center py-6 text-slate-400">No items sold in this reporting period</td></tr>`;
      } else {
        prodTbody.innerHTML = items.map((p, idx) => {
          const grossColor = p.gross_profit >= 0 ? 'text-emerald-600 dark:text-emerald-400 font-bold' : 'text-rose-600 dark:text-rose-400 font-bold';
          const marginBadge = p.margin_pct >= 25
            ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950/50 dark:text-emerald-300'
            : (p.margin_pct >= 10 ? 'bg-blue-100 text-blue-800 dark:bg-blue-950/50 dark:text-blue-300' : 'bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-300');

          return `
            <tr class="hover:bg-slate-50 dark:hover:bg-slate-800/50 transition-colors border-b border-slate-100 dark:border-slate-800 text-xs">
              <td class="font-mono text-slate-400 py-2.5 px-3">${idx + 1}</td>
              <td class="py-2.5 px-3 font-bold text-slate-800 dark:text-slate-100">${p.product_name}</td>
              <td class="font-mono text-slate-500 py-2.5 px-3">${p.barcode || '--'}</td>
              <td class="font-mono font-semibold py-2.5 px-3 text-center">${p.quantity_sold}</td>
              <td class="font-mono py-2.5 px-3">${API.formatINR(p.total_revenue)}</td>
              <td class="font-mono py-2.5 px-3 text-slate-600 dark:text-slate-400">${API.formatINR(p.total_cost)}</td>
              <td class="font-mono py-2.5 px-3 ${grossColor}">${API.formatINR(p.gross_profit)}</td>
              <td class="py-2.5 px-3 text-right">
                <span class="badge text-[11px] font-bold px-2 py-0.5 rounded-full ${marginBadge}">${p.margin_pct.toFixed(1)}%</span>
              </td>
            </tr>
          `;
        }).join('');
      }
    }
  },

  exportFinancialReportCSV() {
    if (!this.currentFinancialData) {
      POS.showToast('No financial report loaded to export', 'warning');
      return;
    }

    const d = this.currentFinancialData;
    const ov = d.overview || {};
    const periodLabel = d.period_label || this.financialPeriod;

    let csv = `ONAM Financial Report - ${periodLabel}\n`;
    csv += `Generated At,${new Date().toISOString()}\n\n`;

    csv += `OVERVIEW SUMMARY\n`;
    csv += `Opening Cash Balance,${(ov.opening_cash || 0) / 100}\n`;
    csv += `Closing Cash Balance,${(ov.closing_cash || 0) / 100}\n`;
    csv += `Total Sales Revenue,${(ov.total_sales || 0) / 100}\n`;
    csv += `Total Invoices,${ov.total_invoices || 0}\n`;
    csv += `Gross Profit,${(ov.gross_profit || 0) / 100}\n`;
    csv += `Gross Profit Margin %,${(ov.gross_profit_margin_pct || 0).toFixed(2)}\n`;
    csv += `Approved Operating Expenses,${(ov.approved_operating_expenses || 0) / 100}\n`;
    csv += `Net Operating Profit,${(ov.net_operating_profit || 0) / 100}\n`;
    csv += `Net Register Discrepancy,${(ov.net_cash_discrepancy || 0) / 100}\n\n`;

    csv += `PRODUCT-WISE PROFIT ANALYSIS\n`;
    csv += `Product Name,Barcode / SKU,Units Sold,Total Revenue (INR),Total Cost (COGS INR),Gross Profit (INR),Margin %\n`;

    (d.product_profit_analysis || []).forEach(p => {
      const name = `"${(p.product_name || '').replace(/"/g, '""')}"`;
      const sku = `"${(p.barcode || '').replace(/"/g, '""')}"`;
      csv += `${name},${sku},${p.quantity_sold},${(p.total_revenue / 100).toFixed(2)},${(p.total_cost / 100).toFixed(2)},${(p.gross_profit / 100).toFixed(2)},${p.margin_pct.toFixed(2)}\n`;
    });

    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `ONAM_Financial_Report_${periodLabel}_${new Date().toISOString().slice(0, 10)}.csv`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);

    POS.showToast('Financial report CSV downloaded successfully', 'success');
  }
};

