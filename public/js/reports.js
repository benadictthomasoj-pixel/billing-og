/**
 * Analytics, Sales, Commission Audit, and GST Reports
 */

const Reports = {
  currentTab: 'sales',

  init() {
    this.bindEvents();
    this.loadCurrentTab();
  },

  bindEvents() {
    // Report Sub-tabs
    const tabs = document.querySelectorAll('.report-subtab');
    tabs.forEach(tab => {
      tab.addEventListener('click', (e) => {
        tabs.forEach(t => t.classList.remove('active'));
        e.currentTarget.classList.add('active');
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
  },

  loadCurrentTab() {
    document.querySelectorAll('.report-content-panel').forEach(p => p.style.display = 'none');
    const activePanel = document.getElementById(`report-panel-${this.currentTab}`);
    if (activePanel) activePanel.style.display = 'block';

    if (this.currentTab === 'sales') {
      this.loadSalesReport();
    } else if (this.currentTab === 'commissions') {
      this.loadCommissionReport();
    } else if (this.currentTab === 'gst') {
      this.loadGstReport();
    } else if (this.currentTab === 'export') {
      this.loadExportPanel();
    }
  },

  async loadExportPanel() {
    try {
      const res = await API.getBackups();
      this.renderBackupsTable(res.backups || []);
    } catch (err) {
      POS.showToast('Failed to list backups', 'error');
    }
  },

  async triggerManualExport() {
    const btn = document.getElementById('btn-trigger-export');
    if (btn) {
      btn.disabled = true;
      btn.innerHTML = '<i class="fa-solid fa-spinner fa-spin"></i> Generating Snapshots...';
    }

    try {
      const res = await API.triggerExport();
      POS.showToast('Excel Workbook & JSON Dump created successfully!', 'success');
      this.loadExportPanel();
    } catch (err) {
      POS.showToast(err.message || 'Export failed', 'error');
    } finally {
      if (btn) {
        btn.disabled = false;
        btn.innerHTML = '<i class="fa-solid fa-cloud-arrow-down"></i> Create Full Backup Now';
      }
    }
  },

  downloadExcelNow() {
    window.open('/api/v1/export/excel', '_blank');
  },

  downloadJsonNow() {
    window.open('/api/v1/export/json', '_blank');
  },

  renderBackupsTable(backups) {
    const tbody = document.getElementById('report-export-tbody');
    const countEl = document.getElementById('report-export-count');
    if (!tbody) return;

    if (countEl) countEl.textContent = `${backups.length} Backup Files`;

    if (!backups || backups.length === 0) {
      tbody.innerHTML = `<tr><td colspan="5" style="text-align: center; padding: 30px; color: #64748b;">No local backup files generated yet. Click "Create Full Backup Now" above.</td></tr>`;
      return;
    }

    tbody.innerHTML = backups.map((b, idx) => {
      const isExcel = b.type === 'excel';
      const icon = isExcel ? 'fa-file-excel text-emerald-400' : 'fa-file-code text-cyan-400';
      const badgeStyle = isExcel 
        ? 'background: rgba(16, 185, 129, 0.1); color: #34d399; border-color: rgba(16, 185, 129, 0.3);' 
        : 'background: rgba(6, 182, 212, 0.1); color: #38bdf8; border-color: rgba(6, 182, 212, 0.3);';

      return `
        <tr>
          <td style="color: #64748b; font-size: 11px;">${idx + 1}</td>
          <td>
            <div style="font-weight: 600; color: #fff; display: flex; align-items: center; gap: 8px;">
              <i class="fa-solid ${icon}"></i>
              <span>${b.filename}</span>
            </div>
          </td>
          <td>
            <span class="badge-offline" style="${badgeStyle}">
              ${isExcel ? 'Excel Workbook (.xlsx)' : 'JSON Migration Dump (.json)'}
            </span>
          </td>
          <td class="mono font-semibold" style="color: #cbd5e1;">${b.size_formatted}</td>
          <td style="color: #94a3b8; font-size: 11px;">${new Date(b.created_at).toLocaleString('en-IN')}</td>
          <td>
            <a href="${b.download_url}" class="btn btn-secondary" style="padding: 4px 10px; font-size: 11px;" download>
              <i class="fa-solid fa-download"></i> Download
            </a>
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
      const agg = res.aggregates || {};

      document.getElementById('report-sales-revenue').textContent = API.formatINR(agg.final_total);
      document.getElementById('report-sales-gst').textContent = API.formatINR(agg.gst_total);
      document.getElementById('report-sales-profit').textContent = API.formatINR(agg.net_profit);
      document.getElementById('report-sales-pool').textContent = API.formatINR(agg.dividend_pool);

      const tbody = document.getElementById('report-sales-tbody');
      if (!tbody) return;

      if (!res.invoices || res.invoices.length === 0) {
        tbody.innerHTML = `<tr><td colspan="8" style="text-align: center; padding: 30px; color: #64748b;">No invoices recorded for selected period</td></tr>`;
        return;
      }

      tbody.innerHTML = res.invoices.map((inv, idx) => `
        <tr>
          <td style="color: #64748b; font-size: 11px;">${idx + 1}</td>
          <td>
            <div class="mono font-semibold" style="color: #60a5fa;">${inv.invoice_no}</div>
            <small style="color: #64748b; font-size: 11px;">${new Date(inv.created_at).toLocaleString('en-IN')}</small>
          </td>
          <td>
            <div style="font-weight: 600; color: #fff;">${inv.customer_name}</div>
            <small class="mono" style="color: #94a3b8; font-size: 11px;">${inv.customer_mobile}</small>
          </td>
          <td class="mono">${API.formatINR(inv.subtotal)}</td>
          <td class="mono" style="color: #fbbf24;">${API.formatINR(inv.gst_total)}</td>
          <td class="mono font-bold" style="color: #34d399;">${API.formatINR(inv.final_total)}</td>
          <td class="mono text-cyan">${API.formatINR(inv.net_profit)}</td>
          <td>
            <button class="btn btn-secondary" style="padding: 4px 10px; font-size: 11px;" onclick="Reports.viewInvoiceDetail(${inv.id})">
              <i class="fa-solid fa-receipt"></i> View Bill
            </button>
          </td>
        </tr>
      `).join('');
    } catch (err) {
      POS.showToast('Failed to load sales report', 'error');
    }
  },

  async loadCommissionReport() {
    try {
      const res = await API.getCommissionReport();
      const totalEl = document.getElementById('report-comm-total');
      if (totalEl) totalEl.textContent = API.formatINR(res.totalCommissions);

      const tbody = document.getElementById('report-comm-tbody');
      if (!tbody) return;

      if (!res.commissions || res.commissions.length === 0) {
        tbody.innerHTML = `<tr><td colspan="7" style="text-align: center; padding: 30px; color: #64748b;">No commission records found</td></tr>`;
        return;
      }

      tbody.innerHTML = res.commissions.map((c, idx) => {
        const isSelf = c.generation_level === 0;
        const levelLabel = isSelf ? 'Customer Cashback (30%)' : `Gen ${c.generation_level} Upline (${c.percentage}%)`;

        return `
          <tr>
            <td style="color: #64748b; font-size: 11px;">${idx + 1}</td>
            <td class="mono" style="color: #60a5fa; font-size: 11px;">${c.invoice_no}</td>
            <td>
              <div style="font-weight: 600; color: #fff;">${c.beneficiary_name}</div>
              <small class="mono" style="color: #94a3b8; font-size: 11px;">${c.beneficiary_mobile}</small>
            </td>
            <td>
              <span class="badge-offline" style="background: ${isSelf ? 'rgba(16, 185, 129, 0.1)' : 'rgba(59, 130, 246, 0.1)'}; color: ${isSelf ? '#34d399' : '#60a5fa'}; border-color: ${isSelf ? 'rgba(16, 185, 129, 0.3)' : 'rgba(59, 130, 246, 0.3)'};">
                ${levelLabel}
              </span>
            </td>
            <td>
              <div>${c.customer_name}</div>
              <small class="mono" style="color: #64748b; font-size: 11px;">${c.customer_mobile}</small>
            </td>
            <td class="mono font-bold" style="color: #34d399; font-size: 1.05rem;">+${API.formatINR(c.amount)}</td>
            <td style="color: #64748b; font-size: 11px;">${new Date(c.created_at).toLocaleString('en-IN')}</td>
          </tr>
        `;
      }).join('');
    } catch (err) {
      POS.showToast('Failed to load commissions', 'error');
    }
  },

  async loadGstReport() {
    try {
      const res = await API.getGstReport();
      document.getElementById('report-gst-total-tax').textContent = API.formatINR(res.totalGst);
      document.getElementById('report-gst-total-taxable').textContent = API.formatINR(res.totalTaxable);

      const tbody = document.getElementById('report-gst-tbody');
      if (!tbody) return;

      if (!res.slabs || res.slabs.length === 0) {
        tbody.innerHTML = `<tr><td colspan="7" style="text-align: center; padding: 30px; color: #64748b;">No GST transactions recorded</td></tr>`;
        return;
      }

      tbody.innerHTML = res.slabs.map(s => `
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
      POS.showToast('Failed to load GST report', 'error');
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
