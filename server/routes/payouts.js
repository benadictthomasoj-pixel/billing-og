const express = require('express');
const router = express.Router();
const db = require('../db');

function paiseToRupees(paise) {
  return Number(((paise || 0) / 100).toFixed(2));
}

// GET /api/v1/payouts - list all payout requests
router.get('/', (req, res) => {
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
      query += ` WHERE p.status = ?`;
      params.push(status.trim().toUpperCase());
    }

    query += ` ORDER BY p.id DESC`;

    const rawPayouts = db.prepare(query).all(...params);

    const payouts = rawPayouts.map(p => ({
      id: p.id,
      user_id: p.user_id,
      customer_name: p.customer_name,
      customer_mobile: p.customer_mobile,
      requested_amount: paiseToRupees(p.requested_amount),
      service_fee: paiseToRupees(p.service_fee),
      net_transfer_amount: paiseToRupees(p.net_transfer_amount),
      payout_method: p.payout_method,
      payout_address: p.payout_address,
      status: p.status,
      transaction_ref: p.transaction_ref,
      created_at: p.created_at,
      processed_at: p.processed_at,
      customer_current_wallet: paiseToRupees(p.current_wallet_balance)
    }));

    const pendingCount = payouts.filter(p => p.status === 'PENDING').length;
    const totalPendingAmount = payouts
      .filter(p => p.status === 'PENDING')
      .reduce((sum, p) => sum + p.net_transfer_amount, 0);

    res.json({
      success: true,
      count: payouts.length,
      pending_count: pendingCount,
      total_pending_transfer: Number(totalPendingAmount.toFixed(2)),
      payouts
    });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
});

// POST /api/v1/payouts/:id/complete - Mark payout as PAID / COMPLETED
router.post('/:id/complete', (req, res) => {
  try {
    const payoutId = req.params.id;
    const { transaction_ref } = req.body;

    const payout = db.prepare('SELECT * FROM payouts WHERE id = ?').get(payoutId);
    if (!payout) {
      return res.status(404).json({ success: false, message: 'Payout request not found.' });
    }

    if (payout.status !== 'PENDING') {
      return res.status(400).json({ 
        success: false, 
        message: `Payout is already marked as ${payout.status}.` 
      });
    }

    const ref = transaction_ref ? transaction_ref.trim() : `UPI-MANUAL-${Date.now().toString().slice(-6)}`;

    db.prepare(`
      UPDATE payouts 
      SET status = 'COMPLETED', transaction_ref = ?, processed_at = CURRENT_TIMESTAMP
      WHERE id = ?
    `).run(ref, payoutId);

    const updated = db.prepare(`
      SELECT p.*, u.name as customer_name, u.mobile as customer_mobile
      FROM payouts p JOIN users u ON p.user_id = u.id WHERE p.id = ?
    `).get(payoutId);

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
    res.status(500).json({ success: false, message: error.message });
  }
});

// POST /api/v1/payouts/:id/reject - Reject & Refund wallet balance
router.post('/:id/reject', (req, res) => {
  try {
    const payoutId = req.params.id;
    const { reason } = req.body;

    const executeReject = db.transaction(() => {
      const payout = db.prepare('SELECT * FROM payouts WHERE id = ?').get(payoutId);
      if (!payout) {
        throw new Error('Payout request not found.');
      }

      if (payout.status !== 'PENDING') {
        throw new Error(`Payout is already marked as ${payout.status}.`);
      }

      // 1. Update payout status
      db.prepare(`
        UPDATE payouts 
        SET status = 'REJECTED', transaction_ref = ?, processed_at = CURRENT_TIMESTAMP
        WHERE id = ?
      `).run(reason ? `REJECTED: ${reason.trim()}` : 'REJECTED_BY_ADMIN', payoutId);

      // 2. Refund requested_amount to user wallet
      db.prepare(`
        UPDATE users 
        SET wallet_balance = wallet_balance + ?
        WHERE id = ?
      `).run(payout.requested_amount, payout.user_id);

      const updatedUser = db.prepare('SELECT wallet_balance FROM users WHERE id = ?').get(payout.user_id);

      return {
        payoutId,
        refunded_amount: paiseToRupees(payout.requested_amount),
        user_new_wallet: paiseToRupees(updatedUser.wallet_balance)
      };
    });

    const result = executeReject();

    res.json({
      success: true,
      message: `Payout #${payoutId} rejected and ₹${result.refunded_amount.toFixed(2)} refunded to customer wallet.`,
      result
    });
  } catch (error) {
    res.status(400).json({ success: false, message: error.message });
  }
});

module.exports = router;
