/**
 * Cash Closing & Drawer Reconciliation Router
 *
 * Provides endpoints for:
 * - Operational staff: Viewing today's expected cash and submitting end-of-day/shift closing.
 * - Admin: Reviewing complete cash closing history, discrepancies, and reconciliation audits.
 */

const express = require('express');
const router = express.Router();
const db = require('../db');
const { authenticateStaff, requireRole, ROLES } = require('../middleware/auth');
const cashClosingService = require('../services/cashClosingService');

router.use(authenticateStaff);

// GET /api/v1/cash-closing/today - Current day cash summary for operational closing
router.get('/today', async (req, res) => {
  try {
    const targetDate = req.query.date || new Date().toISOString().slice(0, 10);
    const summary = await cashClosingService.calculateCashSummary(db, targetDate);
    res.json({
      success: true,
      data: summary,
      ...summary
    });
  } catch (err) {
    console.error('Today Cash Summary Error:', err.message);
    res.status(500).json({ success: false, message: 'Failed to calculate today cash balance.' });
  }
});

// POST /api/v1/cash-closing - Record closing count (Staff or Admin)
router.post('/', async (req, res) => {
  try {
    const record = await cashClosingService.recordClosing(db, req.body, req.user);
    res.status(201).json({
      success: true,
      message: 'Cash closing recorded successfully.',
      closing: record,
      data: record,
      ...record
    });
  } catch (err) {
    console.error('Record Closing Error:', err.message);
    res.status(err.status || 400).json({ success: false, message: err.message });
  }
});

// GET /api/v1/cash-closing/history - Admin-only historical reconciliation
router.get('/history', requireRole([ROLES.ADMIN]), async (req, res) => {
  try {
    const filters = {
      startDate: req.query.startDate || req.query.from,
      endDate: req.query.endDate || req.query.to
    };
    const history = await cashClosingService.getClosingHistory(filters);
    res.json({
      success: true,
      count: history.length,
      history: history,
      data: history
    });
  } catch (err) {
    console.error('Cash Closing History Error:', err.message);
    res.status(500).json({ success: false, message: 'Failed to retrieve closing history.' });
  }
});

module.exports = router;
