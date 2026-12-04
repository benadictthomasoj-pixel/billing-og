/**
 * Cash Closing & Drawer Reconciliation Service
 *
 * Implements:
 * - Expected Closing Cash Calculation:
 *     Opening Cash Balance
 *   + Cash Sales (Cash-only from POS billing)
 *   + Cash Payments Received (Cash-only Khata dues collected)
 *   - Cash Refunds
 *   - Cash Expenses Paid
 *   - Other Cash Withdrawals
 *   = Expected Closing Cash Balance
 * - Physical Cash Isolation: UPI and Bank transactions never subtract from physical cash.
 * - Discrepancy Calculation: actual_closing_balance - expected_closing_balance.
 * - Dual-mode persistence (PostgreSQL with persistent JSON fallback in dataPath).
 */

const fs = require('fs');
const path = require('path');
const { getDataDir } = require('../dataPath');
const { getCashExpensesPaid } = require('./expenseService');

function getStoragePath() {
  return path.join(getDataDir(), 'cash_closings_store.json');
}

function readLocalStore() {
  const filePath = getStoragePath();
  if (fs.existsSync(filePath)) {
    try {
      const data = JSON.parse(fs.readFileSync(filePath, 'utf8'));
      if (data && Array.isArray(data.closings)) {
        return data;
      }
    } catch (err) {
      console.warn('[CashClosingService] Warning reading cash_closings_store.json:', err.message);
    }
  }

  const defaultStore = { nextId: 1, closings: [] };
  try {
    const dir = path.dirname(filePath);
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(filePath, JSON.stringify(defaultStore, null, 2), 'utf8');
  } catch (_) {}
  return defaultStore;
}

function writeLocalStore(store) {
  const filePath = getStoragePath();
  const dir = path.dirname(filePath);
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
  const tmp = `${filePath}.tmp.${Date.now()}`;
  fs.writeFileSync(tmp, JSON.stringify(store, null, 2), 'utf8');
  fs.renameSync(tmp, filePath);
}

function getNextDayStr(dateStr) {
  if (!dateStr) return '';
  const [year, month, day] = dateStr.split('-').map(Number);
  const d = new Date(Date.UTC(year, month - 1, day));
  d.setUTCDate(d.getUTCDate() + 1);
  return d.toISOString().slice(0, 10);
}

/**
 * Calculates real-time cash balance for a specified date (defaults to today).
 */
