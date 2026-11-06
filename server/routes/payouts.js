const express = require('express');
const router = express.Router();
const db = require('../db');
const { authenticateStaff, requireRole, ROLES } = require('../middleware/auth');
const { requireMlmEnabled } = require('../featureFlags');

function paiseToRupees(paise) {
  return Number(((paise || 0) / 100).toFixed(2));
}

// CRITICAL SECURITY CONTROL:
// All payout inspection endpoints require staff authentication (STORE_MANAGER or ADMIN)
router.use(authenticateStaff);

// GET /api/v1/payouts - list all payout requests
router.get('/', requireRole([ROLES.STORE_MANAGER, ROLES.ADMIN]), async (req, res) => {
  if (!require('../featureFlags').isMlmEnabled()) {
    return res.json([]);
  }
  try {
    const { status } = req.query;
    let query = `
      SELECT 
        p.*,
        u.name AS customer_name,
        u.mobile AS customer_mobile,
        u.wallet_balance AS current_wallet_balance
      FROM payouts p
      JOIN users u ON p.user_id = u.id
    `;
    const params = [];

    if (status && status.trim()) {
      query += ` WHERE p.status = $1`;
      params.push(status.trim().toUpperCase());
    }

    query += ` ORDER BY p.id DESC`;

    const result = await db.query(query, params);
    res.json(result.rows);
  } catch (err) {
    console.error("Route Error:", err);
    res.status(500).json({ success: false, error: err.message, message: err.message });
  }
});

// GET /api/v1/payouts/:id - lookup single payout request
router.get('/:id', requireMlmEnabled, requireRole([ROLES.STORE_MANAGER, ROLES.ADMIN]), async (req, res) => {
  try {
    const payoutId = Number(req.params.id);
    if (!payoutId || isNaN(payoutId) || payoutId <= 0) {
      return res.status(400).json({ success: false, error: 'Invalid payout ID.', message: 'Invalid payout ID.' });
    }

    const result = await db.query(`
      SELECT 
        p.*,
        u.name AS customer_name,
        u.mobile AS customer_mobile,
        u.wallet_balance AS current_wallet_balance
      FROM payouts p
      JOIN users u ON p.user_id = u.id
      WHERE p.id = $1
    `, [payoutId]);

    const payout = result.rows[0];
    if (!payout) {
      return res.status(404).json({ success: false, error: 'Payout request not found.', message: 'Payout request not found.' });
    }
    res.json(result.rows[0]);
  } catch (err) {
    console.error("Route Error:", err);
    res.status(500).json({ success: false, error: err.message, message: err.message });
  }
});

// POST /api/v1/payouts/:id/complete - Mark payout as PAID / COMPLETED
// Strictly requires ADMIN role.
router.post('/:id/complete', requireMlmEnabled, requireRole([ROLES.ADMIN]), async (req, res) => {
  try {
    const payoutId = Number(req.params.id);
    if (!payoutId || isNaN(payoutId) || payoutId <= 0) {
      return res.status(400).json({ success: false, message: 'Invalid payout ID.' });
    }

    const { transaction_ref } = req.body;

    const payoutRes = await db.query('SELECT * FROM payouts WHERE id = $1', [payoutId]);
    const payout = payoutRes.rows[0];
    if (!payout) {
      return res.status(404).json({ success: false, message: 'Payout request not found.' });
    }

    // Enforce strict state transition: only PENDING payouts can be completed
    if (payout.status !== 'PENDING') {
      return res.status(400).json({ 
        success: false, 
        message: `Invalid state transition: payout #${payoutId} is already marked as ${payout.status}. Duplicate completion is rejected.` 
      });
    }

    const operator = req.user?.username || 'admin';
    const cleanRef = transaction_ref ? transaction_ref.trim() : `UPI-MANUAL-${Date.now().toString().slice(-6)}`;
    const auditRef = `${cleanRef} [Approved by ${operator}]`;

    await db.query(`
      UPDATE payouts 
      SET status = 'COMPLETED', transaction_ref = $1, processed_at = CURRENT_TIMESTAMP
      WHERE id = $2
    `, [auditRef, payoutId]);

    const updatedRes = await db.query(`
      SELECT p.*, u.name as customer_name, u.mobile as customer_mobile
      FROM payouts p JOIN users u ON p.user_id = u.id WHERE p.id = $1
    `, [payoutId]);
    const updated = updatedRes.rows[0];

    res.json({
      success: true,
      message: `Payout #${payoutId} for ₹${paiseToRupees(updated.net_transfer_amount).toFixed(2)} marked as COMPLETED!`,
      payout: {
        ...updated,
        requested_amount: paiseToRupees(updated.requested_amount),
        service_fee: paiseToRupees(updated.service_fee),
        net_transfer_amount: paiseToRupees(updated.net_transfer_amount)
      }
    });
  } catch (error) {
    console.error("Route Error:", error);
    res.status(500).json({ success: false, error: error.message, message: error.message });
  }
});

// POST /api/v1/payouts/:id/reject - Reject & Refund wallet balance
// Strictly requires ADMIN role.
router.post('/:id/reject', requireMlmEnabled, requireRole([ROLES.ADMIN]), async (req, res) => {
  const client = await db.getClient();
  try {
    const payoutId = Number(req.params.id);
    if (!payoutId || isNaN(payoutId) || payoutId <= 0) {
      return res.status(400).json({ success: false, message: 'Invalid payout ID.' });
    }

    const { reason } = req.body;

    await client.query('BEGIN');

    const payoutRes = await client.query('SELECT * FROM payouts WHERE id = $1', [payoutId]);
    const payout = payoutRes.rows[0];
    if (!payout) {
      throw new Error('Payout request not found.');
    }

    // Enforce strict state transition: only PENDING payouts can be rejected
    if (payout.status !== 'PENDING') {
      throw new Error(`Invalid state transition: payout #${payoutId} is already marked as ${payout.status}. Unauthorized duplicate rejection is rejected.`);
    }

    const operator = req.user?.username || 'admin';
    const auditNote = reason 
      ? `REJECTED: ${reason.trim()} [By ${operator}]` 
      : `REJECTED_BY_${operator.toUpperCase()}`;

    // 1. Update payout status atomically
    await client.query(`
      UPDATE payouts 
      SET status = 'REJECTED', transaction_ref = $1, processed_at = CURRENT_TIMESTAMP
      WHERE id = $2
    `, [auditNote, payoutId]);

    // 2. Refund requested_amount to user wallet atomically
    await client.query(`
      UPDATE users 
      SET wallet_balance = wallet_balance + $1
      WHERE id = $2
    `, [payout.requested_amount, payout.user_id]);

    const updatedUserRes = await client.query('SELECT wallet_balance FROM users WHERE id = $1', [payout.user_id]);
    const updatedUser = updatedUserRes.rows[0];

    await client.query('COMMIT');

    const refunded_amount = paiseToRupees(payout.requested_amount);
    const user_new_wallet = paiseToRupees(updatedUser.wallet_balance);

    res.json({
      success: true,
      message: `Payout #${payoutId} rejected and ₹${refunded_amount.toFixed(2)} refunded to customer wallet.`,
      result: {
        payoutId,
        refunded_amount,
        user_new_wallet
      }
    });
  } catch (error) {
    console.error("Route Error:", error);
    await client.query('ROLLBACK');
    const isStateOrNotFound = error.message.includes('Invalid state transition') || error.message.includes('not found');
    res.status(isStateOrNotFound ? 400 : 500).json({ success: false, error: error.message, message: error.message });
  } finally {
    client.release();
  }
});

module.exports = router;
