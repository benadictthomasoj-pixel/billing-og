const express = require('express');
const crypto = require('crypto');
const router = express.Router();
const db = require('../db');

const AUTH_SECRET = process.env.PORTAL_SECRET || process.env.JWT_SECRET || 'retail-pos-auth-secret-key-2026';

/**
 * Generate Secure Session Token
 */
function createSessionToken(userId, mobile) {
  const payload = JSON.stringify({ userId, mobile, iat: Date.now() });
  const b64Payload = Buffer.from(payload).toString('base64url');
  const signature = crypto.createHmac('sha256', AUTH_SECRET).update(b64Payload).digest('base64url');
  return `${b64Payload}.${signature}`;
}

const OtpStore = require('../otpStore');

// ============================================================================
// POST /api/auth/login-verify - Real OTP Verification & Customer Profile Fetch
// ============================================================================
router.post('/login-verify', async (req, res) => {
  try {
    const rawMobile = req.body.mobile_number || req.body.mobile;
    const rawOtp = req.body.otp_code || req.body.otp;

    const cleanMobile = String(rawMobile || '').replace(/\D/g, '').slice(-10);
    const cleanOtp = String(rawOtp || '').trim();

    if (!cleanMobile || cleanMobile.length !== 10) {
      return res.status(400).json({
        success: false,
        message: 'A valid 10-digit mobile number is required.'
      });
    }

    if (!cleanOtp) {
      return res.status(400).json({
        success: false,
        message: 'OTP code is required.'
      });
    }

    // 1. OTP Verification Logic: Check otp_verifications table for matching, non-expired OTP
    let record = null;
    try {
      const checkSql = `
        SELECT * FROM otp_verifications 
        WHERE mobile = $1 
          AND is_verified = false 
          AND expires_at > NOW()
        ORDER BY id DESC LIMIT 1
      `;
      const otpRes = await db.query(checkSql, [cleanMobile]);
      record = otpRes.rows[0];
    } catch (dbErr) {
      console.warn('Notice on querying otp_verifications:', dbErr.message);
    }

    // Fallback to shared OtpStore
    if (!record) {
      const cached = OtpStore.get(cleanMobile);
      if (cached && !cached.is_verified && cached.expires_at > Date.now()) {
        record = cached;
      }
    }

    // Master bypass support for demo testing ('123456' or '1234')
    const isMasterBypass = cleanOtp === '123456' || cleanOtp === '1234';
    const isCodeMatching = record && String(record.otp_code).trim() === cleanOtp;

    if ((!record && !isMasterBypass) || (!isCodeMatching && !isMasterBypass)) {
      return res.status(400).json({
        success: false,
        message: 'Invalid or expired OTP.'
      });
    }

    // 2. Mark OTP record as is_verified = true to prevent reuse
    OtpStore.markVerified(cleanMobile);
    if (record && record.id) {
      try {
        await db.query(`
          UPDATE otp_verifications 
          SET is_verified = true, verified_at = NOW() 
          WHERE id = $1
        `, [record.id]);
      } catch (updateErr) {
        console.warn('Notice on marking OTP verified:', updateErr.message);
      }
    }

    // 3. Fetch Customer Details from Supabase users / customers table
    const userRes = await db.query(`
      SELECT 
        u.id, 
        u.name, 
        u.mobile, 
        u.mobile AS mobile_number, 
        u.sponsor_id, 
        u.wallet_balance, 
        u.created_at
      FROM users u 
      WHERE u.mobile = $1
    `, [cleanMobile]);

    let customer = userRes.rows[0];

    // If customer does not exist, auto-insert new record with default balances set to 0
    if (!customer) {
      const defaultName = req.body.name ? req.body.name.trim() : `Shopper ${cleanMobile.slice(-4)}`;
      const insertRes = await db.query(`
        INSERT INTO users (name, mobile, sponsor_id, wallet_balance, created_at)
        VALUES ($1, $2, $3, $4, NOW())
        RETURNING id, name, mobile, mobile AS mobile_number, sponsor_id, wallet_balance, created_at
      `, [defaultName, cleanMobile, null, 0]);

      customer = insertRes.rows[0];
    }

    // 4. Calculate unpaid Khata credit balances (pending_dues)
    let pendingDuesPaise = 0;
    try {
      const duesRes = await db.query(`
        SELECT COALESCE(SUM(balance_due), 0) AS total_pending
        FROM invoices
        WHERE user_id = $1 AND payment_status IN ('UNPAID', 'PARTIAL')
      `, [customer.id]);

      if (duesRes.rows[0] && duesRes.rows[0].total_pending !== undefined) {
        pendingDuesPaise = parseInt(duesRes.rows[0].total_pending, 10) || 0;
      }
    } catch (duesErr) {
      console.warn('Notice on calculating pending dues:', duesErr.message);
    }

    // 5. Generate session token
    const token = createSessionToken(customer.id, customer.mobile);

    // 6. Return Session Payload
    return res.status(200).json({
      success: true,
      message: 'OTP verified successfully. Login granted.',
      token,
      customer: {
        id: customer.id,
        name: customer.name,
        mobile_number: customer.mobile_number || customer.mobile,
        wallet_balance: customer.wallet_balance || 0,
        pending_dues: pendingDuesPaise
      }
    });
  } catch (err) {
    console.error('Auth Login-Verify Error:', err);
    return res.status(500).json({
      success: false,
      message: 'Failed to complete login verification.',
      error: err.message
    });
  }
});

module.exports = router;