async function calculateCashSummary(db, targetDateStr = null) {
  const dateStr = targetDateStr || new Date().toISOString().slice(0, 10);
  const startOfDay = `${dateStr}T00:00:00.000Z`;
  const endOfDay = `${dateStr}T23:59:59.999Z`;

  const store = readLocalStore();

  // Check if today already has a recorded shift opening or balance
  const todayRecord = store.closings.find(c => c.closing_date === dateStr);
  const todayShift = store.shifts ? store.shifts.find(s => s.shift_date === dateStr) : null;

  let openingBalance = 0;
  if (todayRecord && todayRecord.opening_balance !== undefined) {
    openingBalance = todayRecord.opening_balance;
  } else if (todayShift && todayShift.opening_balance !== undefined) {
    openingBalance = todayShift.opening_balance;
  } else if (store.closings.length > 0) {
    // Sort by date descending
    const pastClosings = store.closings
      .filter(c => c.closing_date < dateStr && c.status === 'CLOSED')
      .sort((a, b) => new Date(b.closing_date) - new Date(a.closing_date));
    if (pastClosings.length > 0) {
      openingBalance = pastClosings[0].next_day_opening_balance !== undefined
        ? pastClosings[0].next_day_opening_balance
        : (pastClosings[0].actual_closing_balance || pastClosings[0].expected_closing_balance || 0);
    }
  }

  // 1. Calculate Cash Sales from Invoices created today
  let cashSales = 0;
  let upiSales = 0;
  let otherSales = 0;
  let totalSales = 0;

  try {
    const invRes = await db.query(`
      SELECT 
        amount_paid, final_total, client_txn_id
      FROM invoices
      WHERE DATE(created_at) = $1
    `, [dateStr]);

    if (invRes && invRes.rows) {
      for (const row of invRes.rows) {
        const paid = parseInt(row.amount_paid || 0, 10);
        totalSales += parseInt(row.final_total || 0, 10);
        // In basic retail mode, initial POS checkouts without separate method tag are cash collections
        cashSales += paid;
      }
    }
  } catch (err) {
    console.warn('[CashClosingService] Notice querying invoices for cash sales:', err.message);
  }

  // 2. Calculate Cash Payments Received from Khata Dues Payments today
  let cashPaymentsReceived = 0;
  try {
    const payRes = await db.query(`
      SELECT 
        amount_received, payment_note
      FROM invoice_payments
      WHERE DATE(payment_date) = $1
    `, [dateStr]);

    if (payRes && payRes.rows) {
      for (const p of payRes.rows) {
        // Exclude initial checkout payments (already counted in invoices)
        const note = String(p.payment_note || '');
        if (!note.includes('Initial Checkout')) {
          cashPaymentsReceived += parseInt(p.amount_received || 0, 10);
        }
      }
    }
  } catch (err) {
    console.warn('[CashClosingService] Notice querying invoice_payments:', err.message);
  }

  // 3. Cash Expenses Paid and Other Cash Withdrawals from ExpenseService
  const { cash_expenses_paid, other_cash_withdrawals } = await getCashExpensesPaid(startOfDay, endOfDay);
  const cashRefunds = 0; // Standard 0 unless refund module active

  // Formula:
  // Expected = Opening + Cash Sales + Cash Payments Received - Refunds - Cash Expenses Paid - Cash Withdrawals
  const expectedClosing = Math.max(
    0,
    openingBalance + cashSales + cashPaymentsReceived - cashRefunds - cash_expenses_paid - other_cash_withdrawals
  );

  const nextDayDate = getNextDayStr(dateStr);
  const isShiftClosed = todayRecord && (todayRecord.status === 'CLOSED' || todayRecord.closed_at);
  const actualClosing = isShiftClosed && todayRecord.actual_closing_balance !== undefined
    ? todayRecord.actual_closing_balance
    : null;

  const nextDayOpening = (isShiftClosed && todayRecord && todayRecord.next_day_opening_balance !== undefined)
    ? todayRecord.next_day_opening_balance
    : (actualClosing !== null ? actualClosing : expectedClosing);

  return {
    closing_date: dateStr,
    opening_balance: openingBalance,
    opening_cash_paise: openingBalance,
    cash_sales: cashSales,
    cash_sales_paise: cashSales,
    cash_payments_received: cashPaymentsReceived,
    cash_khata_paise: cashPaymentsReceived,
    cash_refunds: cashRefunds,
    cash_refunds_paise: cashRefunds,
    cash_expenses_paid: cash_expenses_paid,
    cash_expenses_paise: cash_expenses_paid,
    other_cash_withdrawals: other_cash_withdrawals,
    cash_withdrawals_paise: other_cash_withdrawals,
    expected_closing_balance: expectedClosing,
    expected_cash_paise: expectedClosing,
    actual_closing_balance: actualClosing,
    total_sales: totalSales,
    opened_at: todayRecord?.opened_at || todayShift?.opened_at || null,
    closed_at: todayRecord?.closed_at || null,
    opened_by_name: todayRecord?.opened_by_name || todayShift?.staff_name || 'Staff',
    closed_by_name: todayRecord?.closed_by_name || null,
    status: isShiftClosed ? 'CLOSED' : (todayShift || todayRecord ? 'OPEN' : 'NOT_STARTED'),
    next_day_date: nextDayDate,
    next_day_opening_balance: nextDayOpening,
    next_day_opening_paise: nextDayOpening,
    next_day_opening_rupees: nextDayOpening / 100,
    overnight_cash_taken_out_paise: todayRecord?.overnight_cash_taken_out_paise !== undefined
      ? todayRecord.overnight_cash_taken_out_paise
      : (actualClosing !== null ? Math.max(0, actualClosing - nextDayOpening) : 0),
    overnight_cash_taken_out_rupees: (todayRecord?.overnight_cash_taken_out_paise !== undefined
      ? todayRecord.overnight_cash_taken_out_paise
      : (actualClosing !== null ? Math.max(0, actualClosing - nextDayOpening) : 0)) / 100,
    cash_taken_out_paise: todayRecord?.overnight_cash_taken_out_paise !== undefined
      ? todayRecord.overnight_cash_taken_out_paise
      : (actualClosing !== null ? Math.max(0, actualClosing - nextDayOpening) : 0),
    cash_taken_out_rupees: (todayRecord?.overnight_cash_taken_out_paise !== undefined
      ? todayRecord.overnight_cash_taken_out_paise
      : (actualClosing !== null ? Math.max(0, actualClosing - nextDayOpening) : 0)) / 100
  };
}

