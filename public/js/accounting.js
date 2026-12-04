/**
 * public/js/accounting.js
 *
 * ONAM Digital Cash-Book & Daily Accounting Ledger Module
 * Modeled after traditional retail accounting registers.
 * Strictly restricted to ONAM Admin.
 */

window.Accounting = {
  currentPeriod: 'today',
  currentStartDate: '',
  currentEndDate: '',
  currentData: null,

  formatDateTime(isoOrDateStr) {
    if (!isoOrDateStr) return '--:--';
    const d = new Date(isoOrDateStr);
    if (isNaN(d.getTime())) return String(isoOrDateStr);
    const datePart = d.toLocaleDateString('en-IN', {
      day: '2-digit',
      month: 'short',
      year: 'numeric'
    });
    const timePart = d.toLocaleTimeString('en-IN', {
      hour: '2-digit',
      minute: '2-digit',
      hour12: true
    }).toLowerCase();
    return `${datePart}, ${timePart}`;
  },

  formatDateOnly(isoOrDateStr) {
    if (!isoOrDateStr) return '--';
    const d = new Date(isoOrDateStr.length === 10 ? `${isoOrDateStr}T12:00:00Z` : isoOrDateStr);
    if (isNaN(d.getTime())) return String(isoOrDateStr);
    return d.toLocaleDateString('en-IN', {
      day: '2-digit',
      month: 'short',
      year: 'numeric'
    });
  },

  async init() {
    this.bindEvents();
    const today = new Date().toISOString().slice(0, 10);
    this.currentStartDate = today;
    this.currentEndDate = today;

    const startInput = document.getElementById('acc-start-date');
    const endInput = document.getElementById('acc-end-date');
    if (startInput) startInput.value = today;
    if (endInput) endInput.value = today;
  },

  bindEvents() {
    // Period filter buttons
    document.querySelectorAll('[data-acc-period]').forEach(btn => {
      btn.addEventListener('click', (e) => {
        const period = e.currentTarget.dataset.accPeriod;
        this.setPeriod(period);
      });
    });

    // Date range inputs
    const startInput = document.getElementById('acc-start-date');
    const endInput = document.getElementById('acc-end-date');
    if (startInput && endInput) {
      const onDateChange = () => {
        this.currentPeriod = 'custom';
        this.currentStartDate = startInput.value;
        this.currentEndDate = endInput.value;
        this.updatePeriodButtons('custom');
        this.loadLedger();
      };
      startInput.addEventListener('change', onDateChange);
      endInput.addEventListener('change', onDateChange);
    }

    // Modal close events
    const drillModal = document.getElementById('acc-drilldown-modal');
    if (drillModal) {
      drillModal.addEventListener('click', (e) => {
        if (e.target === drillModal) this.closeDrilldownModal();
      });
    }

    const adjModal = document.getElementById('acc-adjustment-modal');
    if (adjModal) {
      adjModal.addEventListener('click', (e) => {
        if (e.target === adjModal) this.closeAdjustmentModal();
      });
    }

    // Form submit for adjustment
    const adjForm = document.getElementById('acc-adjustment-form');
    if (adjForm) {
      adjForm.addEventListener('submit', (e) => {
        e.preventDefault();
        this.submitAdjustment();
      });
    }
  },

  setPeriod(period) {
    this.currentPeriod = period;
    const now = new Date();
    const todayStr = now.toISOString().slice(0, 10);

    if (period === 'today') {
      this.currentStartDate = todayStr;
      this.currentEndDate = todayStr;
    } else if (period === 'month') {
      this.currentStartDate = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-01`;
      this.currentEndDate = todayStr;
    } else if (period === 'year') {
      this.currentStartDate = `${now.getFullYear()}-01-01`;
      this.currentEndDate = todayStr;
    }

    const startInput = document.getElementById('acc-start-date');
    const endInput = document.getElementById('acc-end-date');
    if (startInput) startInput.value = this.currentStartDate;
    if (endInput) endInput.value = this.currentEndDate;

    this.updatePeriodButtons(period);
    this.loadLedger();
  },

  updatePeriodButtons(activePeriod) {
    document.querySelectorAll('[data-acc-period]').forEach(btn => {
      const p = btn.dataset.accPeriod;
      if (p === activePeriod) {
        btn.className = 'btn btn-primary text-xs py-1.5 px-3 rounded-lg font-bold shadow-sm';
      } else {
        btn.className = 'btn btn-secondary text-xs py-1.5 px-3 rounded-lg text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800';
      }
    });
  },

  async loadLedger() {
    const tbody = document.getElementById('acc-ledger-tbody');
    if (tbody) {
      tbody.innerHTML = `<tr><td colspan="19" class="text-center py-10 text-slate-400"><i class="fa-solid fa-spinner fa-spin mr-2"></i> Loading daily cash-book ledger...</td></tr>`;
    }

    try {
      const res = await API.getAccountingLedger({
        period: this.currentPeriod,
        startDate: this.currentStartDate,
        endDate: this.currentEndDate
      });

      if (!res || !res.success) {
        throw new Error(res?.message || 'Failed to load accounting ledger.');
      }

      this.currentData = res;
      this.renderSummaryCards(res.summary_cards);
      this.renderLedgerTable(res.entries);
    } catch (err) {
      if (tbody) {
        tbody.innerHTML = `<tr><td colspan="19" class="text-center py-8 text-rose-500 font-bold"><i class="fa-solid fa-circle-exclamation mr-1.5"></i> ${err.message}</td></tr>`;
      }
    }
  },

  renderSummaryCards(s) {
    if (!s) return;

    const setVal = (id, val) => {
      const el = document.getElementById(id);
      if (el) el.textContent = API.formatINR(val);
    };

    setVal('acc-card-opening', s.opening_balance_paise);
    setVal('acc-card-incoming', s.total_incoming_paise);
    setVal('acc-card-sales-recv', s.sales_received_paise);
    setVal('acc-card-other-income', s.other_income_paise);
    setVal('acc-card-purchases', s.purchases_paise);
    setVal('acc-card-expenses', s.expenses_paise);
    setVal('acc-card-outgoing', s.total_outgoing_paise);
    setVal('acc-card-expected', s.expected_closing_paise);

    // Opening card subtext with date and time
    const openSubEl = document.getElementById('acc-card-opening-sub');
    if (openSubEl) {
      if (s.opened_at) {
        openSubEl.textContent = `Opened: ${this.formatDateTime(s.opened_at)}`;
      } else {
        openSubEl.textContent = 'Drawer Start Float';
      }
    }

    // Opening card next day preview
    const nextDayBox = document.getElementById('acc-card-next-day-box');
    const nextDayDateEl = document.getElementById('acc-next-day-date');
    const nextDayAmountEl = document.getElementById('acc-next-day-amount');
    if (nextDayBox) {
      if (s.shift_status === 'CLOSED' && s.next_day_date) {
        if (nextDayDateEl) nextDayDateEl.textContent = this.formatDateOnly(s.next_day_date);
        if (nextDayAmountEl) nextDayAmountEl.textContent = API.formatINR(s.next_day_opening_paise);
        nextDayBox.classList.remove('hidden');
      } else {
        nextDayBox.classList.add('hidden');
      }
    }

    // Actual closing & discrepancy card
    const actualEl = document.getElementById('acc-card-actual');
    const actualSubEl = document.getElementById('acc-card-actual-sub');
    const discEl = document.getElementById('acc-card-discrepancy');
    const discBadge = document.getElementById('acc-card-discrepancy-badge');

    if (actualEl) {
      if (s.actual_closing_paise !== null) {
        actualEl.textContent = API.formatINR(s.actual_closing_paise);
      } else {
        actualEl.textContent = 'Shift Open';
      }
    }

    if (actualSubEl) {
      if (s.actual_closing_paise !== null && s.closed_at) {
        actualSubEl.textContent = `Finalized: ${this.formatDateTime(s.closed_at)}`;
      } else if (s.actual_closing_paise !== null) {
        actualSubEl.textContent = 'Shift Closed & Reconciled';
      } else {
        actualSubEl.textContent = 'Awaiting Physical Count';
      }
    }

    if (discEl && discBadge) {
      if (s.actual_closing_paise === null) {
        discEl.textContent = '--';
        discBadge.textContent = 'Active Shift';
        discBadge.className = 'badge text-[10px] font-bold px-2 py-0.5 rounded-full bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-300';
      } else {
        const disc = s.discrepancy_paise || 0;
        if (disc === 0) {
          discEl.textContent = '₹0.00';
          discBadge.textContent = 'Balanced';
          discBadge.className = 'badge text-[10px] font-bold px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300';
        } else if (disc > 0) {
          discEl.textContent = `+${API.formatINR(disc)}`;
          discBadge.textContent = 'Surplus (Overage)';
          discBadge.className = 'badge text-[10px] font-bold px-2 py-0.5 rounded-full bg-blue-100 text-blue-800 dark:bg-blue-950/60 dark:text-blue-300';
        } else {
          discEl.textContent = `-${API.formatINR(Math.abs(disc))}`;
          discBadge.textContent = 'Deficit (Shortage)';
          discBadge.className = 'badge text-[10px] font-bold px-2 py-0.5 rounded-full bg-rose-100 text-rose-800 dark:bg-rose-950/60 dark:text-rose-300';
        }
      }
    }
  },

  renderLedgerTable(entries) {
    const tbody = document.getElementById('acc-ledger-tbody');
    const countEl = document.getElementById('acc-ledger-row-count');
    if (!tbody) return;

    if (!entries || entries.length === 0) {
      tbody.innerHTML = `<tr><td colspan="19" class="text-center py-10 text-slate-400">No accounting transactions found for this period</td></tr>`;
      if (countEl) countEl.textContent = '0 entries';
      return;
    }

    if (countEl) countEl.textContent = `${entries.length} entries`;

    const toINR = (paise) => {
      if (!paise || paise === 0) return '-';
      return API.formatINR(paise);
    };

    tbody.innerHTML = entries.map((e, idx) => {
      const isOpening = e.is_opening;
      const isClosing = e.is_closing;
      const rowClass = isOpening 
        ? 'bg-amber-50/60 dark:bg-amber-950/30 font-semibold border-b border-amber-200 dark:border-amber-900' 
        : (isClosing
          ? 'bg-indigo-50/70 dark:bg-indigo-950/40 font-semibold border-b border-indigo-200 dark:border-indigo-800'
          : 'hover:bg-slate-50 dark:hover:bg-slate-800/50 transition-colors border-b border-slate-100 dark:border-slate-800');

      const typeBadge = isOpening
        ? `<span class="badge text-[9px] font-extrabold uppercase bg-amber-100 text-amber-800 dark:bg-amber-900/50 dark:text-amber-300 px-1.5 py-0.5 rounded">OPENING</span>`
        : (isClosing
          ? `<span class="badge text-[9px] font-extrabold uppercase bg-indigo-100 text-indigo-800 dark:bg-indigo-900/60 dark:text-indigo-300 px-1.5 py-0.5 rounded">CLOSING</span>`
          : (e.type === 'SALES_BILL' 
            ? `<span class="badge text-[9px] font-extrabold uppercase bg-emerald-100 text-emerald-800 dark:bg-emerald-900/50 dark:text-emerald-300 px-1.5 py-0.5 rounded">SALES</span>`
            : (e.type === 'KHATA_COLLECTION' 
              ? `<span class="badge text-[9px] font-extrabold uppercase bg-blue-100 text-blue-800 dark:bg-blue-900/50 dark:text-blue-300 px-1.5 py-0.5 rounded">KHATA</span>`
              : (e.type === 'EXPENSE'
                ? `<span class="badge text-[9px] font-extrabold uppercase bg-rose-100 text-rose-800 dark:bg-rose-900/50 dark:text-rose-300 px-1.5 py-0.5 rounded">EXPENSE</span>`
                : (e.type === 'STOCK_PURCHASE'
                  ? `<span class="badge text-[9px] font-extrabold uppercase bg-purple-100 text-purple-800 dark:bg-purple-900/50 dark:text-purple-300 px-1.5 py-0.5 rounded">PURCHASE</span>`
                  : `<span class="badge text-[9px] font-extrabold uppercase bg-slate-200 text-slate-800 dark:bg-slate-700 dark:text-slate-300 px-1.5 py-0.5 rounded">MANUAL</span>`)))));

      const drillBtn = (e.source_id && e.type) 
        ? `<button class="btn btn-secondary text-[10px] py-0.5 px-2 rounded hover:bg-blue-50 text-blue-600 dark:text-blue-400" onclick="Accounting.openDrilldown('${e.type}', ${e.source_id})" title="Drill-down source record">
             <i class="fa-solid fa-magnifying-glass-arrow-right"></i>
           </button>`
        : `<span class="text-slate-300 dark:text-slate-600 text-xs">-</span>`;

      return `
        <tr class="${rowClass} text-[11px] leading-relaxed">
          <td class="font-mono text-slate-500 py-2.5 px-2 text-center">${idx + 1}</td>
          <td class="font-mono font-medium text-slate-700 dark:text-slate-300 py-2.5 px-2.5 whitespace-nowrap">${e.date}</td>
          <td class="font-mono font-bold text-slate-800 dark:text-slate-100 py-2.5 px-2.5 whitespace-nowrap">
            ${e.ref_no}
            <div class="mt-0.5">${typeBadge}</div>
          </td>
          <td class="py-2.5 px-3 font-medium text-slate-800 dark:text-slate-200 min-w-[200px]">
            ${e.particulars}
          </td>
          <td class="font-mono text-right py-2.5 px-2">${toINR(e.purchase_bill_amount)}</td>
          <td class="font-mono text-right py-2.5 px-2 font-semibold text-slate-900 dark:text-white">${toINR(e.sales_bill_amount)}</td>
          <td class="font-mono text-right py-2.5 px-2 text-slate-400">${toINR(e.debit_note_amount)}</td>
          <td class="font-mono text-right py-2.5 px-2 text-emerald-600 dark:text-emerald-400 font-semibold">${toINR(e.bill_amount_received)}</td>
          <td class="font-mono text-right py-2.5 px-2 text-amber-600 dark:text-amber-400">${toINR(e.credit_bill_amount)}</td>
          <td class="font-mono text-right py-2.5 px-2 text-blue-600 dark:text-blue-400">${toINR(e.other_cash_received)}</td>
          <td class="font-mono text-right py-2.5 px-2 text-emerald-700 dark:text-emerald-300 font-bold">${toINR(e.cash_amount_received)}</td>
          <td class="font-mono text-right py-2.5 px-2 font-bold text-emerald-600 dark:text-emerald-400">${toINR(e.total_amount_received)}</td>
          <td class="font-mono text-right py-2.5 px-2 text-slate-400">${toINR(e.amount_payable)}</td>
          <td class="font-mono text-right py-2.5 px-2 text-rose-600 dark:text-rose-400">${toINR(e.purchase_payment_made)}</td>
          <td class="font-mono text-right py-2.5 px-2 text-slate-400">${toINR(e.return_cash_paid)}</td>
          <td class="font-mono text-right py-2.5 px-2 text-slate-400">${toINR(e.advance_cash_paid)}</td>
          <td class="font-mono text-right py-2.5 px-2 text-rose-600 dark:text-rose-400">${toINR(e.other_expenses)}</td>
          <td class="font-mono text-right py-2.5 px-2 text-rose-700 dark:text-rose-300 font-bold">-${toINR(e.total_expenses)}</td>
          <td class="font-mono text-right py-2.5 px-3 font-extrabold text-blue-700 dark:text-blue-300 bg-blue-50/40 dark:bg-blue-950/20 whitespace-nowrap">
            ${API.formatINR(e.running_cash_balance)}
          </td>
          <td class="py-2.5 px-2 text-center">${drillBtn}</td>
        </tr>
      `;
    }).join('');
  },

  async openDrilldown(type, sourceId) {
    const modal = document.getElementById('acc-drilldown-modal');
    const content = document.getElementById('acc-drilldown-content');
    if (!modal || !content) return;

    modal.classList.remove('hidden');
    modal.classList.add('flex');
    content.innerHTML = `<div class="text-center py-10"><i class="fa-solid fa-spinner fa-spin text-2xl text-blue-600"></i><p class="mt-2 text-xs text-slate-500">Loading source transaction...</p></div>`;

    try {
      const res = await API.getAccountingDrilldown(type, sourceId);
      if (!res || !res.success || !res.data) throw new Error('Could not load drill-down data');

      const d = res.data;
      if (type === 'SALES_BILL') {
        const inv = d.invoice;
        const items = d.items || [];
        content.innerHTML = `
          <div class="space-y-4 text-xs">
            <div class="flex items-center justify-between pb-3 border-b border-slate-200 dark:border-slate-700">
              <div>
                <span class="text-slate-400 font-bold uppercase text-[10px]">Invoice Number</span>
                <div class="text-lg font-black font-mono text-slate-800 dark:text-white">${inv.invoice_no}</div>
              </div>
              <div class="text-right">
                <span class="badge text-[11px] font-bold px-2 py-0.5 rounded-full ${inv.payment_status === 'PAID' ? 'bg-emerald-100 text-emerald-800' : 'bg-amber-100 text-amber-800'}">${inv.payment_status}</span>
                <div class="text-[11px] text-slate-500 mt-1">${new Date(inv.created_at).toLocaleString('en-IN')}</div>
              </div>
            </div>

            <div class="grid grid-cols-2 gap-3 bg-slate-50 dark:bg-slate-800/60 p-3 rounded-xl border border-slate-200 dark:border-slate-700 font-mono text-xs">
              <div><span class="text-slate-400">Customer:</span> <strong>${inv.customer_name || 'Walk-in Customer'}</strong></div>
              <div><span class="text-slate-400">Mobile:</span> <strong>${inv.customer_mobile || '--'}</strong></div>
              <div><span class="text-slate-400">Billed Total:</span> <strong class="text-slate-900 dark:text-white">${API.formatINR(inv.final_total)}</strong></div>
              <div><span class="text-slate-400">Amount Paid:</span> <strong class="text-emerald-600">${API.formatINR(inv.amount_paid)}</strong></div>
              <div><span class="text-slate-400">Credit Balance Due:</span> <strong class="text-rose-600">${API.formatINR(inv.balance_due)}</strong></div>
              <div><span class="text-slate-400">GST Collected:</span> <strong>${API.formatINR(inv.gst_total)}</strong></div>
            </div>

            <div>
              <h4 class="font-bold uppercase tracking-wider text-[11px] text-slate-500 mb-2">Itemized Products (${items.length})</h4>
              <div class="border border-slate-200 dark:border-slate-700 rounded-xl overflow-hidden">
                <table class="w-full text-left text-[11px]">
                  <thead class="bg-slate-100 dark:bg-slate-800 font-bold text-slate-600 dark:text-slate-300 border-b border-slate-200 dark:border-slate-700">
                    <tr>
                      <th class="p-2">Item</th>
                      <th class="p-2 text-center">Qty</th>
                      <th class="p-2 text-right">Price</th>
                      <th class="p-2 text-right">Total</th>
                    </tr>
                  </thead>
                  <tbody>
                    ${items.map(it => `
                      <tr class="border-b border-slate-100 dark:border-slate-800">
                        <td class="p-2 font-medium">${it.product_name} <span class="text-slate-400">(${it.sku})</span></td>
                        <td class="p-2 text-center font-mono">${it.quantity}</td>
                        <td class="p-2 text-right font-mono">${API.formatINR(it.selling_price)}</td>
                        <td class="p-2 text-right font-mono font-bold">${API.formatINR(it.item_total)}</td>
                      </tr>
                    `).join('')}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        `;
      } else if (type === 'EXPENSE') {
        const exp = d.expense;
        content.innerHTML = `
          <div class="space-y-4 text-xs">
            <div class="flex items-center justify-between pb-3 border-b border-slate-200 dark:border-slate-700">
              <div>
                <span class="text-slate-400 font-bold uppercase text-[10px]">Expense Ref</span>
                <div class="text-lg font-black font-mono text-slate-800 dark:text-white">${exp.expense_uid}</div>
              </div>
              <div class="text-right">
                <span class="badge text-[11px] font-bold px-2 py-0.5 rounded-full bg-rose-100 text-rose-800">${exp.category}</span>
                <div class="text-[11px] text-slate-500 mt-1">${new Date(exp.date_time).toLocaleString('en-IN')}</div>
              </div>
            </div>

            <div class="grid grid-cols-2 gap-3 bg-slate-50 dark:bg-slate-800/60 p-3 rounded-xl border border-slate-200 dark:border-slate-700 font-mono text-xs">
              <div><span class="text-slate-400">Amount Paid:</span> <strong class="text-rose-600 text-sm">${API.formatINR(exp.amount_paise)}</strong></div>
              <div><span class="text-slate-400">Payment Mode:</span> <strong>${exp.payment_mode}</strong></div>
              <div><span class="text-slate-400">Classification:</span> <strong>${exp.classification}</strong></div>
              <div><span class="text-slate-400">Created By:</span> <strong>${exp.created_by_name}</strong></div>
              <div class="col-span-2"><span class="text-slate-400">Description:</span> <p class="text-slate-800 dark:text-slate-200 font-sans mt-0.5">${exp.description || 'No description provided'}</p></div>
            </div>
          </div>
        `;
      } else if (type === 'KHATA_COLLECTION') {
        const pay = d.payment;
        content.innerHTML = `
          <div class="space-y-4 text-xs">
            <div class="flex items-center justify-between pb-3 border-b border-slate-200 dark:border-slate-700">
              <div>
                <span class="text-slate-400 font-bold uppercase text-[10px]">Khata Payment Receipt</span>
                <div class="text-lg font-black font-mono text-slate-800 dark:text-white">PAY-${pay.id}</div>
              </div>
              <div class="text-right">
                <span class="badge text-[11px] font-bold px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-800">COLLECTED</span>
                <div class="text-[11px] text-slate-500 mt-1">${new Date(pay.payment_date).toLocaleString('en-IN')}</div>
              </div>
            </div>

            <div class="grid grid-cols-2 gap-3 bg-slate-50 dark:bg-slate-800/60 p-3 rounded-xl border border-slate-200 dark:border-slate-700 font-mono text-xs">
              <div><span class="text-slate-400">Customer:</span> <strong>${pay.customer_name || 'Customer'}</strong></div>
              <div><span class="text-slate-400">Mobile:</span> <strong>${pay.customer_mobile || '--'}</strong></div>
              <div><span class="text-slate-400">Amount Received:</span> <strong class="text-emerald-600 text-sm">${API.formatINR(pay.amount_received)}</strong></div>
              <div><span class="text-slate-400">Target Invoice:</span> <strong>${pay.invoice_no || pay.invoice_id}</strong></div>
              <div class="col-span-2"><span class="text-slate-400">Payment Note:</span> <p class="text-slate-800 dark:text-slate-200 font-sans mt-0.5">${pay.payment_note || 'Khata dues payment'}</p></div>
            </div>
          </div>
        `;
      } else if (type === 'MANUAL_ADJUSTMENT') {
        const adj = d.adjustment;
        content.innerHTML = `
          <div class="space-y-4 text-xs">
            <div class="flex items-center justify-between pb-3 border-b border-slate-200 dark:border-slate-700">
              <div>
                <span class="text-slate-400 font-bold uppercase text-[10px]">Manual Accounting Adjustment</span>
                <div class="text-lg font-black font-mono text-slate-800 dark:text-white">${adj.adjustment_uid}</div>
              </div>
              <div class="text-right">
                <span class="badge text-[11px] font-bold px-2 py-0.5 rounded-full ${adj.entry_type === 'INCOMING' ? 'bg-emerald-100 text-emerald-800' : 'bg-rose-100 text-rose-800'}">${adj.entry_type}</span>
                <div class="text-[11px] text-slate-500 mt-1">${adj.entry_date}</div>
              </div>
            </div>

            <div class="grid grid-cols-2 gap-3 bg-slate-50 dark:bg-slate-800/60 p-3 rounded-xl border border-slate-200 dark:border-slate-700 font-mono text-xs">
              <div><span class="text-slate-400">Category:</span> <strong>${adj.category}</strong></div>
              <div><span class="text-slate-400">Amount:</span> <strong class="${adj.entry_type === 'INCOMING' ? 'text-emerald-600' : 'text-rose-600'} text-sm">${API.formatINR(adj.amount_paise)}</strong></div>
              <div><span class="text-slate-400">Authorized By:</span> <strong>${adj.created_by_name}</strong></div>
              <div><span class="text-slate-400">Recorded At:</span> <strong>${new Date(adj.created_at).toLocaleString('en-IN')}</strong></div>
              <div class="col-span-2"><span class="text-slate-400">Description:</span> <p class="text-slate-800 dark:text-slate-200 font-sans mt-0.5">${adj.description}</p></div>
              <div class="col-span-2"><span class="text-slate-400 font-bold text-amber-600">Audit Justification Reason:</span> <p class="text-amber-700 dark:text-amber-300 font-sans mt-0.5">${adj.reason}</p></div>
            </div>
          </div>
        `;
      }
    } catch (err) {
      content.innerHTML = `<div class="p-4 text-center text-rose-500"><i class="fa-solid fa-circle-exclamation mr-1.5"></i> ${err.message}</div>`;
    }
  },

  closeDrilldownModal() {
    const modal = document.getElementById('acc-drilldown-modal');
    if (modal) {
      modal.classList.add('hidden');
      modal.classList.remove('flex');
    }
  },

  openAdjustmentModal() {
    const modal = document.getElementById('acc-adjustment-modal');
    const dateInput = document.getElementById('adj-date');
    if (dateInput) dateInput.value = new Date().toISOString().slice(0, 10);
    if (modal) {
      modal.classList.remove('hidden');
      modal.classList.add('flex');
    }
  },

  closeAdjustmentModal() {
    const modal = document.getElementById('acc-adjustment-modal');
    if (modal) {
      modal.classList.add('hidden');
      modal.classList.remove('flex');
    }
  },

  async submitAdjustment() {
    const typeEl = document.getElementById('adj-type');
    const catEl = document.getElementById('adj-category');
    const amtEl = document.getElementById('adj-amount');
    const dateEl = document.getElementById('adj-date');
    const refEl = document.getElementById('adj-ref');
    const descEl = document.getElementById('adj-desc');
    const reasonEl = document.getElementById('adj-reason');

    const amountRupees = parseFloat(amtEl?.value || '0');
    if (isNaN(amountRupees) || amountRupees <= 0) {
      alert('Please enter a valid positive adjustment amount.');
      return;
    }

    if (!descEl?.value.trim()) {
      alert('Please enter a description for the adjustment.');
      return;
    }

    if (!reasonEl?.value.trim()) {
      alert('A mandatory administrative audit reason is required for manual adjustments.');
      return;
    }

    const payload = {
      entry_type: typeEl?.value || 'INCOMING',
      category: catEl?.value || 'OTHER',
      amount_rupees: amountRupees,
      entry_date: dateEl?.value || new Date().toISOString().slice(0, 10),
      reference_no: refEl?.value.trim() || null,
      description: descEl.value.trim(),
      reason: reasonEl.value.trim()
    };

    try {
      const res = await API.createAccountingAdjustment(payload);
      if (res && res.success) {
        if (window.POS && typeof window.POS.showToast === 'function') {
          POS.showToast('Manual accounting adjustment recorded.', 'success');
        }
        this.closeAdjustmentModal();
        // Clear form
        if (amtEl) amtEl.value = '';
        if (descEl) descEl.value = '';
        if (reasonEl) reasonEl.value = '';
        if (refEl) refEl.value = '';
        await this.loadLedger();
      }
    } catch (err) {
      alert(err.message || 'Failed to record adjustment.');
    }
  },

  async exportCsv() {
    try {
      const q = new URLSearchParams({
        period: this.currentPeriod,
        startDate: this.currentStartDate,
        endDate: this.currentEndDate
      }).toString();

      const token = API.getStaffToken();
      const res = await fetch(`/api/v1/accounting/export/csv?${q}`, {
        headers: token ? { 'Authorization': `Bearer ${token}` } : {}
      });

      if (!res.ok) {
        throw new Error(`Export failed with HTTP status ${res.status}`);
      }

      const blob = await res.blob();
      const blobUrl = window.URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = blobUrl;
      a.download = `ONAM_Accounting_Ledger_${this.currentStartDate}_to_${this.currentEndDate}.csv`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      window.URL.revokeObjectURL(blobUrl);

      if (window.POS && typeof window.POS.showToast === 'function') {
        POS.showToast('Accounting ledger CSV downloaded successfully', 'success');
      }
    } catch (err) {
      alert(err.message || 'Failed to export CSV');
    }
  },

  printLedger() {
    window.print();
  }
};

window.Accounting.exportCSV = function() {
  window.Accounting.exportCsv();
};
