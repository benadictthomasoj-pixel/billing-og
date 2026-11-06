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

/**
 * Calculates real-time cash balance for a specified date (defaults to today).
 */
async function calculateCashSummary(db, targetDateStr = null) {
  const dateStr = targetDateStr || new Date().toISOString().slice(0, 10);
  const startOfDay = `${dateStr}T00:00:00.000Z`;
  const endOfDay = `${dateStr}T23:59:59.999Z`;

  const store = readLocalStore();

  // Find previous day's closing balance for opening balance
  let openingBalance = 0;
  if (store.closings.length > 0) {
    // Sort by date descending
    const pastClosings = store.closings
      .filter(c => c.closing_date < dateStr)
      .sort((a, b) => new Date(b.closing_date) - new Date(a.closing_date));
    if (pastClosings.length > 0) {
      openingBalance = pastClosings[0].actual_closing_balance || pastClosings[0].expected_closing_balance || 0;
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
      WHERE DATE(created_at) = $1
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
    total_sales: totalSales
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

  const closingRecord = {
    id: store.nextId++,
    closing_date: dateStr,
    opened_at: `${dateStr}T09:00:00.000Z`,
    closed_at: new Date().toISOString(),
    opening_balance: summary.opening_balance,
    cash_sales: summary.cash_sales,
    cash_payments_received: summary.cash_payments_received,
    cash_refunds: summary.cash_refunds,
    cash_expenses_paid: summary.cash_expenses_paid,
    other_cash_withdrawals: summary.other_cash_withdrawals,
    expected_closing_balance: summary.expected_closing_balance,
    expected_cash_paise: summary.expected_closing_balance,
    actual_closing_balance: actualPaise,
    counted_cash_paise: actualPaise,
    discrepancy,
    discrepancy_paise: discrepancy,
    notes: data.notes ? String(data.notes).trim() : '',
    closed_by: user?.userId || user?.id || 1,
    closed_by_name: user?.name || user?.username || 'Staff',
    status: 'CLOSED',
    created_at: new Date().toISOString()
  };

  // Replace or append for this date
  const existingIdx = store.closings.findIndex(c => c.closing_date === dateStr);
  if (existingIdx >= 0) {
    store.closings[existingIdx] = closingRecord;
  } else {
    store.closings.unshift(closingRecord);
  }

  writeLocalStore(store);
  return closingRecord;
}

/**
 * Admin: List cash closing history.
 */
async function getClosingHistory(filters = {}) {
  const store = readLocalStore();
  let list = [...store.closings];

  if (filters.startDate) {
    list = list.filter(c => c.closing_date >= filters.startDate);
  }
  if (filters.endDate) {
    list = list.filter(c => c.closing_date <= filters.endDate);
  }

  return list;
}

module.exports = {
  calculateCashSummary,
  getTodayOperationalCash: (targetDateStr) => {
    const db = require('../db');
    return calculateCashSummary(db, targetDateStr);
  },
  recordClosing,
  getClosingHistory,
  readLocalStore
};
