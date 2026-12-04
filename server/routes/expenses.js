/**
 * Expense Management Router
 *
 * Provides endpoints for:
 * - Staff: Submitting expenses, small cash withdrawals, viewing own expense history.
 * - Admin: Reviewing all expenses, approving/rejecting with reasons, viewing overall business expense analytics.
 * - Strict financial privacy: Staff cannot view business-wide expense summaries or approve expenses.
 */

const express = require('express');
const router = express.Router();
const { authenticateStaff, requireRole, ROLES } = require('../middleware/auth');
const expenseService = require('../services/expenseService');

// All expense routes require valid staff authentication
router.use(authenticateStaff);

// GET /api/v1/expenses/categories - Public list of allowed categories & classifications
router.get('/categories', (req, res) => {
  res.json({
    success: true,
    categories: expenseService.EXPENSE_CATEGORIES,
    classifications: Object.values(expenseService.CLASSIFICATIONS),
    statuses: Object.values(expenseService.EXPENSE_STATUS)
  });
});

// GET /api/v1/expenses - List expenses
// Staff: sees only their own submissions
// Admin: sees all submissions with filters
router.get('/', async (req, res) => {
  try {
    const filters = {
      status: req.query.status,
      category: req.query.category,
      classification: req.query.classification,
      payment_method: req.query.payment_method,
      startDate: req.query.startDate || req.query.from,
      endDate: req.query.endDate || req.query.to
    };

    const expenses = await expenseService.listExpenses(filters, req.user);
    res.json({
      success: true,
      count: expenses.length,
      expenses: expenses,
      data: expenses
    });
  } catch (err) {
    console.error('List Expenses Error:', err.message);
    res.status(500).json({ success: false, message: 'Failed to retrieve expenses.' });
  }
});

// POST /api/v1/expenses - Create an expense (Staff or Admin)
router.post('/', async (req, res) => {
  try {
    const expense = await expenseService.createExpense(req.body, req.user);
    res.status(201).json({
      success: true,
      message: 'Expense recorded successfully.',
      expense: expense,
      data: expense
    });
  } catch (err) {
    console.error('Create Expense Error:', err.message);
    res.status(err.status || 400).json({ success: false, message: err.message });
  }
});

// GET /api/v1/expenses/summary - Admin-only overall business expense analytics
router.get('/summary', requireRole([ROLES.ADMIN]), async (req, res) => {
  try {
    const summary = await expenseService.getExpenseSummary(req.query);
    res.json({
      success: true,
      summary: summary,
      data: summary
    });
  } catch (err) {
    console.error('Expense Summary Error:', err.message);
    res.status(500).json({ success: false, message: 'Failed to generate expense summary.' });
  }
});

// POST /api/v1/expenses/:id/approve - Admin-only approval
router.post('/:id/approve', requireRole([ROLES.ADMIN]), async (req, res) => {
  try {
    const expenseId = req.params.id;
    const approved = await expenseService.approveExpense(expenseId, req.user);
    res.json({
      success: true,
      message: 'Expense approved successfully.',
      expense: approved,
      data: approved
    });
  } catch (err) {
    console.error('Approve Expense Error:', err.message);
    res.status(err.status || 400).json({ success: false, message: err.message });
  }
});

// POST /api/v1/expenses/:id/reject - Admin-only rejection with mandatory reason
router.post('/:id/reject', requireRole([ROLES.ADMIN]), async (req, res) => {
  try {
    const expenseId = req.params.id;
    const { reason, rejection_reason } = req.body;
    const rejected = await expenseService.rejectExpense(expenseId, reason || rejection_reason, req.user);
    res.json({
      success: true,
      message: 'Expense rejected.',
      expense: rejected,
      data: rejected
    });
  } catch (err) {
    console.error('Reject Expense Error:', err.message);
    res.status(err.status || 400).json({ success: false, message: err.message });
  }
});

// DELETE /api/v1/expenses/:id - Delete an expense
router.delete('/:id', async (req, res) => {
  try {
    const deleted = await expenseService.deleteExpense(req.params.id);
    res.json({
      success: true,
      message: 'Expense deleted successfully.',
      expense: deleted,
      data: deleted
    });
  } catch (err) {
    console.error('Delete Expense Error:', err.message);
    res.status(err.status || 400).json({ success: false, message: err.message });
  }
});

module.exports = router;