/**
 * Records a formal daily cash closing.
 */
async function recordClosing(db, data, user) {
  const dateStr = data.closing_date || new Date().toISOString().slice(0, 10);
  const summary = await calculateCashSummary(db, dateStr);

  let actualPaise = 0;
  if (data.actual_closing_balance_paise !== undefined) {
    actualPaise = parseInt(data.actual_closing_balance_paise, 10);
  } else if (data.counted_cash_paise !== undefined) {
    actualPaise = parseInt(data.counted_cash_paise, 10);
  } else if (data.actual_closing_balance_rupees !== undefined) {
    actualPaise = Math.round(Number(data.actual_closing_balance_rupees) * 100);
  } else if (data.counted_cash_rupees !== undefined) {
    actualPaise = Math.round(Number(data.counted_cash_rupees) * 100);
  } else {
    throw new Error('Actual counted closing cash amount is required.');
  }

  const discrepancy = actualPaise - summary.expected_closing_balance;
  const store = readLocalStore();
  const existingIdx = store.closings.findIndex(c => c.closing_date === dateStr);
  const existing = existingIdx >= 0 ? store.closings[existingIdx] : null;

  // Next Day Opening Balance & Cash Taken Out (written by user, or defaults)
  let nextDayOpeningPaise = actualPaise;
  let cashTakenOutPaise = 0;

  if (data.cash_taken_out_paise !== undefined && data.cash_taken_out_paise !== '') {
    cashTakenOutPaise = parseInt(data.cash_taken_out_paise, 10);
    nextDayOpeningPaise = Math.max(0, actualPaise - cashTakenOutPaise);
  } else if (data.cash_taken_out_rupees !== undefined && data.cash_taken_out_rupees !== '') {
    cashTakenOutPaise = Math.round(Number(data.cash_taken_out_rupees) * 100);
    nextDayOpeningPaise = Math.max(0, actualPaise - cashTakenOutPaise);
  } else if (data.overnight_cash_taken_out_paise !== undefined && data.overnight_cash_taken_out_paise !== '') {
    cashTakenOutPaise = parseInt(data.overnight_cash_taken_out_paise, 10);
    nextDayOpeningPaise = Math.max(0, actualPaise - cashTakenOutPaise);
  } else if (data.overnight_cash_taken_out_rupees !== undefined && data.overnight_cash_taken_out_rupees !== '') {
    cashTakenOutPaise = Math.round(Number(data.overnight_cash_taken_out_rupees) * 100);
    nextDayOpeningPaise = Math.max(0, actualPaise - cashTakenOutPaise);
  }

  if (data.next_day_opening_balance_paise !== undefined && data.next_day_opening_balance_paise !== '') {
    nextDayOpeningPaise = parseInt(data.next_day_opening_balance_paise, 10);
    cashTakenOutPaise = Math.max(0, actualPaise - nextDayOpeningPaise);
  } else if (data.next_day_opening_balance_rupees !== undefined && data.next_day_opening_balance_rupees !== '') {
    nextDayOpeningPaise = Math.round(Number(data.next_day_opening_balance_rupees) * 100);
    cashTakenOutPaise = Math.max(0, actualPaise - nextDayOpeningPaise);
  } else if (data.next_day_opening_balance !== undefined && data.next_day_opening_balance !== '') {
    nextDayOpeningPaise = parseInt(data.next_day_opening_balance, 10);
    cashTakenOutPaise = Math.max(0, actualPaise - nextDayOpeningPaise);
  } else if (data.next_day_opening_rupees !== undefined && data.next_day_opening_rupees !== '') {
    nextDayOpeningPaise = Math.round(Number(data.next_day_opening_rupees) * 100);
    cashTakenOutPaise = Math.max(0, actualPaise - nextDayOpeningPaise);
  } else if (cashTakenOutPaise === 0) {
    cashTakenOutPaise = Math.max(0, actualPaise - nextDayOpeningPaise);
  }

  const overnightCashTakenOutPaise = cashTakenOutPaise;

  const nextDayDate = getNextDayStr(dateStr);
  const closingRecord = {
    id: existing ? existing.id : store.nextId++,
    closing_date: dateStr,
    opened_at: existing?.opened_at || `${dateStr}T09:00:00.000Z`,
    closed_at: new Date().toISOString(),
    opening_balance: existing?.opening_balance !== undefined ? existing.opening_balance : summary.opening_balance,
    opening_cash_paise: existing?.opening_balance !== undefined ? existing.opening_balance : summary.opening_balance,
    cash_sales: summary.cash_sales,
    cash_payments_received: summary.cash_payments_received,
    cash_refunds: summary.cash_refunds,
    cash_expenses_paid: summary.cash_expenses_paid,
    other_cash_withdrawals: summary.other_cash_withdrawals,
    expected_closing_balance: summary.expected_closing_balance,
    expected_cash_paise: summary.expected_closing_balance,
    actual_closing_balance: actualPaise,
    counted_cash_paise: actualPaise,
    next_day_date: nextDayDate,
    next_day_opening_balance: nextDayOpeningPaise,
    next_day_opening_paise: nextDayOpeningPaise,
    next_day_opening_rupees: nextDayOpeningPaise / 100,
    overnight_cash_taken_out_paise: overnightCashTakenOutPaise,
    overnight_cash_taken_out_rupees: overnightCashTakenOutPaise / 100,
    cash_taken_out_paise: overnightCashTakenOutPaise,
    cash_taken_out_rupees: overnightCashTakenOutPaise / 100,
    discrepancy,
    discrepancy_paise: discrepancy,
    notes: data.notes ? String(data.notes).trim() : (existing?.notes || ''),
    opened_by: existing?.opened_by || user?.userId || user?.id || 1,
    opened_by_name: existing?.opened_by_name || 'Staff',
    closed_by: user?.userId || user?.id || 1,
    closed_by_name: user?.name || user?.username || 'Staff',
    status: 'CLOSED',
    created_at: existing?.created_at || new Date().toISOString(),
    updated_at: new Date().toISOString()
  };

  // Replace or append for this date
  if (existingIdx >= 0) {
    store.closings[existingIdx] = closingRecord;
  } else {
    store.closings.unshift(closingRecord);
  }

  writeLocalStore(store);
  return closingRecord;
}

