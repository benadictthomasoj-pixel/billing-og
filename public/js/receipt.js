/**
 * Thermal (80mm) & A4 Tax Invoice Generator and Print Manager
 */

const ReceiptManager = {
  currentInvoice: null,
  currentFormat: 'thermal', // 'thermal' or 'a4'

  showReceiptModal(invoiceData, format = 'thermal', autoPrint = false) {
    this.currentInvoice = invoiceData;
    this.currentFormat = format;
    this.render();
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
    this.currentFormat = format;
    const btnThermal = document.getElementById('btn-receipt-thermal');
    const btnA4 = document.getElementById('btn-receipt-a4');

    if (btnThermal && btnA4) {
      if (format === 'thermal') {
        btnThermal.className = 'px-3 py-1 text-xs font-semibold rounded-md text-white bg-blue-600 shadow-sm';
        btnA4.className = 'px-3 py-1 text-xs font-semibold rounded-md text-slate-700 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white';
      } else {
        btnA4.className = 'px-3 py-1 text-xs font-semibold rounded-md text-white bg-blue-600 shadow-sm';
        btnThermal.className = 'px-3 py-1 text-xs font-semibold rounded-md text-slate-700 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white';
      }
    }

    this.render();
  },

  render() {
    const container = document.getElementById('receipt-preview-content');
    const printable = document.getElementById('printable-receipt');
    if (!container || !this.currentInvoice) return;

    const inv = this.currentInvoice;
    const items = inv.items || [];
    const commissions = inv.distributions || inv.commissions || [];
    const dateFormatted = new Date(inv.created_at || Date.now()).toLocaleString('en-IN', {
      dateStyle: 'medium',
      timeStyle: 'short'
    });

    let html = '';

    if (this.currentFormat === 'thermal') {
      html = `
        <div style="font-family: 'Courier New', Courier, monospace; width: 300px; margin: 0 auto; padding: 10px; background: #fff; color: #000; font-size: 12px; line-height: 1.4;">
          <div style="text-align: center; border-bottom: 1px dashed #000; padding-bottom: 8px; margin-bottom: 8px;">
            <div style="font-size: 16px; font-weight: bold;">SUPERIOR RETAIL MART</div>
            <div style="font-size: 11px;">123 Main Commercial Street, Metro City</div>
            <div style="font-size: 11px;">GSTIN: 29ABCDE1234F1Z5 | Ph: 9876500000</div>
            <div style="margin-top: 4px; font-weight: bold;">RETAIL TAX INVOICE</div>
          </div>

          <div style="font-size: 11px; margin-bottom: 8px; border-bottom: 1px dashed #000; padding-bottom: 6px;">
            <div><strong>Inv No:</strong> ${inv.invoice_no}</div>
            <div><strong>Date:</strong> ${dateFormatted}</div>
            <div><strong>Customer:</strong> ${inv.customer?.name || inv.customer_name || 'Walk-in'}</div>
            <div><strong>Mobile:</strong> ${inv.customer?.mobile || inv.customer_mobile || '-'}</div>
          </div>

          <table style="width: 100%; font-size: 11px; border-collapse: collapse; margin-bottom: 8px;">
            <thead>
              <tr style="border-bottom: 1px dashed #000; text-align: left;">
                <th style="padding: 2px 0;">Item</th>
                <th style="text-align: center;">Qty</th>
                <th style="text-align: right;">Price</th>
                <th style="text-align: right;">Total</th>
              </tr>
            </thead>
            <tbody>
              ${items.map(item => `
                <tr>
                  <td style="padding: 3px 0;">
                    <div>${item.product_name || item.name}</div>
                    <small style="font-size: 9px; color: #555;">HSN: ${item.hsn_code || 'N/A'} | GST ${item.gst_rate}% (${API.formatINR(item.item_gst)})</small>
                  </td>
                  <td style="text-align: center; vertical-align: top;">${item.quantity}</td>
                  <td style="text-align: right; vertical-align: top;">${API.toRupees(item.selling_price)}</td>
                  <td style="text-align: right; vertical-align: top;">${API.toRupees(item.item_total)}</td>
                </tr>
              `).join('')}
            </tbody>
          </table>

          <div style="border-top: 1px dashed #000; padding-top: 6px; font-size: 11px; margin-bottom: 8px;">
            <div style="display: flex; justify-content: space-between;">
              <span>Subtotal:</span>
              <span>${API.formatINR(inv.subtotal)}</span>
            </div>
            <div style="display: flex; justify-content: space-between;">
              <span>Total GST:</span>
              <span>${API.formatINR(inv.gst_total)}</span>
            </div>
            ${inv.discount_amount > 0 ? `
              <div style="display: flex; justify-content: space-between; color: #dc2626; font-weight: bold;">
                <span>Extra Discount:</span>
                <span>-${API.formatINR(inv.discount_amount)}</span>
              </div>
            ` : ''}
            ${inv.wallet_deducted > 0 ? `
              <div style="display: flex; justify-content: space-between; color: #059669; font-weight: bold;">
                <span>Wallet Redeemed:</span>
                <span>-${API.formatINR(inv.wallet_deducted)}</span>
              </div>
            ` : ''}
            <div style="display: flex; justify-content: space-between; font-size: 14px; font-weight: bold; border-top: 1px solid #000; border-bottom: 1px solid #000; padding: 4px 0; margin-top: 4px;">
              <span>GRAND TOTAL:</span>
              <span>${API.formatINR(inv.final_total)}</span>
            </div>
          </div>

          ${commissions.length > 0 ? `
            <div style="border: 1px dashed #000; padding: 6px; margin-bottom: 8px; font-size: 10px; background: #fdfdfd;">
              <div style="font-weight: bold; text-align: center; margin-bottom: 4px;">*** MLM DIVIDEND REWARDS ***</div>
              <div style="display: flex; justify-content: space-between; margin-bottom: 2px;">
                <span>Total Net Profit:</span>
                <span>${API.formatINR(inv.net_profit)}</span>
              </div>
              <div style="display: flex; justify-content: space-between; margin-bottom: 4px; font-weight: bold;">
                <span>Dividend Pool (35%):</span>
                <span>${API.formatINR(inv.dividend_pool)}</span>
              </div>
              <div style="border-top: 1px dotted #ccc; padding-top: 3px;">
                ${commissions.map(c => `
                  <div style="display: flex; justify-content: space-between;">
                    <span>${c.generation_level === 0 || c.level === 0 ? 'Customer Cashback (30%)' : `Gen ${c.generation_level || c.level} (${c.percentage}%)`}:</span>
                    <span>+${API.formatINR(c.amount)}</span>
                  </div>
                `).join('')}
              </div>
            </div>
          ` : ''}

          <div style="text-align: center; font-size: 10px; border-top: 1px dashed #000; padding-top: 6px;">
            <div>Thank you for shopping with us!</div>
            <div>Track rewards & wallet at <strong>http://localhost:3000/portal</strong></div>
          </div>
        </div>
      `;
    } else {
      // A4 Format Tax Invoice
      html = `
        <div style="font-family: var(--font-sans); padding: 32px; background: #ffffff; color: #0f172a; max-width: 800px; margin: 0 auto; border-radius: 8px; font-size: 12px;">
          <div style="display: flex; justify-content: space-between; align-items: flex-start; border-bottom: 2px solid #0f172a; padding-bottom: 16px; margin-bottom: 16px;">
            <div>
              <div style="font-size: 22px; font-weight: 800; color: #0f172a; letter-spacing: -0.5px;">SUPERIOR RETAIL MART</div>
              <div style="color: #64748b; font-size: 12px; margin-top: 2px;">123 Main Commercial Street, Metro City - 560001</div>
              <div style="color: #64748b; font-size: 12px;">GSTIN: 29ABCDE1234F1Z5 | PAN: ABCDE1234F</div>
            </div>
            <div style="text-align: right;">
              <div style="font-size: 16px; font-weight: 800; color: #2563eb;">ORIGINAL TAX INVOICE</div>
              <div style="font-size: 12px; font-weight: 600; margin-top: 4px;">Invoice #: ${inv.invoice_no}</div>
              <div style="color: #64748b; font-size: 11px;">Date: ${dateFormatted}</div>
            </div>
          </div>

          <div style="background: #f8fafc; border: 1px solid #e2e8f0; border-radius: 6px; padding: 12px 16px; margin-bottom: 16px; display: grid; grid-template-columns: 1fr 1fr; gap: 12px;">
            <div>
              <div style="font-size: 11px; font-weight: 700; color: #64748b; text-transform: uppercase;">Billed To:</div>
              <div style="font-size: 14px; font-weight: 700; color: #0f172a;">${inv.customer?.name || inv.customer_name || 'Walk-in Customer'}</div>
              <div style="color: #475569;">Mobile: ${inv.customer?.mobile || inv.customer_mobile || '-'}</div>
            </div>
            <div>
              <div style="font-size: 11px; font-weight: 700; color: #64748b; text-transform: uppercase;">Payment Mode & Status:</div>
              <div style="color: #0f172a; font-weight: 600;">Cash / Counter POS</div>
              <div style="color: #059669; font-weight: 600;">Status: Paid</div>
            </div>
          </div>

          <table style="width: 100%; border-collapse: collapse; margin-bottom: 16px;">
            <thead>
              <tr style="background: #f1f5f9; color: #334155; text-align: left; font-size: 12px;">
                <th style="padding: 10px; border: 1px solid #cbd5e1;">#</th>
                <th style="padding: 10px; border: 1px solid #cbd5e1;">Item Description</th>
                <th style="padding: 10px; border: 1px solid #cbd5e1;">HSN / SAC</th>
                <th style="padding: 10px; border: 1px solid #cbd5e1; text-align: center;">Qty</th>
                <th style="padding: 10px; border: 1px solid #cbd5e1; text-align: right;">Unit Price</th>
                <th style="padding: 10px; border: 1px solid #cbd5e1; text-align: right;">GST Rate</th>
                <th style="padding: 10px; border: 1px solid #cbd5e1; text-align: right;">GST Amount</th>
                <th style="padding: 10px; border: 1px solid #cbd5e1; text-align: right;">Total</th>
              </tr>
            </thead>
            <tbody>
              ${items.map((item, idx) => `
                <tr style="border-bottom: 1px solid #e2e8f0;">
                  <td style="padding: 8px 10px; border: 1px solid #e2e8f0;">${idx + 1}</td>
                  <td style="padding: 8px 10px; border: 1px solid #e2e8f0; font-weight: 600;">${item.product_name || item.name}</td>
                  <td style="padding: 8px 10px; border: 1px solid #e2e8f0; font-family: monospace;">${item.hsn_code || item.sku || 'N/A'}</td>
                  <td style="padding: 8px 10px; border: 1px solid #e2e8f0; text-align: center;">${item.quantity}</td>
                  <td style="padding: 8px 10px; border: 1px solid #e2e8f0; text-align: right;">${API.formatINR(item.selling_price)}</td>
                  <td style="padding: 8px 10px; border: 1px solid #e2e8f0; text-align: right;">${item.gst_rate}%</td>
                  <td style="padding: 8px 10px; border: 1px solid #e2e8f0; text-align: right;">${API.formatINR(item.item_gst)}</td>
                  <td style="padding: 8px 10px; border: 1px solid #e2e8f0; text-align: right; font-weight: 700;">${API.formatINR(item.item_total)}</td>
                </tr>
              `).join('')}
            </tbody>
          </table>

          <div style="display: flex; justify-content: space-between; align-items: flex-start; margin-bottom: 16px;">
            <div style="flex: 1; max-width: 420px; background: #f8fafc; border: 1px solid #e2e8f0; border-radius: 6px; padding: 12px;">
              <div style="font-weight: 700; color: #1e40af; margin-bottom: 6px;">5-Generation Dividend Distribution Audit</div>
              <div style="font-size: 11px; color: #64748b; margin-bottom: 8px;">
                Net Profit: <strong>${API.formatINR(inv.net_profit)}</strong> | 35% Pool: <strong>${API.formatINR(inv.dividend_pool)}</strong>
              </div>
              <div style="font-size: 11px;">
                ${commissions.map(c => `
                  <div style="display: flex; justify-content: space-between; padding: 2px 0; border-bottom: 1px dashed #e2e8f0;">
                    <span>${c.generation_level === 0 || c.level === 0 ? 'Customer Self (30%)' : `Gen ${c.generation_level || c.level} (${c.percentage}%)`}:</span>
                    <span style="font-weight: 600; color: #059669;">+${API.formatINR(c.amount)}</span>
                  </div>
                `).join('')}
              </div>
            </div>

            <div style="width: 280px; font-size: 13px;">
              <div style="display: flex; justify-content: space-between; padding: 4px 0;">
                <span style="color: #64748b;">Subtotal:</span>
                <span>${API.formatINR(inv.subtotal)}</span>
              </div>
              <div style="display: flex; justify-content: space-between; padding: 4px 0;">
                <span style="color: #64748b;">CGST (Split):</span>
                <span>${API.formatINR(Math.floor(inv.gst_total / 2))}</span>
              </div>
              <div style="display: flex; justify-content: space-between; padding: 4px 0;">
                <span style="color: #64748b;">SGST (Split):</span>
                <span>${API.formatINR(Math.ceil(inv.gst_total / 2))}</span>
              </div>
              ${inv.discount_amount > 0 ? `
                <div style="display: flex; justify-content: space-between; padding: 4px 0; color: #dc2626; font-weight: bold;">
                  <span>Extra Discount:</span>
                  <span>-${API.formatINR(inv.discount_amount)}</span>
                </div>
              ` : ''}
              ${inv.wallet_deducted > 0 ? `
                <div style="display: flex; justify-content: space-between; padding: 4px 0; color: #059669; font-weight: bold;">
                  <span>Wallet Redeemed:</span>
                  <span>-${API.formatINR(inv.wallet_deducted)}</span>
                </div>
              ` : ''}
              <div style="display: flex; justify-content: space-between; padding: 8px 0; border-top: 2px solid #0f172a; margin-top: 6px; font-size: 16px; font-weight: 800; color: #0f172a;">
                <span>Total Amount:</span>
                <span>${API.formatINR(inv.final_total)}</span>
              </div>
            </div>
          </div>

          <div style="border-top: 1px solid #e2e8f0; padding-top: 12px; display: flex; justify-content: space-between; color: #94a3b8; font-size: 11px;">
            <div>Terms: Goods once sold will only be exchanged as per store policy within 7 days.</div>
            <div style="font-weight: 600;">Authorized Signatory</div>
          </div>
        </div>
      `;
    }

    container.innerHTML = html;
    if (printable) printable.innerHTML = html;
  },

  print() {
    window.print();
  }
};
