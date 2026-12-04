/**
 * Cash Closing & Drawer Reconciliation Frontend Controller
 *
 * Implements:
 * - Real-time calculation of expected physical cash balance:
 *     Opening Cash + Cash Sales + Cash Dues Collected - Cash Expenses Paid - Cash Withdrawals = Expected Cash
 * - Automatic startup shift opening prompt ("Start Daily Shift / Register Opening")
 * - Unclosed previous day shift warning and resolution
 * - Staff cash counting & end-of-shift closing submission
 * - 6-card live cash register dashboard
 * - Admin historical reconciliation log with discrepancy tracking and count correction audit
 */

window.CashClosing = {
  currentSummary: null,
  currentShiftStatus: 'NOT_STARTED',
  currentShiftData: null,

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

  getNextDayDateStr(dateStr) {
    if (!dateStr) return '';
    const [year, month, day] = dateStr.split('-').map(Number);
    const d = new Date(Date.UTC(year, month - 1, day));
    d.setUTCDate(d.getUTCDate() + 1);
    return d.toISOString().slice(0, 10);
  },

  async init() {
    this.bindEvents();
    await this.loadTodaySummary();
  },

  bindEvents() {
    ['cash-closing-actual-input', 'cc-counted-cash-input', 'cc-cash-taken-out-input', 'cc-next-day-opening-input'].forEach(id => {
      const el = document.getElementById(id);
      if (el) {
        el.addEventListener('input', (e) => {
          const countedInput = document.getElementById('cc-counted-cash-input') || document.getElementById('cash-closing-actual-input');
          const takenOutInput = document.getElementById('cc-cash-taken-out-input');
          const nextDayInput = document.getElementById('cc-next-day-opening-input');

          if (id === 'cash-closing-actual-input' || id === 'cc-counted-cash-input') {
            const other = document.getElementById(id === 'cash-closing-actual-input' ? 'cc-counted-cash-input' : 'cash-closing-actual-input');
            if (other) other.value = e.target.value;

            const countedVal = parseFloat(e.target.value) || 0;
            if (takenOutInput && takenOutInput.dataset.userEdited === 'true') {
              const takenOutVal = parseFloat(takenOutInput.value) || 0;
              if (nextDayInput) {
                nextDayInput.value = Math.max(0, countedVal - takenOutVal).toFixed(2);
              }
            } else if (nextDayInput && nextDayInput.dataset.userEdited === 'true') {
              const nextDayVal = parseFloat(nextDayInput.value) || 0;
              if (takenOutInput) {
                takenOutInput.value = Math.max(0, countedVal - nextDayVal).toFixed(2);
              }
            } else {
              if (takenOutInput) takenOutInput.value = '0.00';
              if (nextDayInput) {
                nextDayInput.value = e.target.value;
                nextDayInput.dataset.autoFilled = 'true';
              }
            }
          } else if (id === 'cc-cash-taken-out-input') {
            el.dataset.userEdited = 'true';
            const countedVal = parseFloat(countedInput?.value) || 0;
            const takenVal = parseFloat(el.value) || 0;
            if (nextDayInput) {
              nextDayInput.value = Math.max(0, countedVal - takenVal).toFixed(2);
              nextDayInput.dataset.userEdited = 'false';
            }
          } else if (id === 'cc-next-day-opening-input') {
            el.dataset.userEdited = 'true';
            el.dataset.autoFilled = 'false';
            const countedVal = parseFloat(countedInput?.value) || 0;
            const nextVal = parseFloat(el.value) || 0;
            if (takenOutInput) {
              takenOutInput.value = Math.max(0, countedVal - nextVal).toFixed(2);
              takenOutInput.dataset.userEdited = 'false';
            }
          }
          this.updateDiscrepancyPreview();
        });
      }
    });

    const form = document.getElementById('cash-closing-form');
    if (form) {
      form.addEventListener('submit', (e) => {
        e.preventDefault();
        this.submitClosing();
      });
    }

    const openShiftForm = document.getElementById('cash-opening-form');
    if (openShiftForm) {
      openShiftForm.addEventListener('submit', (e) => {
        e.preventDefault();
        this.submitOpening();
      });
    }

    // Modal forms
    const modalOpenForm = document.getElementById('shift-modal-opening-form');
    if (modalOpenForm) {
      modalOpenForm.addEventListener('submit', (e) => {
        e.preventDefault();
        this.submitShiftOpeningModal();
      });
    }
  },

  /**
   * Automatic daily startup check:
   * Prompt for opening float if shift NOT_STARTED, or warn if previous day unclosed.
   * If shift is already OPEN, do not prompt.
   */
  async checkDailyShiftPrompt() {
    try {
      const shiftRes = await API.getShiftStatus();
      if (!shiftRes) return;

      this.currentShiftStatus = shiftRes.status || 'NOT_STARTED';
      this.currentShiftData = shiftRes.shift || null;
      this.renderShiftState(shiftRes);

      if (shiftRes.unclosed_previous_shift) {
        this.openUnclosedPreviousShiftModal(shiftRes.unclosed_previous_shift);
      } else if (shiftRes.status === 'NOT_STARTED') {
        const floatPaise = shiftRes.summary?.opening_balance || 0;
        this.openShiftOpeningModal(floatPaise);
      }
    } catch (err) {
      console.error('Error checking daily shift prompt:', err);
    }
  },

  openShiftOpeningModal(suggestedFloatPaise = 0) {
    const modal = document.getElementById('shift-opening-modal');
    if (!modal) return;

    const amtInput = document.getElementById('shift-modal-opening-amount');
    const notesInput = document.getElementById('shift-modal-notes');
    const dtEl = document.getElementById('shift-modal-datetime');
    const staffEl = document.getElementById('shift-modal-staff');

    if (amtInput) {
      const rupees = suggestedFloatPaise > 0 ? (suggestedFloatPaise / 100).toFixed(2) : '';
      amtInput.value = rupees;
    }
    if (notesInput) notesInput.value = '';

    const now = new Date();
    if (dtEl) {
      dtEl.textContent = now.toLocaleDateString('en-IN', {
        weekday: 'short',
        year: 'numeric',
        month: 'short',
        day: 'numeric',
        hour: '2-digit',
        minute: '2-digit'
      });
    }

    if (staffEl) {
      const staff = (typeof API !== 'undefined' && API.getCurrentStaff) ? API.getCurrentStaff() : null;
      staffEl.textContent = staff ? (staff.name || staff.username || 'Staff Operator') : 'Staff Operator';
    }

    modal.classList.remove('hidden');
    modal.style.display = 'flex';

    setTimeout(() => {
      if (amtInput) {
        amtInput.focus();
        amtInput.select();
      }
    }, 150);
  },

  closeShiftOpeningModal() {
    const modal = document.getElementById('shift-opening-modal');
    if (modal) {
      modal.classList.add('hidden');
      modal.style.display = 'none';
    }
  },

  async submitShiftOpeningModal() {
    const amtInput = document.getElementById('shift-modal-opening-amount');
    const notesInput = document.getElementById('shift-modal-notes');
    const val = amtInput ? amtInput.value.trim() : '';

    if (val === '' || isNaN(parseFloat(val)) || parseFloat(val) < 0) {
      alert('Please enter a valid non-negative opening cash balance.');
      if (amtInput) amtInput.focus();
      return;
    }

    const floatRupees = parseFloat(val);
    const notes = notesInput ? notesInput.value.trim() : '';

    try {
      const res = await API.openShift(floatRupees, notes);
      if (res && res.success) {
        this.closeShiftOpeningModal();
        this.currentShiftStatus = 'OPEN';
        if (window.POS && typeof POS.showToast === 'function') {
          POS.showToast(`Daily shift started with opening float: ₹${floatRupees.toFixed(2)}`, 'success');
        }
        await this.loadTodaySummary();
      }
    } catch (err) {
      alert(err.message || 'Failed to open daily shift.');
    }
  },

  openUnclosedPreviousShiftModal(prevShift) {
    const modal = document.getElementById('shift-previous-unclosed-modal');
    if (!modal) return;

    const dateEl = document.getElementById('prev-shift-unclosed-date');
    const expectedEl = document.getElementById('prev-shift-unclosed-expected');
    const staffEl = document.getElementById('prev-shift-unclosed-staff');

    if (dateEl) dateEl.textContent = prevShift.closing_date || prevShift.opened_at?.slice(0, 10) || 'Previous Day';
    if (expectedEl) expectedEl.textContent = API.formatINR(prevShift.expected_closing_balance || 0);
    if (staffEl) staffEl.textContent = prevShift.opened_by_name || 'Staff';

    modal.classList.remove('hidden');
    modal.style.display = 'flex';
  },

  closeUnclosedPreviousShiftModal() {
    const modal = document.getElementById('shift-previous-unclosed-modal');
    if (modal) {
      modal.classList.add('hidden');
      modal.style.display = 'none';
    }
  },

  async resolvePreviousShift(action) {
    const floatInput = document.getElementById('prev-shift-new-opening-amount');
    const floatRupees = floatInput && floatInput.value ? parseFloat(floatInput.value) : 0;

    try {
      if (action === 'close_and_open') {
        const res = await API.openShift(floatRupees, 'Auto-resolved previous unclosed shift with expected cash balance.', {
          close_previous_first: true
        });
        if (res && res.success) {
          this.closeUnclosedPreviousShiftModal();
          this.currentShiftStatus = 'OPEN';
          if (window.POS && typeof POS.showToast === 'function') {
            POS.showToast('Previous shift reconciled and today\'s shift opened.', 'success');
          }
          await this.loadTodaySummary();
        }
      } else if (action === 'force_open') {
        const res = await API.openShift(floatRupees, 'Force opened shift bypassing previous unclosed shift.', {
          force_override: true
        });
        if (res && res.success) {
          this.closeUnclosedPreviousShiftModal();
          this.currentShiftStatus = 'OPEN';
          if (window.POS && typeof POS.showToast === 'function') {
            POS.showToast('Today\'s shift opened.', 'success');
          }
          await this.loadTodaySummary();
        }
      }
    } catch (err) {
      alert(err.message || 'Failed to resolve shift.');
    }
  },

  async loadTodaySummary() {
    try {
      // 1. Load shift status
      const shiftRes = await API.getShiftStatus();
      if (shiftRes) {
        this.currentShiftStatus = shiftRes.status || 'NOT_STARTED';
        this.currentShiftData = shiftRes.shift || null;
        this.renderShiftState(shiftRes);
      }

      // 2. Load daily cash balance
      const res = await API.getTodayCashStatus();
      if (res && res.data) {
        this.currentSummary = res.data;
        this.renderSummary(res.data);
      }

      const staff = (typeof API !== 'undefined' && API.getCurrentStaff) ? API.getCurrentStaff() : null;
      if (staff && (staff.role === 'ADMIN' || staff.role === 'STORE_MANAGER')) {
        this.loadHistory();
      }
    } catch (err) {
      console.error('Error loading cash summary:', err);
    }
  },

  renderShiftState(s) {
    const openingCard = document.getElementById('cash-opening-card');
    const closingCard = document.getElementById('cash-closing-card');
    const shiftBanner = document.getElementById('cash-shift-active-banner');
    const shiftBannerText = document.getElementById('cash-shift-banner-text');
    const cardStatusEl = document.getElementById('cc-card-status');
    const cardStatusSub = document.getElementById('cc-card-status-sub');

    const status = s.status || 'NOT_STARTED';
    this.currentShiftStatus = status;
    const shift = s.shift || null;
    const todayDate = s.closing_date || s.date || new Date().toISOString().slice(0, 10);
    const nextDayDate = s.next_day_date || this.getNextDayDateStr(todayDate);

    if (cardStatusEl) {
      if (status === 'NOT_STARTED') {
        cardStatusEl.innerHTML = `<span class="badge text-xs font-bold px-2.5 py-1 rounded-full bg-amber-100 text-amber-800 dark:bg-amber-950/60 dark:text-amber-300 border border-amber-300">NOT STARTED</span>`;
        if (cardStatusSub) cardStatusSub.textContent = 'Awaiting shift opening';
      } else if (status === 'OPEN') {
        cardStatusEl.innerHTML = `<span class="badge text-xs font-bold px-2.5 py-1 rounded-full bg-emerald-100 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300 border border-emerald-300 flex items-center gap-1.5"><span class="w-2 h-2 rounded-full bg-emerald-500 animate-pulse"></span> OPEN</span>`;
        const openTime = shift?.opened_at ? this.formatDateTime(shift.opened_at) : (s.opened_at ? this.formatDateTime(s.opened_at) : '--:--');
        if (cardStatusSub) cardStatusSub.textContent = `Opened: ${openTime} by ${shift?.opened_by_name || 'Staff'}`;
      } else if (status === 'CLOSED') {
        cardStatusEl.innerHTML = `<span class="badge text-xs font-bold px-2.5 py-1 rounded-full bg-slate-200 text-slate-800 dark:bg-slate-800 dark:text-slate-300 border border-slate-300">CLOSED</span>`;
        const closeTime = shift?.closed_at ? this.formatDateTime(shift.closed_at) : (s.closed_at ? this.formatDateTime(s.closed_at) : '--:--');
        if (cardStatusSub) cardStatusSub.textContent = `Finalized: ${closeTime}`;
      }
    }

    if (status === 'NOT_STARTED') {
      if (openingCard) openingCard.classList.remove('hidden');
      if (closingCard) closingCard.classList.add('opacity-50', 'pointer-events-none');
      if (shiftBanner) shiftBanner.classList.add('hidden');

      const openInput = document.getElementById('cash-opening-input');
      if (openInput && (!openInput.value || openInput.value === '0')) {
        const openingRupees = (s.summary?.opening_balance || 0) / 100;
        openInput.value = openingRupees.toFixed(2);
      }
    } else if (status === 'OPEN') {
      if (openingCard) openingCard.classList.add('hidden');
      if (closingCard) closingCard.classList.remove('opacity-50', 'pointer-events-none');
      if (shiftBanner) {
        shiftBanner.classList.remove('hidden');
        shiftBanner.className = 'bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800 p-4 rounded-xl flex items-center justify-between shadow-sm';
        if (shiftBannerText) {
          const openTime = shift?.opened_at ? this.formatDateTime(shift.opened_at) : (s.opened_at ? this.formatDateTime(s.opened_at) : '--:--');
          shiftBannerText.textContent = `Shift is ACTIVE (Opened on ${openTime} by ${shift?.opened_by_name || 'Staff'}). Opening Balance: ${API.formatINR(shift?.opening_balance || 0)}`;
        }
      }
    } else if (status === 'CLOSED') {
      if (openingCard) openingCard.classList.add('hidden');
      if (closingCard) closingCard.classList.remove('opacity-50', 'pointer-events-none');
      if (shiftBanner) {
        shiftBanner.classList.remove('hidden');
        shiftBanner.className = 'p-4 rounded-xl bg-slate-100 dark:bg-slate-800 border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-300 text-xs flex items-center justify-between mb-4 shadow-sm';
        if (shiftBannerText) {
          const closeTime = shift?.closed_at ? this.formatDateTime(shift.closed_at) : (s.closed_at ? this.formatDateTime(s.closed_at) : '--:--');
          const discText = shift?.discrepancy === 0 ? 'Balanced' : (shift?.discrepancy > 0 ? 'Surplus' : 'Deficit');
          const countedCash = shift?.actual_closing_balance !== undefined ? shift.actual_closing_balance : (s.summary?.actual_closing_balance || 0);
          const nextDayOpening = shift?.next_day_opening_balance !== undefined
            ? shift.next_day_opening_balance
            : (s.summary?.next_day_opening_balance !== undefined ? s.summary.next_day_opening_balance : countedCash);
          const takenOutPaise = shift?.overnight_cash_taken_out_paise !== undefined
            ? shift.overnight_cash_taken_out_paise
            : (s.summary?.overnight_cash_taken_out_paise !== undefined ? s.summary.overnight_cash_taken_out_paise : Math.max(0, countedCash - nextDayOpening));
          const nextDayDateFormatted = this.formatDateOnly(nextDayDate);
          shiftBannerText.textContent = `Shift is CLOSED for today (Finalized on ${closeTime} by ${shift?.closed_by_name || 'Staff'}). Actual Counted Cash: ${API.formatINR(countedCash)} (${discText}) • Cash Taken Out: ${API.formatINR(takenOutPaise)} • Next Day (${nextDayDateFormatted}) Opening: ${API.formatINR(nextDayOpening)}`;
        }
      }

      // Pre-fill closing inputs if shift is already closed
      const countedInput = document.getElementById('cc-counted-cash-input');
      const takenOutInput = document.getElementById('cc-cash-taken-out-input');
      const nextDayInput = document.getElementById('cc-next-day-opening-input');
      const countedCash = shift?.actual_closing_balance !== undefined ? shift.actual_closing_balance : (s.summary?.actual_closing_balance || 0);
      const nextDayOpening = shift?.next_day_opening_balance !== undefined
        ? shift.next_day_opening_balance
        : (s.summary?.next_day_opening_balance !== undefined ? s.summary.next_day_opening_balance : countedCash);
      const takenOutPaise = shift?.overnight_cash_taken_out_paise !== undefined
        ? shift.overnight_cash_taken_out_paise
        : (s.summary?.overnight_cash_taken_out_paise !== undefined ? s.summary.overnight_cash_taken_out_paise : Math.max(0, countedCash - nextDayOpening));

      if (countedInput && countedCash > 0 && !countedInput.value) {
        countedInput.value = (countedCash / 100).toFixed(2);
      }
      if (takenOutInput && !takenOutInput.value) {
        takenOutInput.value = (takenOutPaise / 100).toFixed(2);
        takenOutInput.dataset.userEdited = 'true';
      }
      if (nextDayInput && nextDayOpening > 0 && !nextDayInput.value) {
        nextDayInput.value = (nextDayOpening / 100).toFixed(2);
        nextDayInput.dataset.autoFilled = 'false';
      }
      this.updateDiscrepancyPreview();
    }
  },

  async submitOpening() {
    const openInput = document.getElementById('cash-opening-input');
    const notesInput = document.getElementById('cash-opening-notes');
    const openVal = openInput ? openInput.value : '';

    if (openVal === '' || isNaN(parseFloat(openVal)) || parseFloat(openVal) < 0) {
      alert('Please enter a valid opening cash balance.');
      return;
    }

    try {
      const res = await API.openShift(parseFloat(openVal), notesInput ? notesInput.value : '');
      if (res && res.success) {
        this.currentShiftStatus = 'OPEN';
        if (window.POS && typeof POS.showToast === 'function') {
          POS.showToast(`Shift started with opening cash: ₹${parseFloat(openVal).toFixed(2)}`, 'success');
        }
        await this.loadTodaySummary();
      }
    } catch (err) {
      alert(err.message || 'Failed to open shift.');
    }
  },

  renderSummary(d) {
    const openingPaise = d.opening_balance || 0;
    const cashInPaise = (d.cash_sales || 0) + (d.cash_payments_received || 0);
    const cashOutPaise = (d.cash_expenses_paid || 0) + (d.other_cash_withdrawals || 0);
    const netMovement = cashInPaise - cashOutPaise;
    const expectedPaise = d.expected_closing_balance || (openingPaise + netMovement);

    // 6 Dashboard Cards
    const cardOpenEl = document.getElementById('cc-card-opening');
    const cardCashInEl = document.getElementById('cc-card-cash-in');
    const cardCashOutEl = document.getElementById('cc-card-cash-out');
    const cardMovementEl = document.getElementById('cc-card-movement');
    const cardExpectedEl = document.getElementById('cc-card-expected');

    if (cardOpenEl) cardOpenEl.textContent = API.formatINR(openingPaise);
    if (cardCashInEl) cardCashInEl.textContent = `+ ${API.formatINR(cashInPaise)}`;
    if (cardCashOutEl) cardCashOutEl.textContent = `- ${API.formatINR(cashOutPaise)}`;
    if (cardMovementEl) cardMovementEl.textContent = `${netMovement >= 0 ? '+' : ''}${API.formatINR(netMovement)}`;
    if (cardExpectedEl) cardExpectedEl.textContent = API.formatINR(expectedPaise);

    // Opening Cash subtitle with Date and Time
    const openedAt = d.opened_at || this.currentShiftData?.opened_at;
    const openSubEl = document.getElementById('cc-opening-datetime-text');
    const openCashEl = document.getElementById('cc-opening-cash');
    if (openSubEl) {
      if (openedAt) {
        openSubEl.textContent = `Opened: ${this.formatDateTime(openedAt)}`;
      } else {
        openSubEl.textContent = 'Base shift float';
      }
    } else if (openCashEl) {
      if (openedAt) {
        openCashEl.textContent = `Opened: ${this.formatDateTime(openedAt)}`;
      } else {
        openCashEl.textContent = 'Base shift float';
      }
    }

    // Next Day Opening Balance Box
    const nextDayBox = document.getElementById('cc-next-day-box');
    const nextDayDateEl = document.getElementById('cc-next-day-date');
    const nextDayAmountEl = document.getElementById('cc-next-day-amount');

    const isClosed = this.currentShiftStatus === 'CLOSED' || d.status === 'CLOSED';
    if (nextDayBox) {
      if (isClosed) {
        const nextDayDate = d.next_day_date || this.getNextDayDateStr(d.closing_date || new Date().toISOString().slice(0, 10));
        const nextDayAmount = (d.next_day_opening_balance !== undefined) 
          ? d.next_day_opening_balance 
          : (this.currentShiftData?.actual_closing_balance || expectedPaise);
        const takenOutAmount = (d.overnight_cash_taken_out_paise !== undefined)
          ? d.overnight_cash_taken_out_paise
          : (this.currentShiftData?.overnight_cash_taken_out_paise !== undefined
            ? this.currentShiftData.overnight_cash_taken_out_paise
            : Math.max(0, (this.currentShiftData?.actual_closing_balance || 0) - nextDayAmount));

        if (nextDayDateEl) nextDayDateEl.textContent = this.formatDateOnly(nextDayDate);
        if (nextDayAmountEl) nextDayAmountEl.textContent = API.formatINR(nextDayAmount);

        const cardTakenRow = document.getElementById('cc-card-taken-out-row');
        const cardTakenEl = document.getElementById('cc-card-taken-out-amount');
        if (cardTakenRow && cardTakenEl) {
          cardTakenEl.textContent = API.formatINR(takenOutAmount);
          cardTakenRow.classList.remove('hidden');
        }

        nextDayBox.classList.remove('hidden');
      } else {
        nextDayBox.classList.add('hidden');
      }
    }

    // Other element IDs
    const salesEl = document.getElementById('cc-cash-sales');
    const duesEl = document.getElementById('cc-cash-dues');
    const expensesEl = document.getElementById('cc-cash-expenses');
    const withdrawalsEl = document.getElementById('cc-cash-withdrawals');
    const expectedEl = document.getElementById('cc-expected-balance') || document.getElementById('cc-expected-cash');
    const movementEl = document.getElementById('cc-cash-movement');

    if (salesEl) salesEl.textContent = `+ ${API.formatINR(d.cash_sales || 0)}`;
    if (duesEl) duesEl.textContent = `+ ${API.formatINR(d.cash_payments_received || 0)}`;
    if (expensesEl) expensesEl.textContent = `- ${API.formatINR(d.cash_expenses_paid || 0)}`;
    if (withdrawalsEl) withdrawalsEl.textContent = `- ${API.formatINR(d.other_cash_withdrawals || 0)}`;
    if (expectedEl) expectedEl.textContent = API.formatINR(expectedPaise);
    if (movementEl) movementEl.textContent = API.formatINR(netMovement);

    this.updateDiscrepancyPreview();
  },

  updateDiscrepancyPreview() {
    if (!this.currentSummary) return;
    const actualInput = document.getElementById('cash-closing-actual-input') || document.getElementById('cc-counted-cash-input');
    const discEl = document.getElementById('cc-discrepancy-preview');
    if (!actualInput || !discEl) return;

    const actualRupees = parseFloat(actualInput.value || 0);
    const actualPaise = Math.round(actualRupees * 100);
    const expectedPaise = this.currentSummary.expected_closing_balance || 0;
    const diffPaise = actualPaise - expectedPaise;

    if (isNaN(actualRupees) || actualInput.value === '') {
      discEl.textContent = 'Discrepancy: ₹0.00 (Balanced)';
      discEl.className = 'mt-2 text-xs font-semibold text-slate-500';
    } else if (diffPaise === 0) {
      discEl.textContent = 'Discrepancy: ₹0.00 (Perfect Match / Balanced)';
      discEl.className = 'mt-2 text-xs font-bold text-emerald-600 dark:text-emerald-400';
    } else if (diffPaise > 0) {
      discEl.textContent = `Discrepancy: + ${API.formatINR(diffPaise)} (Surplus / Overage)`;
      discEl.className = 'mt-2 text-xs font-bold text-blue-600 dark:text-blue-400';
    } else {
      discEl.textContent = `Discrepancy: - ${API.formatINR(Math.abs(diffPaise))} (Shortage / Deficit)`;
      discEl.className = 'mt-2 text-xs font-bold text-rose-600 dark:text-rose-400';
    }

    const takenOutInput = document.getElementById('cc-cash-taken-out-input');
    const nextDayInput = document.getElementById('cc-next-day-opening-input');
    const takenPreview = document.getElementById('cc-taken-out-preview');
    const overnightPreview = document.getElementById('cc-overnight-withdrawal-preview');
    const submitBtn = document.getElementById('cc-submit-btn');

    let takenOutRupees = takenOutInput && takenOutInput.value !== '' ? parseFloat(takenOutInput.value) : 0;
    let nextDayRupees = nextDayInput && nextDayInput.value !== '' ? parseFloat(nextDayInput.value) : actualRupees;

    if (isNaN(takenOutRupees) || takenOutRupees < 0) takenOutRupees = 0;
    if (isNaN(nextDayRupees) || nextDayRupees < 0) nextDayRupees = 0;

    // Validate if taken out exceeds counted
    const hasCount = actualInput.value !== '' && !isNaN(actualRupees);
    const isOverExceeded = hasCount && takenOutRupees > actualRupees;
    if (isOverExceeded) {
      if (takenPreview) {
        takenPreview.textContent = `⚠️ Cannot exceed closing cash (₹${actualRupees.toFixed(2)})`;
        takenPreview.className = 'mt-2 text-xs font-bold text-rose-600 dark:text-rose-400';
      }
      if (submitBtn) submitBtn.disabled = true;
    } else {
      if (takenPreview) {
        if (takenOutRupees > 0) {
          takenPreview.textContent = `Cash removed from drawer: ₹${takenOutRupees.toFixed(2)} (Safe/Bank)`;
          takenPreview.className = 'mt-2 text-xs font-bold text-amber-600 dark:text-amber-400';
        } else {
          takenPreview.textContent = 'Cash removed from drawer: ₹0.00 (All retained in till)';
          takenPreview.className = 'mt-2 text-xs font-semibold text-slate-500';
        }
      }
      if (submitBtn) submitBtn.disabled = false;
    }

    if (overnightPreview) {
      if (hasCount && !isOverExceeded) {
        overnightPreview.textContent = `Tomorrow's starting drawer float: ₹${nextDayRupees.toFixed(2)}`;
        overnightPreview.className = 'mt-2 text-xs font-bold text-indigo-600 dark:text-indigo-400';
      } else {
        overnightPreview.textContent = "Tomorrow's opening cash balance";
        overnightPreview.className = 'mt-2 text-xs font-semibold text-slate-500';
      }
    }

    // Update real-time calculation ribbon
    const formulaTotal = document.getElementById('cc-formula-total');
    const formulaTaken = document.getElementById('cc-formula-taken');
    const formulaFloat = document.getElementById('cc-formula-float');

    if (formulaTotal) formulaTotal.textContent = `Total Counted: ₹${isNaN(actualRupees) ? '0.00' : actualRupees.toFixed(2)}`;
    if (formulaTaken) formulaTaken.textContent = `Cash Taken Out: ₹${takenOutRupees.toFixed(2)}`;
    if (formulaFloat) formulaFloat.textContent = `Next Day Opening: ₹${nextDayRupees.toFixed(2)}`;
  },

  async submitClosing() {
    const actualInput = document.getElementById('cash-closing-actual-input') || document.getElementById('cc-counted-cash-input');
    const takenOutInput = document.getElementById('cc-cash-taken-out-input');
    const nextDayInput = document.getElementById('cc-next-day-opening-input');
    const notesInput = document.getElementById('cash-closing-notes-input') || document.getElementById('cc-notes-input');
    const actualVal = actualInput ? actualInput.value.trim() : '';

    if (actualVal === '' || isNaN(parseFloat(actualVal)) || parseFloat(actualVal) < 0) {
      alert('Please enter the actual physical counted closing cash amount.');
      if (actualInput) actualInput.focus();
      return;
    }

    const countedRupees = parseFloat(actualVal);
    const countedPaise = Math.round(countedRupees * 100);
    const expectedPaise = this.currentSummary?.expected_closing_balance || 0;
    const diffPaise = countedPaise - expectedPaise;

    let takenOutRupees = 0;
    if (takenOutInput && takenOutInput.value.trim() !== '') {
      const val = parseFloat(takenOutInput.value.trim());
      if (isNaN(val) || val < 0) {
        alert('Please enter a valid non-negative cash taken out amount.');
        takenOutInput.focus();
        return;
      }
      if (val > countedRupees) {
        alert(`Cash taken out (₹${val.toFixed(2)}) cannot exceed total closing cash in drawer (₹${countedRupees.toFixed(2)}).`);
        takenOutInput.focus();
        return;
      }
      takenOutRupees = val;
    }

    let nextDayRupees = Math.max(0, countedRupees - takenOutRupees);
    if (nextDayInput && nextDayInput.value.trim() !== '') {
      const val = parseFloat(nextDayInput.value.trim());
      if (isNaN(val) || val < 0) {
        alert('Please enter a valid non-negative next day opening balance.');
        nextDayInput.focus();
        return;
      }
      if (val > countedRupees) {
        alert(`Next day opening float (₹${val.toFixed(2)}) cannot exceed total closing cash in drawer (₹${countedRupees.toFixed(2)}).`);
        nextDayInput.focus();
        return;
      }
      nextDayRupees = val;
      if (takenOutInput && (!takenOutInput.value.trim() || takenOutInput.dataset.userEdited !== 'true')) {
        takenOutRupees = Math.max(0, countedRupees - nextDayRupees);
      }
    }

    let confirmMsg = `Submit official cash closing for today?\n\n• Counted Cash in Drawer: ₹${countedRupees.toFixed(2)}\n• Expected Cash: ${API.formatINR(expectedPaise)}`;
    if (diffPaise !== 0) {
      confirmMsg += `\n• Discrepancy: ${diffPaise > 0 ? '+' : '-'}${API.formatINR(Math.abs(diffPaise))} (${diffPaise > 0 ? 'Surplus' : 'Deficit'})`;
    } else {
      confirmMsg += '\n• Discrepancy: Perfectly Balanced';
    }

    confirmMsg += `\n\n• Cash Taken Out Tonight: ₹${takenOutRupees.toFixed(2)} (Safe/Bank Deposit)`;
    confirmMsg += `\n• Next Day Starting Float: ₹${nextDayRupees.toFixed(2)} (Kept in Till)`;

    if (!confirm(confirmMsg)) {
      return;
    }

    try {
      const res = await API.recordCashClosing({
        actual_closing_balance_rupees: countedRupees,
        cash_taken_out_rupees: takenOutRupees,
        next_day_opening_balance_rupees: nextDayRupees,
        notes: notesInput ? notesInput.value.trim() : ''
      });

      if (res && res.success) {
        this.currentShiftStatus = 'CLOSED';
        if (window.POS && typeof POS.showToast === 'function') {
          POS.showToast(`Cash closing recorded! Cash Taken Out: ₹${takenOutRupees.toFixed(2)}, Next Day Opening: ₹${nextDayRupees.toFixed(2)}`, 'success');
        }
        await this.loadTodaySummary();
      }
    } catch (err) {
      alert(err.message || 'Failed to submit cash closing.');
    }
  },

  async promptAdminCorrection(closingDate, currentCountPaise, currentNextDayPaise, currentTakenOutPaise) {
    const currentRupees = ((currentCountPaise || 0) / 100).toFixed(2);
    const newRupeesStr = prompt(`Admin Cash Closing Correction for [${closingDate}]\n\nCurrent Counted Cash: ₹${currentRupees}\n\nEnter the corrected physical cash count (₹):`, currentRupees);
    if (newRupeesStr === null) return;

    const newRupees = parseFloat(newRupeesStr.trim());
    if (isNaN(newRupees) || newRupees < 0) {
      alert('Invalid cash amount entered.');
      return;
    }

    const defaultTakenOut = currentTakenOutPaise !== undefined 
      ? ((currentTakenOutPaise || 0) / 100).toFixed(2) 
      : (currentNextDayPaise !== undefined ? Math.max(0, newRupees - ((currentNextDayPaise || 0) / 100)).toFixed(2) : '0.00');
    const takenOutStr = prompt(`Cash Taken Out Tonight for [${closingDate}]\n\nEnter the cash amount taken out for safe/bank deposit (₹):`, defaultTakenOut);
    if (takenOutStr === null) return;

    const takenOutRupees = parseFloat(takenOutStr.trim());
    if (isNaN(takenOutRupees) || takenOutRupees < 0 || takenOutRupees > newRupees) {
      alert(`Invalid cash taken out amount. Must be between 0 and ₹${newRupees.toFixed(2)}.`);
      return;
    }

    const computedNextDay = Math.max(0, newRupees - takenOutRupees).toFixed(2);
    const nextDayStr = prompt(`Next Day Opening Float for [${closingDate}]\n\nEnter the opening balance kept in drawer for next day (₹):`, computedNextDay);
    if (nextDayStr === null) return;

    const nextDayRupees = parseFloat(nextDayStr.trim());
    if (isNaN(nextDayRupees) || nextDayRupees < 0) {
      alert('Invalid next day opening balance entered.');
      return;
    }

    const reason = prompt('Please enter the mandatory audit reason for this correction:');
    if (!reason || !reason.trim()) {
      alert('A valid reason is required for administrative cash closing corrections.');
      return;
    }

    try {
      const res = await API.correctCashClosing(closingDate, {
        actual_closing_balance_rupees: newRupees,
        cash_taken_out_rupees: takenOutRupees,
        next_day_opening_balance_rupees: nextDayRupees,
        reason: reason.trim()
      });

      if (res && res.success) {
        if (window.POS && typeof POS.showToast === 'function') {
          POS.showToast(`Closing for ${closingDate} updated: Counted ₹${newRupees.toFixed(2)}, Taken Out ₹${takenOutRupees.toFixed(2)}, Next Day Float ₹${nextDayRupees.toFixed(2)}`, 'success');
        }
        await this.loadTodaySummary();
        this.loadHistory();
      }
    } catch (err) {
      alert(err.message || 'Failed to correct cash closing.');
    }
  },

  async loadHistory() {
    const container = document.getElementById('cc-admin-history-section') || document.getElementById('cash-closing-history-container');
    const tbody = document.getElementById('cash-closing-history-tbody');
    if (!container || !tbody) return;

    try {
      const res = await API.getCashClosingHistory();
      const list = (res && res.data) ? res.data : [];
      container.classList.remove('hidden');

      if (list.length === 0) {
        tbody.innerHTML = `<tr><td colspan="8" class="text-center py-6 text-slate-400">No past closing records found</td></tr>`;
        return;
      }

      tbody.innerHTML = list.map(c => {
        let discColor = 'text-slate-600 dark:text-slate-400';
        if (c.discrepancy > 0) discColor = 'text-blue-600 dark:text-blue-400 font-bold';
        else if (c.discrepancy < 0) discColor = 'text-rose-600 dark:text-rose-400 font-bold';

        const hasAudit = c.audit_trail && Array.isArray(c.audit_trail) && c.audit_trail.length > 0;
        const auditBadge = hasAudit ? `<span class="badge bg-amber-100 text-amber-800 text-[10px] px-1.5 py-0.5 rounded ml-1" title="Corrected: ${c.audit_trail.length} time(s)">Edited</span>` : '';

        const nextDayDate = c.next_day_date || this.getNextDayDateStr(c.closing_date);
        const nextDayDateFormatted = this.formatDateOnly(nextDayDate);
        const openedTime = c.opened_at ? this.formatDateTime(c.opened_at) : '--:--';
        const closedTime = c.closed_at ? this.formatDateTime(c.closed_at) : '--:--';
        const nextDayFloat = c.next_day_opening_balance !== undefined ? c.next_day_opening_balance : c.actual_closing_balance;
        const takenOutPaise = c.overnight_cash_taken_out_paise !== undefined
          ? c.overnight_cash_taken_out_paise
          : Math.max(0, (c.actual_closing_balance || 0) - nextDayFloat);

        return `
          <tr class="hover:bg-slate-50 dark:hover:bg-slate-800/50 transition-colors border-b border-slate-100 dark:border-slate-800 text-xs">
            <td class="font-mono text-xs font-semibold py-2.5 px-3">
              <div>${c.closing_date}${auditBadge}</div>
              <div class="text-[10px] font-normal text-slate-400 mt-0.5">
                <div>Opened: ${openedTime}</div>
                <div>Closed: ${closedTime}</div>
              </div>
            </td>
            <td class="font-mono text-xs py-2.5 px-3">
              <div>${API.formatINR(c.opening_balance)}</div>
              <div class="text-[10px] text-slate-400 mt-0.5">Float (${this.formatDateOnly(c.closing_date)})</div>
            </td>
            <td class="font-mono text-xs text-emerald-600 font-semibold py-2.5 px-3">+${API.formatINR((c.cash_sales || 0) + (c.cash_payments_received || 0))}</td>
            <td class="font-mono text-xs text-rose-600 font-semibold py-2.5 px-3">-${API.formatINR((c.cash_expenses_paid || 0) + (c.other_cash_withdrawals || 0))}</td>
            <td class="font-mono text-xs font-bold py-2.5 px-3">${API.formatINR(c.expected_closing_balance)}</td>
            <td class="font-mono text-xs font-bold text-slate-900 dark:text-white py-2.5 px-3">
              <div>${API.formatINR(c.actual_closing_balance)}</div>
              <div class="text-[10px] text-amber-600 dark:text-amber-400 font-semibold mt-0.5">
                Taken Out: ${API.formatINR(takenOutPaise)}
              </div>
              <div class="text-[10px] text-indigo-600 dark:text-indigo-400 font-semibold mt-0.5">
                Next Day (${nextDayDateFormatted}) Float: ${API.formatINR(nextDayFloat)}
              </div>
            </td>
            <td class="font-mono text-xs ${discColor} py-2.5 px-3">${API.formatINR(c.discrepancy)}</td>
            <td class="py-2.5 px-3 text-right">
              <button class="btn btn-secondary text-[11px] py-1 px-2.5 rounded-lg hover:bg-blue-50 dark:hover:bg-blue-900/30 text-blue-600 dark:text-blue-400" onclick="CashClosing.promptAdminCorrection('${c.closing_date}', ${c.actual_closing_balance}, ${c.next_day_opening_balance}, ${takenOutPaise})">
                <i class="fa-solid fa-pen-to-square"></i> Correct
              </button>
            </td>
          </tr>
        `;
      }).join('');
    } catch (_) {}
  }
};
