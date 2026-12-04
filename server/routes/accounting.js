/**
 * server/routes/accounting.js
 *
 * Admin Accounting & Digital Cash-Book API Router
 * Strictly restricted to ONAM Admin accounts (HTTP 403 for Staff).
 */

const express = require('express');
const router = express.Router();
const db = require('../db');
const { authenticateStaff, requireRole, ROLES } = require('../middleware/auth');
const accountingService = require('../services/accountingService');

// All accounting routes strictly enforce Admin role
router.use(authenticateStaff);
router.use(requireRole([ROLES.ADMIN]));

/**
 * GET /api/accounting/ledger
 * Returns daily digital cash-book ledger with running balance and summary cards.
 */
router.get('/ledger', async (req, res) => {
  try {
    const data = await accountingService.getLedger(db, req.query);
    res.json(data);
  } catch (err) {
    console.error('Accounting Ledger Error:', err.message);
    res.status(err.status || 500).json({
      success: false,
      error: err.code || 'LEDGER_ERROR',
      message: err.message || 'Failed to retrieve accounting ledger.'
    });
  }
});

/**
 * POST /api/accounting/adjustments
 * Creates an authorized manual accounting entry with mandatory reason and audit metadata.
 */
router.post('/adjustments', async (req, res) => {
  try {
    const adjustment = await accountingService.createManualAdjustment(db, req.body, req.user);
    res.status(201).json({
      success: true,
      message: 'Accounting adjustment recorded successfully.',
      adjustment
    });
  } catch (err) {
    console.error('Accounting Adjustment Error:', err.message);
    res.status(err.status || 400).json({
      success: false,
      error: err.code || 'ADJUSTMENT_ERROR',
      message: err.message || 'Failed to create accounting adjustment.'
    });
  }
});

/**
 * GET /api/accounting/drilldown
 * Inspects source transaction details (invoice, expense, payment, or adjustment).
 */
router.get('/drilldown', async (req, res) => {
  try {
    const detail = await accountingService.getDrilldown(db, req.query);
    res.json({
      success: true,
      data: detail
    });
  } catch (err) {
    console.error('Accounting Drilldown Error:', err.message);
    res.status(err.status || 400).json({
      success: false,
      error: 'DRILLDOWN_ERROR',
      message: err.message || 'Failed to fetch drilldown details.'
    });
  }
});

/**
 * PUT/DELETE protection: Direct mutation of automated entries is strictly rejected
 */
router.all(['/entries/:id', '/ledger/:id'], (req, res) => {
  res.status(400).json({
    success: false,
    error: 'IMMUTABLE_TRANSACTION',
    message: 'Automated sales, payment, and expense entries cannot be edited or deleted directly from the Accounting page. Corrections must be made in the original transaction.'
  });
});

/**
 * GET /api/accounting/export/csv
 * Generates downloadable CSV matching the 17-column handwritten cash-book.
 */
router.get('/export/csv', async (req, res) => {
  try {
    const data = await accountingService.getLedger(db, req.query);
    const { startDate, endDate } = data.filter;

    const headers = [
      'Date',
      'Bill / Ref Number',
      'Particulars / Description',
      'Purchase Bill Amount',
      'Sales Bill Amount',
      'Debit Note Amount',
      'Bill Amount Received',
      'Credit Bill Due',
      'Other Cash Received',
      'Cash Amount Received',
      'Total Amount Received',
      'Amount Payable',
      'Purchase Payment Made',
      'Return Cash Paid',
      'Advance Cash Paid',
      'Other Expenses',
      'Total Expenses',
      'Running Cash Balance'
    ];

    const toRupees = (paise) => (Number(paise || 0) / 100).toFixed(2);

    const rows = data.entries.map(e => [
      `"${e.date}"`,
      `"${e.ref_no || ''}"`,
      `"${(e.particulars || '').replace(/"/g, '""')}"`,
      toRupees(e.purchase_bill_amount),
      toRupees(e.sales_bill_amount),
      toRupees(e.debit_note_amount),
      toRupees(e.bill_amount_received),
      toRupees(e.credit_bill_amount),
      toRupees(e.other_cash_received),
      toRupees(e.cash_amount_received),
      toRupees(e.total_amount_received),
      toRupees(e.amount_payable),
      toRupees(e.purchase_payment_made),
      toRupees(e.return_cash_paid),
      toRupees(e.advance_cash_paid),
      toRupees(e.other_expenses),
      toRupees(e.total_expenses),
      toRupees(e.running_cash_balance)
    ]);

    const csvContent = [headers.join(','), ...rows.map(r => r.join(','))].join('\r\n');
    const filename = `ONAM_Accounting_Ledger_${startDate}_to_${endDate}.csv`;

    res.setHeader('Content-Type', 'text/csv');
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    res.status(200).send(csvContent);
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

module.exports = router;

