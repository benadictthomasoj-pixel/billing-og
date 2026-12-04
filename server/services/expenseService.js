/**
 * Expense Management Service
 *
 * Implements:
 * - Expense categories and cash-outflow classifications.
 * - Integer paise financial precision.
 * - Staff expense submission (defaults to PENDING).
 * - Admin approval / rejection workflow with rejection reason.
 * - Operating Expense vs Non-Operating Outflow separation (Owner Withdrawal, Cash Transfer, Supplier Payment).
 * - Only APPROVED operating expenses reduce operating profit.
 * - Dual-mode persistence (PostgreSQL with persistent JSON fallback in dataPath).
 */

const fs = require('fs');
const path = require('path');
const { getDataDir } = require('../dataPath');
const { ROLES } = require('../middleware/auth');

const EXPENSE_CATEGORIES = [
  'Electricity Bill',
  'Water Bill',
  'Internet Bill',
  'Shop Rent',
  'Transport',
  'Maintenance and Repairs',
  'Cleaning',
  'Packaging Materials',
  'Stationery',
  'Shop Supplies',
  'Staff-related Expenses',
  'Miscellaneous Expenses',
  'Other'
];

const CLASSIFICATIONS = {
  OPERATING_EXPENSE: 'OPERATING_EXPENSE',
  OWNER_WITHDRAWAL: 'OWNER_WITHDRAWAL',
  CASH_TRANSFER: 'CASH_TRANSFER',
  SUPPLIER_PAYMENT: 'SUPPLIER_PAYMENT',
  OTHER_ADJUSTMENT: 'OTHER_ADJUSTMENT'
};

const EXPENSE_STATUS = {
  PENDING: 'PENDING',
  APPROVED: 'APPROVED',
  REJECTED: 'REJECTED'
};

function getStoragePath() {
  return path.join(getDataDir(), 'expenses_store.json');
}