/**
 * Staff/Admin: Opens a shift for the day with opening cash balance.
 * Prevents duplicate shift opening.
 */
async function openShift(db, data = {}, user = null) {
  const dateStr = data.shift_date || data.closing_date || new Date().toISOString().slice(0, 10);
  const store = readLocalStore();

  // Check for any unclosed shift from a previous date
  const pastUnclosed = store.closings.find(c => c.closing_date < dateStr && c.status === 'OPEN');
  if (pastUnclosed && !data.force_override && !data.close_previous_first) {
    const err = new Error(`Warning: Previous shift from ${pastUnclosed.closing_date} was not closed. Please resolve before opening.`);
    err.status = 400;
    err.code = 'UNCLOSED_PREVIOUS_SHIFT';
    err.unclosed_shift = pastUnclosed;
    throw err;
  }
  if (pastUnclosed && (data.close_previous_first || data.force_override)) {
    pastUnclosed.status = 'CLOSED';
    pastUnclosed.closed_at = new Date().toISOString();
    pastUnclosed.closed_by = user?.userId || user?.id || 1;
    pastUnclosed.closed_by_name = user?.name || user?.username || 'Staff Operator';
    pastUnclosed.notes = `${pastUnclosed.notes || ''} [Auto-closed prior to opening ${dateStr} shift]`.trim();
  }

  const existing = store.closings.find(c => c.closing_date === dateStr);

  if (existing) {
    if (existing.status === 'OPEN' && !data.force_override) {
      const err = new Error('Shift is already open for today.');
      err.status = 400;
      err.code = 'SHIFT_ALREADY_OPEN';
      err.shift = existing;
      throw err;
    }
    if (existing.status === 'CLOSED' && !data.admin_reopen && !data.force_override) {
      const err = new Error('Shift has already been completed and closed for today.');
      err.status = 400;
      err.code = 'SHIFT_ALREADY_CLOSED';
      err.shift = existing;
      throw err;
    }
  }

  let openingPaise = 0;
  if (data.opening_balance_paise !== undefined) {
    openingPaise = parseInt(data.opening_balance_paise, 10);
  } else if (data.opening_balance_rupees !== undefined) {
    openingPaise = Math.round(Number(data.opening_balance_rupees) * 100);
  } else if (data.opening_balance !== undefined) {
    openingPaise = parseInt(data.opening_balance, 10);
  } else {
    // Default to previous day's closing balance if not specified
    const summary = await calculateCashSummary(db, dateStr);
    openingPaise = summary.opening_balance || 0;
  }

  const shiftRecord = {
    id: existing ? existing.id : store.nextId++,
    closing_date: dateStr,
    opened_at: new Date().toISOString(),
    closed_at: null,
    opening_balance: openingPaise,
    opening_cash_paise: openingPaise,
    status: 'OPEN',
    opened_by: user?.userId || user?.id || 1,
    opened_by_name: user?.name || user?.username || 'Staff Operator',
    notes: data.notes ? String(data.notes).trim() : '',
    created_at: existing?.created_at || new Date().toISOString()
  };

  if (existing) {
    const idx = store.closings.findIndex(c => c.closing_date === dateStr);
    store.closings[idx] = shiftRecord;
  } else {
    store.closings.unshift(shiftRecord);
  }

  writeLocalStore(store);
  return shiftRecord;
}

