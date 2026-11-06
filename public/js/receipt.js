/**
 * Thermal (58mm & 80mm) & A4 Tax Invoice Generator and Print Manager
 * Supports dynamic design customizations from BillDesignManager.
 */

function escapeHtml(str) {
  if (str === null || str === undefined) return '';
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function formatCurrency(amount) {
  if (typeof API !== 'undefined' && API.formatINR) {
    return API.formatINR(amount);
  }
  const num = Number(amount || 0);
  return '₹' + num.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

function toRupees(amount) {
  if (typeof API !== 'undefined' && API.toRupees) {
    return API.toRupees(amount);
  }
  return formatCurrency(amount);
}

const ReceiptManager = {
  currentInvoice: null,
  currentFormat: 'thermal_80', // 'thermal_58', 'thermal_80', or 'a4'

  getDesign() {
    if (typeof BillDesignManager !== 'undefined' && BillDesignManager.getDesign) {
      return BillDesignManager.getDesign();
    }
    try {
      const cached = localStorage.getItem('onam_bill_design');
      if (cached) return JSON.parse(cached);
    } catch (e) {}

    return {
      shop_name: 'ONAM RETAIL MART',
      shop_address: '123 Main Commercial Street, Metro City',
      contact_number: '9876500000',
      gstin_number: '29ABCDE1234F1Z5',
      show_logo: true,
      footer_text: 'Thank you for shopping with us! Visit again.',
      bill_format: 'thermal_80',
      layout_style: 'standard',
      show_store_info: true,
      show_gst_breakdown: true,
      show_hsn: true,
      show_item_description: true,
      show_line_calc: true,
      show_cashier_terminal: true,
      show_customer_info: true,
      show_payment_method: true,
      show_amount_received: true,
      show_balance_due: true,
      show_payment_status: true,
      show_invoice_datetime: true,
      show_wallet_deduction: true,
      font_size: 'medium',
      text_alignment: 'mixed',
      header_style: 'bold',
      show_decorations: true
    };
  },

  showReceiptModal(invoiceData, format = null, autoPrint = false) {
    this.currentInvoice = invoiceData;
    const design = this.getDesign();

    if (format && format !== 'thermal') {
      this.currentFormat = format;
    } else {
      this.currentFormat = design.bill_format || 'thermal_80';
    }

    this.render();
    this.syncFormatButtons();

    const modal = document.getElementById('receipt-modal');
    if (modal) modal.classList.add('show');

    if (autoPrint) {
      setTimeout(() => {
        this.print();
      }, 100);
    }
  },

  closeModal() {
    const modal = document.getElementById('receipt-modal');
    if (modal) modal.classList.remove('show');
  },

  switchFormat(format) {
    // Normalize format
    if (format === 'thermal') {
      const design = this.getDesign();
      this.currentFormat = design.bill_format === 'thermal_58' ? 'thermal_58' : 'thermal_80';
    } else {
      this.currentFormat = format;
    }
    this.syncFormatButtons();
    this.render();
  },

  syncFormatButtons() {
    const activeClass = 'px-3 py-1 text-xs font-semibold rounded-md text-white bg-blue-600 shadow-sm';
    const inactiveClass = 'px-3 py-1 text-xs font-semibold rounded-md text-slate-700 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white';

    const btn58 = document.getElementById('btn-receipt-58mm');
    const btn80 = document.getElementById('btn-receipt-thermal') || document.getElementById('btn-receipt-80mm');
    const btnA4 = document.getElementById('btn-receipt-a4');

    if (btn58) btn58.className = this.currentFormat === 'thermal_58' ? activeClass : inactiveClass;
    if (btn80) btn80.className = this.currentFormat === 'thermal_80' ? activeClass : inactiveClass;
    if (btnA4) btnA4.className = this.currentFormat === 'a4' ? activeClass : inactiveClass;
  },

  render() {
    const container = document.getElementById('receipt-preview-content');
    const printable = document.getElementById('printable-receipt');
    if (!container || !this.currentInvoice) return;

    const html = this.generateHtml(this.currentInvoice, { bill_format: this.currentFormat }, false);
    container.innerHTML = html;
    if (printable) printable.innerHTML = html;
  },

  generateHtml(invoiceData, designOverride = {}, isPreview = false) {
    if (!invoiceData) return '';

    const savedDesign = this.getDesign();
    const design = Object.assign({}, savedDesign, designOverride || {});
    const inv = invoiceData;
    const items = inv.items || [];
    const commissions = inv.distributions || inv.commissions || [];

    const format = design.bill_format || 'thermal_80';
    const layout = design.layout_style || 'standard';
    const fontSize = design.font_size || 'medium';
    const alignment = design.text_alignment || 'mixed';
    const headerStyle = design.header_style || 'bold';
    const showDeco = design.show_decorations !== false;

    const dateFormatted = new Date(inv.created_at || Date.now()).toLocaleString('en-IN', {
      dateStyle: 'medium',
      timeStyle: 'short'
    });

    // Formatting tokens based on configuration
    const borderStyle = showDeco ? '1px dashed #000' : '1px solid #e2e8f0';
    const softBorderStyle = showDeco ? '1px dotted #ccc' : '1px solid #f1f5f9';

    // Alignment helper
    const headerAlign = alignment === 'left' ? 'left' : (alignment === 'center' || alignment === 'mixed' ? 'center' : 'left');
    const bodyAlign = alignment === 'center' ? 'center' : 'left';

    // Preview Watermark
    const previewWatermark = isPreview ? `
      <div style="background: #fef3c7; color: #92400e; font-size: 10px; font-weight: 700; text-align: center; padding: 4px 8px; border: 1px dashed #f59e0b; margin-bottom: 10px; border-radius: 4px; text-transform: uppercase; letter-spacing: 0.5px;">
        <i class="fa-solid fa-eye" style="margin-right: 4px;"></i> LIVE PREVIEW &mdash; SAMPLE DATA ONLY
      </div>
    ` : '';

    // ==========================================
    // 1. THERMAL 58 MM FORMAT
    // ==========================================
    if (format === 'thermal_58') {
      const baseFs = fontSize === 'small' ? '9px' : (fontSize === 'large' ? '11px' : '10px');
      const titleFs = fontSize === 'small' ? '13px' : (fontSize === 'large' ? '16px' : '14px');
      const pad = layout === 'compact' ? '4px' : (layout === 'detailed' ? '8px' : '6px');

      return `
        <div style="font-family: 'Courier New', Courier, monospace; width: 220px; max-width: 100%; margin: 0 auto; padding: ${pad}; background: #fff; color: #000; font-size: ${baseFs}; line-height: 1.35; box-sizing: border-box; text-align: ${bodyAlign};">
          ${previewWatermark}

          <!-- Header / Shop Info -->
          <div style="text-align: ${headerAlign}; border-bottom: ${borderStyle}; padding-bottom: 4px; margin-bottom: 6px;">
            ${design.show_logo ? `<div style="font-size: 18px; margin-bottom: 2px;"><i class="fa-solid fa-store"></i></div>` : ''}
            <div style="font-size: ${titleFs}; font-weight: ${headerStyle === 'simple' ? 'normal' : 'bold'}; text-transform: uppercase; word-break: break-word;">
              ${escapeHtml(design.shop_name || 'ONAM RETAIL')}
            </div>
            ${design.show_store_info && design.shop_address ? `<div style="font-size: 8.5px; color: #333;">${escapeHtml(design.shop_address)}</div>` : ''}
            ${design.show_store_info && (design.contact_number || design.gstin_number) ? `
              <div style="font-size: 8.5px; color: #333;">
                ${design.contact_number ? `Ph: ${escapeHtml(design.contact_number)}` : ''}
                ${design.contact_number && design.gstin_number ? ' | ' : ''}
                ${design.gstin_number ? `GSTIN: ${escapeHtml(design.gstin_number)}` : ''}
              </div>
            ` : ''}
            <div style="font-weight: bold; font-size: 9.5px; margin-top: 3px; letter-spacing: 0.5px;">RETAIL TAX INVOICE</div>
          </div>

          <!-- Metadata -->
          <div style="font-size: 9px; margin-bottom: 6px; border-bottom: ${borderStyle}; padding-bottom: 4px;">
            ${design.show_invoice_datetime ? `
              <div><strong>Inv:</strong> ${escapeHtml(inv.invoice_no || 'DRAFT')}</div>
              <div><strong>Date:</strong> ${escapeHtml(dateFormatted)}</div>
            ` : ''}
            ${design.show_cashier_terminal ? `
              <div><strong>Cashier:</strong> ${escapeHtml(inv.cashier_name || 'POS-01')} | <strong>Term:</strong> ${escapeHtml(inv.terminal_no || 'T1')}</div>
            ` : ''}
            ${design.show_customer_info ? `
              <div><strong>Cust:</strong> ${escapeHtml(inv.customer_name || inv.customer?.name || 'Walk-in')}</div>
              <div><strong>Mob:</strong> ${escapeHtml(inv.customer_mobile || inv.customer?.mobile || '-')}</div>
            ` : ''}
          </div>

          <!-- Items Table -->
          <table style="width: 100%; font-size: ${baseFs}; border-collapse: collapse; margin-bottom: 6px;">
            <thead>
              <tr style="border-bottom: ${borderStyle}; text-align: left;">
                <th style="padding: 2px 0;">Item</th>
                ${design.show_line_calc ? `<th style="text-align: center; width: 30px;">Qty</th>` : ''}
                ${design.show_line_calc ? `<th style="text-align: right; width: 50px;">Total</th>` : ''}
              </tr>
            </thead>
            <tbody>
              ${items.map((item, idx) => `
                <tr style="border-bottom: ${layout === 'detailed' ? softBorderStyle : 'none'};">
                  <td style="padding: 2px 0; word-break: break-word;">
                    <div>${design.show_item_description ? escapeHtml(item.product_name || item.name || 'Item') : `Item #${idx + 1}`}</div>
                    ${design.show_hsn && item.hsn_code ? `<small style="font-size: 8px; color: #555;">HSN: ${escapeHtml(item.hsn_code)}</small>` : ''}
                  </td>
                  ${design.show_line_calc ? `<td style="text-align: center; vertical-align: top; padding: 2px 0;">${item.quantity || 1}</td>` : ''}
                  ${design.show_line_calc ? `<td style="text-align: right; vertical-align: top; padding: 2px 0;">${toRupees(item.item_total)}</td>` : ''}
                </tr>
              `).join('')}
            </tbody>
          </table>

          <!-- Financial Totals -->
          <div style="border-top: ${borderStyle}; padding-top: 4px; font-size: 9.5px; margin-bottom: 6px;">
            <div style="display: flex; justify-content: space-between;">
              <span>Subtotal:</span>
              <span>${formatCurrency(inv.subtotal)}</span>
            </div>
            ${design.show_gst_breakdown ? `
              <div style="display: flex; justify-content: space-between;">
                <span>Total GST:</span>
                <span>${formatCurrency(inv.gst_total)}</span>
              </div>
            ` : ''}
            ${inv.discount_amount > 0 ? `
              <div style="display: flex; justify-content: space-between; color: #dc2626;">
                <span>Discount:</span>
                <span>-${formatCurrency(inv.discount_amount)}</span>
              </div>
            ` : ''}
            ${design.show_wallet_deduction && inv.wallet_deducted > 0 ? `
              <div style="display: flex; justify-content: space-between; color: #059669;">
                <span>Wallet:</span>
                <span>-${formatCurrency(inv.wallet_deducted)}</span>
              </div>
            ` : ''}
            <div style="display: flex; justify-content: space-between; font-size: 12px; font-weight: bold; border-top: 1px solid #000; border-bottom: 1px solid #000; padding: 3px 0; margin-top: 3px;">
              <span>TOTAL:</span>
              <span>${formatCurrency(inv.final_total)}</span>
            </div>
          </div>

          <!-- Payment Details -->
          <div style="font-size: 9px; margin-bottom: 6px; border-bottom: ${borderStyle}; padding-bottom: 4px;">
            ${design.show_payment_method ? `<div><strong>Pay Mode:</strong> ${escapeHtml(inv.payment_method || 'CASH')}</div>` : ''}
            ${design.show_amount_received ? `<div><strong>Received:</strong> ${formatCurrency(inv.amount_paid !== undefined ? inv.amount_paid : inv.final_total)}</div>` : ''}
            ${design.show_balance_due && Number(inv.balance_due) > 0 ? `
              <div style="color: #b91c1c; font-weight: bold;"><strong>Due Balance:</strong> ${formatCurrency(inv.balance_due)}</div>
            ` : ''}
            ${design.show_payment_status ? `
              <div><strong>Status:</strong> <span style="font-weight: bold;">${escapeHtml(inv.payment_status || 'PAID')}</span></div>
            ` : ''}
          </div>

          <!-- Footer -->
          <div style="text-align: center; font-size: 8.5px; padding-top: 2px;">
            <div>${escapeHtml(design.footer_text || 'Thank you! Visit again.')}</div>
          </div>
        </div>
      `;
    }

    // ==========================================
    // 2. THERMAL 80 MM FORMAT (DEFAULT)
    // ==========================================
    if (format === 'thermal_80' || format === 'thermal') {
      const baseFs = fontSize === 'small' ? '10.5px' : (fontSize === 'large' ? '13.5px' : '12px');
      const titleFs = fontSize === 'small' ? '15px' : (fontSize === 'large' ? '18px' : '16px');
      const pad = layout === 'compact' ? '6px' : (layout === 'detailed' ? '14px' : '10px');

      return `
        <div style="font-family: 'Courier New', Courier, monospace; width: 300px; max-width: 100%; margin: 0 auto; padding: ${pad}; background: #fff; color: #000; font-size: ${baseFs}; line-height: 1.4; box-sizing: border-box; text-align: ${bodyAlign};">
          ${previewWatermark}

          <!-- Store Header -->
          <div style="text-align: ${headerAlign}; border-bottom: ${borderStyle}; padding-bottom: 8px; margin-bottom: 8px;">
            ${design.show_logo ? `<div style="font-size: 20px; margin-bottom: 4px;"><i class="fa-solid fa-store"></i></div>` : ''}
            <div style="font-size: ${titleFs}; font-weight: ${headerStyle === 'simple' ? 'normal' : 'bold'}; text-transform: uppercase;">
              ${escapeHtml(design.shop_name || 'ONAM RETAIL MART')}
            </div>
            ${design.show_store_info && design.shop_address ? `<div style="font-size: 11px; color: #333;">${escapeHtml(design.shop_address)}</div>` : ''}
            ${design.show_store_info && (design.contact_number || design.gstin_number) ? `
              <div style="font-size: 11px; color: #333;">
                ${design.gstin_number ? `GSTIN: ${escapeHtml(design.gstin_number)}` : ''}
                ${design.gstin_number && design.contact_number ? ' | ' : ''}
                ${design.contact_number ? `Ph: ${escapeHtml(design.contact_number)}` : ''}
              </div>
            ` : ''}
            <div style="margin-top: 4px; font-weight: bold; font-size: 12px; letter-spacing: 0.5px;">RETAIL TAX INVOICE</div>
          </div>

          <!-- Metadata -->
          <div style="font-size: 11px; margin-bottom: 8px; border-bottom: ${borderStyle}; padding-bottom: 6px;">
            ${design.show_invoice_datetime ? `
              <div><strong>Inv No:</strong> ${escapeHtml(inv.invoice_no || 'DRAFT')}</div>
              <div><strong>Date:</strong> ${escapeHtml(dateFormatted)}</div>
            ` : ''}
            ${design.show_cashier_terminal ? `
              <div><strong>Cashier:</strong> ${escapeHtml(inv.cashier_name || 'POS Admin')} | <strong>Terminal:</strong> ${escapeHtml(inv.terminal_no || 'TR-01')}</div>
            ` : ''}
            ${design.show_customer_info ? `
              <div><strong>Customer:</strong> ${escapeHtml(inv.customer_name || inv.customer?.name || 'Walk-in')}</div>
              <div><strong>Mobile:</strong> ${escapeHtml(inv.customer_mobile || inv.customer?.mobile || '-')}</div>
            ` : ''}
          </div>

          <!-- Items Table -->
          <table style="width: 100%; font-size: 11px; border-collapse: collapse; margin-bottom: 8px;">
            <thead>
              <tr style="border-bottom: ${borderStyle}; text-align: left;">
                <th style="padding: 2px 0;">Item</th>
                ${design.show_line_calc ? `<th style="text-align: center;">Qty</th>` : ''}
                ${design.show_line_calc ? `<th style="text-align: right;">Price</th>` : ''}
                ${design.show_line_calc ? `<th style="text-align: right;">Total</th>` : ''}
              </tr>
            </thead>
            <tbody>
              ${items.map((item, idx) => `
                <tr style="border-bottom: ${layout === 'detailed' ? softBorderStyle : 'none'};">
                  <td style="padding: 3px 0;">
                    <div>${design.show_item_description ? escapeHtml(item.product_name || item.name || 'Product') : `Item #${idx + 1}`}</div>
                    ${design.show_hsn ? `<small style="font-size: 9px; color: #555;">HSN: ${escapeHtml(item.hsn_code || 'N/A')}${item.gst_rate !== undefined ? ` | GST ${item.gst_rate}%` : ''}</small>` : ''}
                  </td>
                  ${design.show_line_calc ? `<td style="text-align: center; vertical-align: top; padding: 3px 0;">${item.quantity || 1}</td>` : ''}
                  ${design.show_line_calc ? `<td style="text-align: right; vertical-align: top; padding: 3px 0;">${toRupees(item.selling_price)}</td>` : ''}
                  ${design.show_line_calc ? `<td style="text-align: right; vertical-align: top; padding: 3px 0;">${toRupees(item.item_total)}</td>` : ''}
                </tr>
              `).join('')}
            </tbody>
          </table>

          <!-- Financial Breakdown -->
          <div style="border-top: ${borderStyle}; padding-top: 6px; font-size: 11px; margin-bottom: 8px;">
            <div style="display: flex; justify-content: space-between;">
              <span>Subtotal:</span>
              <span>${formatCurrency(inv.subtotal)}</span>
            </div>
            ${design.show_gst_breakdown ? `
              <div style="display: flex; justify-content: space-between;">
                <span>Total GST:</span>
                <span>${formatCurrency(inv.gst_total)}</span>
              </div>
            ` : ''}
            ${inv.discount_amount > 0 ? `
              <div style="display: flex; justify-content: space-between; color: #dc2626; font-weight: bold;">
                <span>Extra Discount:</span>
                <span>-${formatCurrency(inv.discount_amount)}</span>
              </div>
            ` : ''}
            ${design.show_wallet_deduction && inv.wallet_deducted > 0 ? `
              <div style="display: flex; justify-content: space-between; color: #059669; font-weight: bold;">
                <span>Wallet Redeemed:</span>
                <span>-${formatCurrency(inv.wallet_deducted)}</span>
              </div>
            ` : ''}
            <div style="display: flex; justify-content: space-between; font-size: 14px; font-weight: bold; border-top: 1px solid #000; border-bottom: 1px solid #000; padding: 4px 0; margin-top: 4px;">
              <span>GRAND TOTAL:</span>
              <span>${formatCurrency(inv.final_total)}</span>
            </div>
          </div>

          <!-- Payment Details -->
          <div style="font-size: 11px; margin-bottom: 8px; border-bottom: ${borderStyle}; padding-bottom: 6px;">
            ${design.show_payment_method ? `<div><strong>Payment Method:</strong> ${escapeHtml(inv.payment_method || 'CASH')}</div>` : ''}
            ${design.show_amount_received ? `<div><strong>Amount Received:</strong> ${formatCurrency(inv.amount_paid !== undefined ? inv.amount_paid : inv.final_total)}</div>` : ''}
            ${design.show_balance_due && Number(inv.balance_due) > 0 ? `
              <div style="color: #b91c1c; font-weight: bold;"><strong>Outstanding Balance:</strong> ${formatCurrency(inv.balance_due)}</div>
            ` : ''}
            ${design.show_payment_status ? `
              <div><strong>Payment Status:</strong> <span style="font-weight: bold;">${escapeHtml(inv.payment_status || 'PAID')}</span></div>
            ` : ''}
          </div>

          <!-- MLM Commission Audit (if active) -->
          ${(typeof window !== 'undefined' && window.FeatureFlags ? window.FeatureFlags.isMlmEnabled() : true) && commissions.length > 0 ? `
            <div style="border: ${borderStyle}; padding: 6px; margin-bottom: 8px; font-size: 10px; background: #fdfdfd;">
              <div style="font-weight: bold; text-align: center; margin-bottom: 4px;">*** MLM DIVIDEND REWARDS ***</div>
              <div style="display: flex; justify-content: space-between; margin-bottom: 2px;">
                <span>Total Net Profit:</span>
                <span>${formatCurrency(inv.net_profit)}</span>
              </div>
              <div style="display: flex; justify-content: space-between; margin-bottom: 4px; font-weight: bold;">
                <span>Dividend Pool (35%):</span>
                <span>${formatCurrency(inv.dividend_pool)}</span>
              </div>
              <div style="border-top: ${softBorderStyle}; padding-top: 3px;">
                ${commissions.map(c => `
                  <div style="display: flex; justify-content: space-between;">
                    <span>${c.generation_level === 0 || c.level === 0 ? 'Customer Cashback (30%)' : `Gen ${c.generation_level || c.level} (${c.percentage}%)`}:</span>
                    <span>+${formatCurrency(c.amount)}</span>
                  </div>
                `).join('')}
              </div>
            </div>
          ` : ''}

          <!-- Footer Message -->
          <div style="text-align: center; font-size: 10px; border-top: ${borderStyle}; padding-top: 6px;">
            <div>${escapeHtml(design.footer_text || 'Thank you for shopping with us!')}</div>
          </div>
        </div>
      `;
    }

    // ==========================================
    // 3. A4 FORMAT (STANDARD GST TAX INVOICE)
    // ==========================================
    const baseFs = fontSize === 'small' ? '11px' : (fontSize === 'large' ? '13px' : '12px');
    const titleFs = fontSize === 'small' ? '20px' : (fontSize === 'large' ? '24px' : '22px');
    const pad = layout === 'compact' ? '20px' : (layout === 'detailed' ? '36px' : '28px');

    return `
      <div style="font-family: var(--font-sans, system-ui, sans-serif); padding: ${pad}; background: #ffffff; color: #0f172a; max-width: 800px; margin: 0 auto; border-radius: 8px; font-size: ${baseFs}; line-height: 1.45; box-sizing: border-box; text-align: ${bodyAlign};">
        ${previewWatermark}

        <!-- Header -->
        <div style="display: flex; justify-content: space-between; align-items: flex-start; border-bottom: 2px solid #0f172a; padding-bottom: 14px; margin-bottom: 16px;">
          <div>
            ${design.show_logo ? `<div style="font-size: 24px; color: #2563eb; margin-bottom: 4px;"><i class="fa-solid fa-store"></i></div>` : ''}
            <div style="font-size: ${titleFs}; font-weight: ${headerStyle === 'simple' ? '600' : '800'}; color: #0f172a; letter-spacing: -0.5px; text-transform: uppercase;">
              ${escapeHtml(design.shop_name || 'ONAM RETAIL MART')}
            </div>
            ${design.show_store_info && design.shop_address ? `<div style="color: #64748b; font-size: 11px; margin-top: 2px;">${escapeHtml(design.shop_address)}</div>` : ''}
            ${design.show_store_info && (design.contact_number || design.gstin_number) ? `
              <div style="color: #64748b; font-size: 11px;">
                ${design.gstin_number ? `GSTIN: ${escapeHtml(design.gstin_number)}` : ''}
                ${design.gstin_number && design.contact_number ? ' | ' : ''}
                ${design.contact_number ? `Ph: ${escapeHtml(design.contact_number)}` : ''}
              </div>
            ` : ''}
          </div>
          <div style="text-align: right;">
            <div style="font-size: 16px; font-weight: 800; color: #2563eb;">ORIGINAL TAX INVOICE</div>
            ${design.show_invoice_datetime ? `
              <div style="font-size: 12px; font-weight: 600; margin-top: 4px;">Invoice #: ${escapeHtml(inv.invoice_no || 'DRAFT')}</div>
              <div style="color: #64748b; font-size: 11px;">Date: ${escapeHtml(dateFormatted)}</div>
            ` : ''}
            ${design.show_cashier_terminal ? `
              <div style="color: #64748b; font-size: 11px;">Cashier: ${escapeHtml(inv.cashier_name || 'POS Admin')} | Term: ${escapeHtml(inv.terminal_no || 'TR-01')}</div>
            ` : ''}
          </div>
        </div>

        <!-- Billed To & Payment Mode Grid -->
        <div style="background: #f8fafc; border: 1px solid #e2e8f0; border-radius: 6px; padding: 12px 16px; margin-bottom: 16px; display: grid; grid-template-columns: 1fr 1fr; gap: 12px;">
          <div>
            <div style="font-size: 11px; font-weight: 700; color: #64748b; text-transform: uppercase;">Billed To:</div>
            ${design.show_customer_info ? `
              <div style="font-size: 14px; font-weight: 700; color: #0f172a;">${escapeHtml(inv.customer_name || inv.customer?.name || 'Walk-in Customer')}</div>
              <div style="color: #475569; font-size: 11px;">Mobile: ${escapeHtml(inv.customer_mobile || inv.customer?.mobile || '-')}</div>
            ` : `<div style="color: #475569; font-size: 12px;">Customer Details Omitted</div>`}
          </div>
          <div>
            <div style="font-size: 11px; font-weight: 700; color: #64748b; text-transform: uppercase;">Payment Details:</div>
            ${design.show_payment_method ? `<div style="color: #0f172a; font-weight: 600;">Method: ${escapeHtml(inv.payment_method || 'Counter POS')}</div>` : ''}
            ${design.show_payment_status ? `<div style="font-weight: 600; color: ${inv.payment_status === 'PARTIAL' ? '#b45309' : '#059669'};">Status: ${escapeHtml(inv.payment_status || 'PAID')}</div>` : ''}
            ${design.show_amount_received ? `<div style="color: #475569; font-size: 11px;">Received: ${formatCurrency(inv.amount_paid !== undefined ? inv.amount_paid : inv.final_total)}</div>` : ''}
            ${design.show_balance_due && Number(inv.balance_due) > 0 ? `<div style="color: #dc2626; font-weight: bold; font-size: 11px;">Due Balance: ${formatCurrency(inv.balance_due)}</div>` : ''}
          </div>
        </div>

        <!-- Items Table -->
        <table style="width: 100%; border-collapse: collapse; margin-bottom: 16px;">
          <thead>
            <tr style="background: #f1f5f9; color: #334155; text-align: left; font-size: 11px;">
              <th style="padding: 8px 10px; border: 1px solid #cbd5e1;">#</th>
              <th style="padding: 8px 10px; border: 1px solid #cbd5e1;">Item Description</th>
              ${design.show_hsn ? `<th style="padding: 8px 10px; border: 1px solid #cbd5e1;">HSN / SAC</th>` : ''}
              ${design.show_line_calc ? `<th style="padding: 8px 10px; border: 1px solid #cbd5e1; text-align: center;">Qty</th>` : ''}
              ${design.show_line_calc ? `<th style="padding: 8px 10px; border: 1px solid #cbd5e1; text-align: right;">Unit Price</th>` : ''}
              ${design.show_gst_breakdown ? `<th style="padding: 8px 10px; border: 1px solid #cbd5e1; text-align: right;">GST Rate</th>` : ''}
              ${design.show_gst_breakdown ? `<th style="padding: 8px 10px; border: 1px solid #cbd5e1; text-align: right;">GST Amount</th>` : ''}
              <th style="padding: 8px 10px; border: 1px solid #cbd5e1; text-align: right;">Total</th>
            </tr>
          </thead>
          <tbody>
            ${items.map((item, idx) => `
              <tr style="border-bottom: 1px solid #e2e8f0;">
                <td style="padding: 8px 10px; border: 1px solid #e2e8f0;">${idx + 1}</td>
                <td style="padding: 8px 10px; border: 1px solid #e2e8f0; font-weight: 600;">
                  ${design.show_item_description ? escapeHtml(item.product_name || item.name || 'Product') : `Item #${idx + 1}`}
                </td>
                ${design.show_hsn ? `<td style="padding: 8px 10px; border: 1px solid #e2e8f0; font-family: monospace;">${escapeHtml(item.hsn_code || 'N/A')}</td>` : ''}
                ${design.show_line_calc ? `<td style="padding: 8px 10px; border: 1px solid #e2e8f0; text-align: center;">${item.quantity || 1}</td>` : ''}
                ${design.show_line_calc ? `<td style="padding: 8px 10px; border: 1px solid #e2e8f0; text-align: right;">${formatCurrency(item.selling_price)}</td>` : ''}
                ${design.show_gst_breakdown ? `<td style="padding: 8px 10px; border: 1px solid #e2e8f0; text-align: right;">${item.gst_rate || 0}%</td>` : ''}
                ${design.show_gst_breakdown ? `<td style="padding: 8px 10px; border: 1px solid #e2e8f0; text-align: right;">${formatCurrency(item.item_gst)}</td>` : ''}
                <td style="padding: 8px 10px; border: 1px solid #e2e8f0; text-align: right; font-weight: 700;">${formatCurrency(item.item_total)}</td>
              </tr>
            `).join('')}
          </tbody>
        </table>

        <!-- Summary & Totals -->
        <div style="display: flex; justify-content: space-between; align-items: flex-start; margin-bottom: 16px;">
          <!-- Left: MLM Dividend or Payment Note -->
          <div style="flex: 1; max-width: 420px;">
            ${(typeof window !== 'undefined' && window.FeatureFlags ? window.FeatureFlags.isMlmEnabled() : true) && commissions.length > 0 ? `
              <div style="background: #f8fafc; border: 1px solid #e2e8f0; border-radius: 6px; padding: 12px;">
                <div style="font-weight: 700; color: #1e40af; margin-bottom: 4px; font-size: 11px;">5-Generation Dividend Distribution Audit</div>
                <div style="font-size: 10px; color: #64748b; margin-bottom: 6px;">
                  Net Profit: <strong>${formatCurrency(inv.net_profit)}</strong> | 35% Pool: <strong>${formatCurrency(inv.dividend_pool)}</strong>
                </div>
                <div style="font-size: 10px;">
                  ${commissions.map(c => `
                    <div style="display: flex; justify-content: space-between; padding: 2px 0; border-bottom: 1px dashed #e2e8f0;">
                      <span>${c.generation_level === 0 || c.level === 0 ? 'Customer Self (30%)' : `Gen ${c.generation_level || c.level} (${c.percentage}%)`}:</span>
                      <span style="font-weight: 600; color: #059669;">+${formatCurrency(c.amount)}</span>
                    </div>
                  `).join('')}
                </div>
              </div>
            ` : `
              <div style="color: #64748b; font-size: 11px;">
                ${escapeHtml(design.footer_text || 'Thank you for your business!')}
              </div>
            `}
          </div>

          <!-- Right: Totals Box -->
          <div style="width: 280px; font-size: 12px;">
            <div style="display: flex; justify-content: space-between; padding: 3px 0;">
              <span style="color: #64748b;">Subtotal:</span>
              <span>${formatCurrency(inv.subtotal)}</span>
            </div>
            ${design.show_gst_breakdown ? `
              <div style="display: flex; justify-content: space-between; padding: 3px 0;">
                <span style="color: #64748b;">CGST (Split):</span>
                <span>${formatCurrency(Math.floor((inv.gst_total || 0) / 2))}</span>
              </div>
              <div style="display: flex; justify-content: space-between; padding: 3px 0;">
                <span style="color: #64748b;">SGST (Split):</span>
                <span>${formatCurrency(Math.ceil((inv.gst_total || 0) / 2))}</span>
              </div>
            ` : ''}
            ${inv.discount_amount > 0 ? `
              <div style="display: flex; justify-content: space-between; padding: 3px 0; color: #dc2626; font-weight: bold;">
                <span>Extra Discount:</span>
                <span>-${formatCurrency(inv.discount_amount)}</span>
              </div>
            ` : ''}
            ${design.show_wallet_deduction && inv.wallet_deducted > 0 ? `
              <div style="display: flex; justify-content: space-between; padding: 3px 0; color: #059669; font-weight: bold;">
                <span>Wallet Redeemed:</span>
                <span>-${formatCurrency(inv.wallet_deducted)}</span>
              </div>
            ` : ''}
            <div style="display: flex; justify-content: space-between; padding: 6px 0; border-top: 2px solid #0f172a; margin-top: 4px; font-size: 15px; font-weight: 800; color: #0f172a;">
              <span>Total Amount:</span>
              <span>${formatCurrency(inv.final_total)}</span>
            </div>
          </div>
        </div>

        <!-- Footer terms and Signatory -->
        <div style="border-top: 1px solid #e2e8f0; padding-top: 12px; display: flex; justify-content: space-between; color: #94a3b8; font-size: 11px;">
          <div>${escapeHtml(design.footer_text || 'Goods once sold will only be exchanged as per store policy.')}</div>
          <div style="font-weight: 600; color: #64748b;">Authorized Signatory</div>
        </div>
      </div>
    `;
  },

  print() {
    window.print();
  }
};

// Expose on window for browser environment
if (typeof window !== 'undefined') {
  window.ReceiptManager = ReceiptManager;
  window.escapeHtml = escapeHtml;
  window.formatCurrency = formatCurrency;
}

// Export for node regression testing
if (typeof module !== 'undefined' && module.exports) {
  module.exports = ReceiptManager;
  module.exports.escapeHtml = escapeHtml;
  module.exports.formatCurrency = formatCurrency;
}