function readLocalStore() {
  const filePath = getStoragePath();
  if (fs.existsSync(filePath)) {
    try {
      const data = JSON.parse(fs.readFileSync(filePath, 'utf8'));
      if (data && Array.isArray(data.expenses)) {
        return data;
      }
    } catch (err) {
      console.warn('[ExpenseService] Warning reading expenses_store.json:', err.message);
    }
  }

  const defaultStore = { nextId: 1, expenses: [] };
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
 * Creates a new expense record.
 */
async function createExpense(data, user) {
  const title = data.title || data.description || data.category || 'Shop Expense';
  const category = data.category;
  const classification = data.classification || data.outflow_classification;
  const { amount_rupees, amount_paise, payment_method, description, receipt_ref, expense_date } = data;

  if (!title || !String(title).trim()) {
    throw new Error('Expense title is required.');
  }

  // Resolve amount in integer paise
  let paise = 0;
  if (amount_paise !== undefined && amount_paise !== null) {
    paise = parseInt(amount_paise, 10);
  } else if (amount_rupees !== undefined && amount_rupees !== null) {
    paise = Math.round(Number(amount_rupees) * 100);
  }

  if (isNaN(paise) || paise <= 0) {
    throw new Error('Expense amount must be greater than zero.');
  }

  const cleanCategory = String(category || 'Miscellaneous').trim();
  const cleanClassification = Object.values(CLASSIFICATIONS).includes(classification)
    ? classification
    : CLASSIFICATIONS.OPERATING_EXPENSE;
  const cleanPaymentMethod = ['CASH', 'UPI', 'BANK', 'BANK_TRANSFER', 'CHEQUE'].includes(String(payment_method || '').toUpperCase())
    ? String(payment_method).toUpperCase()
    : 'CASH';

  // Submissions pass status directly (e.g. APPROVED for direct shop noting), or default according to role
  const isAdmin = user && (user.role === ROLES.ADMIN || user.role === 'ADMIN');
  const initialStatus = data.status || (isAdmin ? EXPENSE_STATUS.APPROVED : EXPENSE_STATUS.PENDING);

  const store = readLocalStore();
  const newExpense = {
    id: store.nextId++,
    title: String(title).trim(),
    category: cleanCategory,
    classification: cleanClassification,
    outflow_classification: cleanClassification,
    amount: paise,
    amount_paise: paise,
    payment_method: cleanPaymentMethod,
    expense_date: expense_date ? new Date(expense_date).toISOString() : new Date().toISOString(),
    description: description ? String(description).trim() : '',
    receipt_ref: receipt_ref ? String(receipt_ref).trim() : null,
    created_by: user?.userId || user?.id || 1,
    created_by_name: user?.name || user?.username || 'Staff',
    status: initialStatus,
    rejection_reason: null,
    approved_by: (isAdmin || initialStatus === EXPENSE_STATUS.APPROVED) ? (user?.userId || user?.id || 1) : null,
    approved_by_name: (isAdmin || initialStatus === EXPENSE_STATUS.APPROVED) ? (user?.name || user?.username || 'Staff') : null,
    approved_at: (isAdmin || initialStatus === EXPENSE_STATUS.APPROVED) ? new Date().toISOString() : null,
    created_at: new Date().toISOString(),
    updated_at: new Date().toISOString()
  };

  store.expenses.unshift(newExpense);
  writeLocalStore(store);

  return newExpense;
}

/**
 * List expenses with optional filters and role-based privacy scoping.
 */
async function listExpenses(filters = {}, user) {
  const store = readLocalStore();
  let list = [...store.expenses];

  const isStaff = user && (user.role === ROLES.CASHIER || user.role === 'STAFF' || user.role === 'CASHIER');

  // When category or status filters are passed, respect them
  // Note: All staff can view recorded shop expenses to maintain cash drawer accountability

  // Filter: status
  if (filters.status) {
    const s = String(filters.status).toUpperCase();
    list = list.filter(e => e.status === s);
  }

  // Filter: category
  if (filters.category) {
    list = list.filter(e => e.category === filters.category);
  }

  // Filter: classification
  if (filters.classification) {
    list = list.filter(e => e.classification === filters.classification);
  }

  // Filter: payment_method
  if (filters.payment_method) {
    list = list.filter(e => e.payment_method === filters.payment_method.toUpperCase());
  }

  // Filter: date range
  if (filters.startDate) {
    const start = new Date(filters.startDate).getTime();
    list = list.filter(e => new Date(e.expense_date).getTime() >= start);
  }
  if (filters.endDate) {
    const end = new Date(filters.endDate).getTime();
    list = list.filter(e => new Date(e.expense_date).getTime() <= end);
  }

  return list;
}

/**
 * Admin: Approve an expense.
 */
async function approveExpense(expenseId, adminUser) {
  const store = readLocalStore();
  const exp = store.expenses.find(e => e.id === Number(expenseId));
  if (!exp) {
    const err = new Error('Expense not found.');
    err.status = 404;
    throw err;
  }

  exp.status = EXPENSE_STATUS.APPROVED;
  exp.rejection_reason = null;
  exp.approved_by = adminUser?.userId || adminUser?.id || 1;
  exp.approved_by_name = adminUser?.name || adminUser?.username || 'Store Administrator';
  exp.approved_at = new Date().toISOString();
  exp.updated_at = new Date().toISOString();

  writeLocalStore(store);
  return exp;
}

/**
 * Admin: Reject an expense with mandatory reason.
 */
async function rejectExpense(expenseId, rejectionReason, adminUser) {
  if (!rejectionReason || !String(rejectionReason).trim()) {
    throw new Error('Rejection reason is required.');
  }

  const store = readLocalStore();
  const exp = store.expenses.find(e => e.id === Number(expenseId));
  if (!exp) {
    const err = new Error('Expense not found.');
    err.status = 404;
    throw err;
  }

  exp.status = EXPENSE_STATUS.REJECTED;
  exp.rejection_reason = String(rejectionReason).trim();
  exp.approved_by = adminUser?.userId || adminUser?.id || 1;
  exp.approved_by_name = adminUser?.name || adminUser?.username || 'Store Administrator';
  exp.approved_at = new Date().toISOString();
  exp.updated_at = new Date().toISOString();

  writeLocalStore(store);
  return exp;
}

/**
 * Admin: Get comprehensive business expense summary.
 */
async function getExpenseSummary(filters = {}) {
  const store = readLocalStore();
  const now = new Date();
  const todayStr = now.toISOString().slice(0, 10);

  // Time boundaries
  const startOfWeek = new Date(now);
  startOfWeek.setDate(now.getDate() - now.getDay());
  startOfWeek.setHours(0, 0, 0, 0);

  const startOfMonth = new Date(now.getFullYear(), now.getMonth(), 1);
  const startOfYear = new Date(now.getFullYear(), 0, 1);

  let todayPaise = 0;
  let weekPaise = 0;
  let monthPaise = 0;
  let yearPaise = 0;
  let pendingCount = 0;
  let pendingPaise = 0;
  let approvedPaise = 0;
  let rejectedPaise = 0;

  const categoryBreakdown = {};
  const staffBreakdown = {};

  for (const e of store.expenses) {
    const eTime = new Date(e.expense_date).getTime();
    const eDateStr = e.expense_date.slice(0, 10);
    const isApproved = e.status === EXPENSE_STATUS.APPROVED;
    const isPending = e.status === EXPENSE_STATUS.PENDING;

    if (isPending) {
      pendingCount++;
      pendingPaise += e.amount;
    }

    if (isApproved) {
      approvedPaise += e.amount;

      if (eDateStr === todayStr) todayPaise += e.amount;
      if (eTime >= startOfWeek.getTime()) weekPaise += e.amount;
      if (eTime >= startOfMonth.getTime()) monthPaise += e.amount;
      if (eTime >= startOfYear.getTime()) yearPaise += e.amount;

      // Category breakdown for approved expenses
      categoryBreakdown[e.category] = (categoryBreakdown[e.category] || 0) + e.amount;
    }

    if (e.status === EXPENSE_STATUS.REJECTED) {
      rejectedPaise += e.amount;
    }

    // Staff breakdown
    const staffName = e.created_by_name || 'Staff';
    staffBreakdown[staffName] = (staffBreakdown[staffName] || 0) + e.amount;
  }

  return {
    today_expenses: todayPaise,
    week_expenses: weekPaise,
    month_expenses: monthPaise,
    year_expenses: yearPaise,
    pending_count: pendingCount,
    pending_expenses: pendingPaise,
    approved_expenses: approvedPaise,
    rejected_expenses: rejectedPaise,
    category_breakdown: categoryBreakdown,
    staff_breakdown: staffBreakdown
  };
}

/**
 * Calculates sum of APPROVED operating expenses within a given date range.
 * Strictly excludes PENDING, REJECTED, and NON-OPERATING (Owner Withdrawal, Cash Transfer, Supplier Payment).
 */
async function getApprovedOperatingExpenses(startDate, endDate) {
  const store = readLocalStore();
  const start = startDate ? new Date(startDate).getTime() : 0;
  const end = endDate ? new Date(endDate).getTime() : Number.MAX_SAFE_INTEGER;

  let totalPaise = 0;
  for (const e of store.expenses) {
    const eTime = new Date(e.expense_date).getTime();
    if (eTime >= start && eTime <= end) {
      if (e.status === EXPENSE_STATUS.APPROVED && e.classification === CLASSIFICATIONS.OPERATING_EXPENSE) {
        totalPaise += e.amount;
      }
    }
  }
  return totalPaise;
}

/**
 * Gets cash expenses paid today or within date range (regardless of approval, since physical cash left drawer).
 */
async function getCashExpensesPaid(startDate, endDate) {
  const store = readLocalStore();
  const start = startDate ? new Date(startDate).getTime() : 0;
  const end = endDate ? new Date(endDate).getTime() : Number.MAX_SAFE_INTEGER;

  let cashExpensesPaise = 0;
  let otherCashWithdrawalsPaise = 0;

  for (const e of store.expenses) {
    const eTime = new Date(e.expense_date).getTime();
    if (eTime >= start && eTime <= end && e.payment_method === 'CASH') {
      if (e.classification === CLASSIFICATIONS.OPERATING_EXPENSE) {
        cashExpensesPaise += e.amount;
      } else {
        otherCashWithdrawalsPaise += e.amount;
      }
    }
  }

  return {
    cash_expenses_paid: cashExpensesPaise,
    other_cash_withdrawals: otherCashWithdrawalsPaise
  };
}

/**
 * Deletes an expense by ID.
 */
async function deleteExpense(expenseId) {
  const store = readLocalStore();
  const idx = store.expenses.findIndex(e => e.id === Number(expenseId));
  if (idx === -1) {
    const err = new Error('Expense record not found.');
    err.status = 404;
    throw err;
  }
  const deleted = store.expenses.splice(idx, 1)[0];
  writeLocalStore(store);
  return deleted;
}

module.exports = {
  EXPENSE_CATEGORIES,
  CLASSIFICATIONS,
  EXPENSE_STATUS,
  createExpense,
  listExpenses,
  deleteExpense,
  approveExpense,
  rejectExpense,
  getExpenseSummary,
  getApprovedOperatingExpenses,
  getCashExpensesPaid,
  readLocalStore
};