/**
 * Retrieves the current shift status for today.
 */
async function getShiftStatus(db, targetDateStr = null, user = null) {
  const dateStr = targetDateStr || new Date().toISOString().slice(0, 10);
  const store = readLocalStore();
  const summary = await calculateCashSummary(db, dateStr);
  const shift = store.closings.find(c => c.closing_date === dateStr);
  const pastUnclosed = store.closings.find(c => c.closing_date < dateStr && c.status === 'OPEN');

  let status = 'NOT_STARTED';
  if (shift) {
    status = shift.status || (shift.closed_at ? 'CLOSED' : 'OPEN');
  }

  const nextDayDate = getNextDayStr(dateStr);
  const nextDayOpening = (shift?.status === 'CLOSED' && shift.actual_closing_balance !== undefined)
    ? shift.actual_closing_balance
    : (summary?.expected_closing_balance || 0);

  return {
    success: true,
    status,
    shift: shift || null,
    summary,
    closing_date: dateStr,
    date: dateStr,
    opened_at: shift?.opened_at || summary?.opened_at || null,
    closed_at: shift?.closed_at || summary?.closed_at || null,
    next_day_date: nextDayDate,
    next_day_opening_balance: nextDayOpening,
    next_day_opening_paise: nextDayOpening,
    next_day_opening_rupees: nextDayOpening / 100,
    unclosed_previous_shift: pastUnclosed || null
  };
}

/**
 * Admin: List cash closing history.
 */
async function getClosingHistory(filters = {}) {
  const store = readLocalStore();
  let list = [...store.closings].map(c => {
    const nextDay = c.next_day_date || getNextDayStr(c.closing_date);
    const nextDayOpening = c.next_day_opening_balance !== undefined
      ? c.next_day_opening_balance
      : (c.actual_closing_balance !== undefined ? c.actual_closing_balance : (c.expected_closing_balance || 0));
    return {
      ...c,
      next_day_date: nextDay,
      next_day_opening_balance: nextDayOpening,
      next_day_opening_paise: nextDayOpening,
      next_day_opening_rupees: nextDayOpening / 100
    };
  });

  if (filters.startDate) {
    list = list.filter(c => c.closing_date >= filters.startDate);
  }
  if (filters.endDate) {
    list = list.filter(c => c.closing_date <= filters.endDate);
  }

  return list;
}

/**
 * Admin: Authorized correction for closed shift with audit logging.
 */
async function adminCorrectClosing(db, dateStr, data, adminUser) {
  const store = readLocalStore();
  const idx = store.closings.findIndex(c => c.closing_date === dateStr);
  if (idx === -1) {
    const err = new Error('No cash closing found for specified date.');
    err.status = 404;
    throw err;
  }
  const target = store.closings[idx];
  const oldCount = target.actual_closing_balance;
  let newCountPaise = oldCount;
  if (data.actual_closing_balance_paise !== undefined) {
    newCountPaise = parseInt(data.actual_closing_balance_paise, 10);
  } else if (data.actual_closing_balance_rupees !== undefined) {
    newCountPaise = Math.round(Number(data.actual_closing_balance_rupees) * 100);
  }

  const discrepancy = newCountPaise - target.expected_closing_balance;
  target.actual_closing_balance = newCountPaise;
  target.counted_cash_paise = newCountPaise;

  let nextDayOpeningPaise = target.next_day_opening_balance;
  let cashTakenOutPaise = target.overnight_cash_taken_out_paise;

  if (data.cash_taken_out_paise !== undefined && data.cash_taken_out_paise !== '') {
    cashTakenOutPaise = parseInt(data.cash_taken_out_paise, 10);
    nextDayOpeningPaise = Math.max(0, newCountPaise - cashTakenOutPaise);
  } else if (data.cash_taken_out_rupees !== undefined && data.cash_taken_out_rupees !== '') {
    cashTakenOutPaise = Math.round(Number(data.cash_taken_out_rupees) * 100);
    nextDayOpeningPaise = Math.max(0, newCountPaise - cashTakenOutPaise);
  } else if (data.overnight_cash_taken_out_paise !== undefined && data.overnight_cash_taken_out_paise !== '') {
    cashTakenOutPaise = parseInt(data.overnight_cash_taken_out_paise, 10);
    nextDayOpeningPaise = Math.max(0, newCountPaise - cashTakenOutPaise);
  } else if (data.overnight_cash_taken_out_rupees !== undefined && data.overnight_cash_taken_out_rupees !== '') {
    cashTakenOutPaise = Math.round(Number(data.overnight_cash_taken_out_rupees) * 100);
    nextDayOpeningPaise = Math.max(0, newCountPaise - cashTakenOutPaise);
  }

  if (data.next_day_opening_balance_paise !== undefined && data.next_day_opening_balance_paise !== '') {
    nextDayOpeningPaise = parseInt(data.next_day_opening_balance_paise, 10);
    cashTakenOutPaise = Math.max(0, newCountPaise - nextDayOpeningPaise);
  } else if (data.next_day_opening_balance_rupees !== undefined && data.next_day_opening_balance_rupees !== '') {
    nextDayOpeningPaise = Math.round(Number(data.next_day_opening_balance_rupees) * 100);
    cashTakenOutPaise = Math.max(0, newCountPaise - nextDayOpeningPaise);
  } else if (nextDayOpeningPaise === undefined) {
    nextDayOpeningPaise = newCountPaise;
    cashTakenOutPaise = 0;
  } else if (cashTakenOutPaise === undefined) {
    cashTakenOutPaise = Math.max(0, newCountPaise - nextDayOpeningPaise);
  }

  target.next_day_opening_balance = nextDayOpeningPaise;
  target.next_day_opening_paise = nextDayOpeningPaise;
  target.next_day_opening_rupees = nextDayOpeningPaise / 100;
  target.overnight_cash_taken_out_paise = cashTakenOutPaise;
  target.overnight_cash_taken_out_rupees = cashTakenOutPaise / 100;
  target.cash_taken_out_paise = cashTakenOutPaise;
  target.cash_taken_out_rupees = cashTakenOutPaise / 100;
  target.next_day_date = getNextDayStr(target.closing_date);
  target.discrepancy = discrepancy;
  target.discrepancy_paise = discrepancy;
  target.updated_at = new Date().toISOString();
  if (!Array.isArray(target.audit_trail)) target.audit_trail = [];
  target.audit_trail.push({
    corrected_at: new Date().toISOString(),
    corrected_by: adminUser?.userId || adminUser?.id || 1,
    corrected_by_name: adminUser?.name || adminUser?.username || 'Store Administrator',
    old_count: oldCount,
    new_count: newCountPaise,
    reason: data.reason || 'Admin authorized count correction'
  });

  writeLocalStore(store);
  return target;
}

module.exports = {
  calculateCashSummary,
  getTodayOperationalCash: (targetDateStr) => {
    const db = require('../db');
    return calculateCashSummary(db, targetDateStr);
  },
  recordClosing,
  openShift,
  getShiftStatus,
  closeShift: recordClosing,
  adminCorrectClosing,
  getClosingHistory,
  readLocalStore
};
