const express = require('express');
const crypto = require('crypto');
const rateLimit = require('express-rate-limit');
const router = express.Router();
const db = require('../db');
const { getSponsorLineage, COMMISSION_RULES } = require('../commissionEngine');
const { isMlmEnabled, isCustomerNetworkEnabled } = require('../featureFlags');

const WEAK_PORTAL_SECRETS = new Set([
  'retail-pos-portal-jwt-secret-key-2026',
  'retail-pos-auth-secret-key-2026',
  'secret',
  'password',
  '123456',
  'change-me'
]);

function resolvePortalSecret() {
  const isProd = process.env.NODE_ENV === 'production';
  const configured = process.env.PORTAL_SECRET || process.env.CUSTOMER_PORTAL_SECRET;

  if (isProd) {
    if (!configured || configured.length < 32 || WEAK_PORTAL_SECRETS.has(configured)) {
      throw new Error(
        '[SECURITY FATAL] Insecure or missing PORTAL_SECRET in production environment. ' +
        'A dedicated, cryptographically random secret of at least 32 bytes must be configured.'
      );
    }
    return configured;
  }

  if (configured && configured.length >= 16 && !WEAK_PORTAL_SECRETS.has(configured)) {
    return configured;
  }

  return 'retail-pos-dev-only-portal-secret-do-not-use-in-production-2026';
}

const PORTAL_SECRET = resolvePortalSecret();

// Helper: Convert integer paise to decimal rupees number
function paiseToRupees(paise) {
  return Number(((paise || 0) / 100).toFixed(2));
}

// Generate secure HMAC token for customer portal
function createToken(userId, mobile) {
  const now = Date.now();
  const payload = JSON.stringify({
    userId,
    mobile,
    role: 'CUSTOMER',
    type: 'customer',
    iat: now,
    exp: now + (7 * 24 * 60 * 60 * 1000) // 7-day expiration
  });
  const b64Payload = Buffer.from(payload).toString('base64url');
  const signature = crypto.createHmac('sha256', PORTAL_SECRET).update(b64Payload).digest('base64url');
  return `${b64Payload}.${signature}`;
}

// Verify customer portal token middleware
async function authenticatePortalUser(req, res, next) {
  const authHeader = req.headers['authorization'];
  const token = authHeader && authHeader.startsWith('Bearer ') 
    ? authHeader.slice(7).trim() 
    : (req.headers['x-portal-token'] ? String(req.headers['x-portal-token']).trim() : null);

  if (!token) {
    return res.status(401).json({ success: false, message: 'Authentication required. Please login with your mobile number.' });
  }

  try {
    const parts = token.split('.');
    if (parts.length !== 2) {
      return res.status(401).json({ success: false, message: 'Invalid session token format.' });
    }

    const [b64Payload, signature] = parts;
    if (!b64Payload || !signature) {
      return res.status(401).json({ success: false, message: 'Invalid session token format.' });
    }

    const expectedSig = crypto.createHmac('sha256', PORTAL_SECRET).update(b64Payload).digest('base64url');

    // Constant-time signature verification using SHA-256 digests
    const sigHash = crypto.createHash('sha256').update(signature).digest();
    const expectedHash = crypto.createHash('sha256').update(expectedSig).digest();
    if (!crypto.timingSafeEqual(sigHash, expectedHash)) {
      return res.status(401).json({ success: false, message: 'Session expired or invalid signature.' });
    }

    const payload = JSON.parse(Buffer.from(b64Payload, 'base64url').toString('utf-8'));
    const now = Date.now();

    // Check expiration if present
    if (payload.exp && now > payload.exp) {
      return res.status(401).json({ success: false, message: 'Customer session token has expired. Please re-login.' });
    }

    const result = await db.query('SELECT id, name, mobile, sponsor_id, wallet_balance, created_at FROM users WHERE id = $1', [payload.userId]);
    const user = result.rows[0];

    if (!user) {
      return res.status(401).json({ success: false, message: 'Customer record no longer exists.' });
    }

    req.user = {
      ...user,
      role: 'CUSTOMER',
      type: 'customer'
    };
    next();
  } catch (err) {
    return res.status(401).json({ success: false, message: 'Invalid authentication token.' });
  }
}

// ============================================================================
// 1. DASHBOARD: GET /api/v1/portal/me
// ============================================================================
router.get('/me', authenticatePortalUser, async (req, res) => {
  try {
    const userId = req.user.id;

    // Fetch latest user details with sponsor
    const userRes = await db.query(`
      SELECT 
        u.id, u.name, u.mobile, u.sponsor_id, 
        s.name AS sponsor_name, s.mobile AS sponsor_mobile,
        u.wallet_balance, u.created_at
      FROM users u
      LEFT JOIN users s ON u.sponsor_id = s.id
      WHERE u.id = $1
    `, [userId]);
    const user = userRes.rows[0];

    // 1. Total Dividend Earnings
    const earningsRes = await db.query(`
      SELECT 
        COALESCE(SUM(amount), 0)::bigint AS total_earned_paise,
        COALESCE(SUM(CASE WHEN generation_level = 0 THEN amount ELSE 0 END), 0)::bigint AS self_cashback_paise,
        COALESCE(SUM(CASE WHEN generation_level > 0 THEN amount ELSE 0 END), 0)::bigint AS upline_bonus_paise,
        COUNT(*)::int AS total_rewards_count
      FROM commissions
      WHERE user_id = $1
    `, [userId]);
    const earningsStats = earningsRes.rows[0];

    // 2. Total Invoices & Points Redeemed
    const spendingRes = await db.query(`
      SELECT 
        COUNT(*)::int AS total_invoices_count,
        COALESCE(SUM(final_total), 0)::bigint AS total_spent_paise,
        COALESCE(SUM(wallet_deducted), 0)::bigint AS total_redeemed_paise
      FROM invoices
      WHERE user_id = $1
    `, [userId]);
    const spendingStats = spendingRes.rows[0];

    // 3. Direct Downline Team Count
    const teamCountRes = await db.query('SELECT COUNT(*)::int AS count FROM users WHERE sponsor_id = $1', [userId]);
    const teamCount = teamCountRes.rows[0].count;

    res.json({
      success: true,
      profile: {
        id: user.id,
        name: user.name,
        mobile: user.mobile,
        sponsor_name: user.sponsor_name || 'Root / None',
        sponsor_mobile: user.sponsor_mobile || '-',
        wallet_balance: paiseToRupees(user.wallet_balance),
        created_at: user.created_at
      },
      stats: {
        wallet_balance: paiseToRupees(user.wallet_balance),
        total_earned: paiseToRupees(earningsStats.total_earned_paise),
        self_cashback: paiseToRupees(earningsStats.self_cashback_paise),
        upline_bonus: paiseToRupees(earningsStats.upline_bonus_paise),
        total_redeemed: paiseToRupees(spendingStats.total_redeemed_paise),
        total_spent: paiseToRupees(spendingStats.total_spent_paise),
        total_orders: spendingStats.total_invoices_count,
        total_rewards: earningsStats.total_rewards_count,
        team_size: teamCount
      }
    });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
});

// ============================================================================
// 3. LEDGER: GET /api/v1/portal/transactions
// ============================================================================
router.get('/transactions', authenticatePortalUser, async (req, res) => {
  try {
    const userId = req.user.id;

    // 1. Dividend Commissions Earned
    const commRes = await db.query(`
      SELECT 
        c.id,
        c.invoice_id,
        i.invoice_no,
        c.generation_level,
        c.percentage,
        c.amount,
        c.created_at,
        cu.name AS source_customer_name,
        cu.mobile AS source_customer_mobile
      FROM commissions c
      JOIN invoices i ON c.invoice_id = i.id
      JOIN users cu ON i.user_id = cu.id
      WHERE c.user_id = $1
      ORDER BY c.id DESC
      LIMIT 100
    `, [userId]);
    const commissions = commRes.rows;

    // 2. Invoices where customer made purchases / redeemed wallet
    const invRes = await db.query(`
      SELECT 
        id,
        invoice_no,
        subtotal,
        gst_total,
        final_total,
        wallet_deducted,
        created_at
      FROM invoices
      WHERE user_id = $1
      ORDER BY id DESC
      LIMIT 100
    `, [userId]);
    const invoices = invRes.rows;

    // Combine into unified chronological ledger
    const ledger = [];

    // Add Commission credits
    commissions.forEach(c => {
      const isSelf = c.generation_level === 0;
      ledger.push({
        id: `comm_${c.id}`,
        type: 'credit',
        category: isSelf ? 'Self Cashback (30%)' : `Upline Bonus (Gen ${c.generation_level})`,
        title: isSelf ? 'Shopping Dividend Cashback' : `MLM Commission from ${c.source_customer_name}`,
        subtitle: `Invoice #${c.invoice_no} (${c.percentage}% share)`,
        amount: paiseToRupees(c.amount),
        raw_amount_paise: parseInt(c.amount, 10),
        is_credit: true,
        invoice_no: c.invoice_no,
        created_at: c.created_at
      });
    });

    // Add Wallet Points Redeemed / Store Purchases
    invoices.forEach(inv => {
      const walletDeducted = parseInt(inv.wallet_deducted, 10);
      if (walletDeducted > 0) {
        ledger.push({
          id: `redeem_${inv.id}`,
          type: 'debit',
          category: 'Wallet Redemption',
          title: 'Points Redeemed at POS Checkout',
          subtitle: `Used on Invoice #${inv.invoice_no}`,
          amount: paiseToRupees(walletDeducted),
          raw_amount_paise: walletDeducted,
          is_credit: false,
          invoice_no: inv.invoice_no,
          created_at: inv.created_at
        });
      }
    });

    // 3. Payouts / Bank Withdrawals
    const payoutRes = await db.query(`
      SELECT 
        id,
        requested_amount,
        service_fee,
        net_transfer_amount,
        payout_method,
        payout_address,
        status,
        created_at,
        processed_at
      FROM payouts
      WHERE user_id = $1
      ORDER BY id DESC
      LIMIT 100
    `, [userId]);
    const payouts = payoutRes.rows;

    payouts.forEach(p => {
      ledger.push({
        id: `payout_${p.id}`,
        type: 'debit',
        category: 'Bank / UPI Withdrawal',
        title: `Bank Withdrawal (${p.payout_method})`,
        subtitle: `To: ${p.payout_address} | Fee: ₹${(parseInt(p.service_fee, 10) / 100).toFixed(2)} | Net: ₹${(parseInt(p.net_transfer_amount, 10) / 100).toFixed(2)} [Status: ${p.status}]`,
        amount: paiseToRupees(p.requested_amount),
        raw_amount_paise: parseInt(p.requested_amount, 10),
        service_fee: paiseToRupees(p.service_fee),
        net_transfer: paiseToRupees(p.net_transfer_amount),
        status: p.status,
        is_credit: false,
        created_at: p.created_at
      });
    });

    // Sort newest first
    ledger.sort((a, b) => new Date(b.created_at) - new Date(a.created_at));

    // Get live wallet balance
    const liveUserRes = await db.query('SELECT wallet_balance FROM users WHERE id = $1', [userId]);
    const liveUser = liveUserRes.rows[0];

    res.json({
      success: true,
      count: ledger.length,
      current_wallet_balance: paiseToRupees(liveUser.wallet_balance),
      transactions: ledger
    });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
});

// ============================================================================
// 4. BANK WITHDRAWAL: POST /api/v1/portal/withdraw (Atomic Transaction)
// ============================================================================
router.post('/withdraw', authenticatePortalUser, async (req, res) => {
  if (!isMlmEnabled()) {
    return res.status(403).json({
      success: false,
      code: 'FEATURE_DISABLED',
      message: 'Five-Level MLM System is currently disabled in Settings.'
    });
  }
  const client = await db.getClient();
  try {
    const userId = req.user.id;
    const { amount, upi_id } = req.body;

    if (!amount || isNaN(Number(amount))) {
      return res.status(400).json({ success: false, message: 'Please enter a valid withdrawal amount.' });
    }

    if (!upi_id || !upi_id.trim()) {
      return res.status(400).json({ success: false, message: 'Please enter a valid UPI ID / VPA address.' });
    }

    const requestedPaise = Math.round(Number(amount) * 100);
    const minWithdrawalPaise = 50000; // ₹500.00 min limit
    const serviceFeePaise = 500;       // ₹5.00 fixed service fee

    if (requestedPaise < minWithdrawalPaise) {
      return res.status(400).json({ 
        success: false, 
        message: 'Minimum withdrawal limit is ₹500.00 (50,000 paise).' 
      });
    }

    await client.query('BEGIN');

    // 1. Fetch live user record
    const userRes = await client.query('SELECT id, name, mobile, wallet_balance FROM users WHERE id = $1', [userId]);
    const currentUser = userRes.rows[0];
    if (!currentUser) {
      throw new Error('User not found.');
    }

    const userWallet = parseInt(currentUser.wallet_balance, 10);
    if (userWallet < requestedPaise) {
      throw new Error(`Insufficient wallet balance. You have ₹${(userWallet / 100).toFixed(2)}, but requested ₹${(requestedPaise / 100).toFixed(2)}.`);
    }

    const netTransferPaise = requestedPaise - serviceFeePaise;
    const newWalletBalance = userWallet - requestedPaise;

    // 2. Deduct full requested amount from user wallet
    await client.query('UPDATE users SET wallet_balance = $1 WHERE id = $2', [newWalletBalance, userId]);

    // 3. Insert into payouts table with PENDING status
    const payoutRes = await client.query(`
      INSERT INTO payouts (
        user_id, requested_amount, service_fee, net_transfer_amount,
        payout_method, payout_address, status
      ) VALUES ($1, $2, $3, $4, 'UPI', $5, 'PENDING')
      RETURNING id
    `, [
      userId,
      requestedPaise,
      serviceFeePaise,
      netTransferPaise,
      upi_id.trim()
    ]);

    const payoutId = payoutRes.rows[0].id;

    await client.query('COMMIT');

    const receipt = {
      payoutId,
      user_id: userId,
      customer_name: currentUser.name,
      mobile: currentUser.mobile,
      requested_amount: paiseToRupees(requestedPaise),
      service_fee: paiseToRupees(serviceFeePaise),
      net_transfer_amount: paiseToRupees(netTransferPaise),
      payout_method: 'UPI',
      payout_address: upi_id.trim(),
      status: 'PENDING',
      new_wallet_balance: paiseToRupees(newWalletBalance),
      created_at: new Date().toISOString()
    };

    res.status(201).json({
      success: true,
      message: `Withdrawal request of ₹${receipt.requested_amount.toFixed(2)} placed successfully! Net ₹${receipt.net_transfer_amount.toFixed(2)} will be transferred to ${upi_id.trim()} after admin verification.`,
      payout: receipt
    });
  } catch (error) {
    await client.query('ROLLBACK');
    res.status(400).json({ success: false, message: error.message });
  } finally {
    client.release();
  }
});

// ============================================================================
// 4. NETWORK: GET /api/v1/portal/network
// ============================================================================
router.get('/network', authenticatePortalUser, async (req, res) => {
  if (!isCustomerNetworkEnabled()) {
    return res.status(403).json({
      success: false,
      code: 'FEATURE_DISABLED',
      message: 'Customer Network Features are currently disabled in Settings.'
    });
  }
  try {
    const userId = req.user.id;

    // 1. 5-Generation Uplines Hierarchy
    let uplines = [];
    try {
      const lineage = await getSponsorLineage(db, userId);
      uplines = lineage.map(node => {
        const rule = COMMISSION_RULES.find(r => r.level === node.level);
        return {
          level: node.level,
          title: rule ? rule.title : `Gen ${node.level}`,
          percentage: rule ? rule.percentage : 10,
          user_id: node.user_id,
          name: node.name,
          mobile: node.mobile,
          is_self: node.level === 0
        };
      });
    } catch (e) {
      uplines = [];
    }

    // 2. Direct Downline Team (Users sponsored by this customer)
    const directRes = await db.query(`
      SELECT 
        u.id,
        u.name,
        u.mobile,
        u.wallet_balance,
        u.created_at
      FROM users u
      WHERE u.sponsor_id = $1
      ORDER BY u.id DESC
    `, [userId]);
    const directReferrals = directRes.rows;

    // For each direct referral, calculate team stats & commissions generated for logged-in user
    const downlineTeam = [];
    for (const ref of directReferrals) {
      const subTeamRes = await db.query('SELECT COUNT(*)::int AS count FROM users WHERE sponsor_id = $1', [ref.id]);
      const subTeamCount = subTeamRes.rows[0].count;

      const commEarnedRes = await db.query(`
        SELECT COALESCE(SUM(c.amount), 0)::bigint AS total
        FROM commissions c
        JOIN invoices i ON c.invoice_id = i.id
        WHERE c.user_id = $1 AND i.user_id = $2
      `, [userId, ref.id]);
      const commEarned = commEarnedRes.rows[0].total;

      downlineTeam.push({
        id: ref.id,
        name: ref.name,
        mobile: ref.mobile,
        joined_at: ref.created_at,
        wallet_balance: paiseToRupees(ref.wallet_balance),
        sub_referrals_count: subTeamCount,
        commission_generated_for_you: paiseToRupees(commEarned)
      });
    }

    // 3. Commission Rule Summary
    const rules = [
      { tier: 'Self Cashback', share: '30%', description: 'Earned instantly on your own purchases' },
      { tier: 'Gen 1 Direct Upline', share: '20%', description: 'Earned from your directly sponsored members' },
      { tier: 'Gen 2 Upline', share: '20%', description: 'Earned from 2nd generation downline' },
      { tier: 'Gen 3 Upline', share: '10%', description: 'Earned from 3rd generation downline' },
      { tier: 'Gen 4 Upline', share: '10%', description: 'Earned from 4th generation downline' },
      { tier: 'Gen 5 Upline', share: '10%', description: 'Earned from 5th generation downline' }
    ];

    res.json({
      success: true,
      uplines,
      downline_team: downlineTeam,
      team_summary: {
        direct_referrals_count: directReferrals.length,
        rules
      }
    });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
});

router.resolvePortalSecret = resolvePortalSecret;
router.WEAK_PORTAL_SECRETS = WEAK_PORTAL_SECRETS;
router.PORTAL_SECRET = PORTAL_SECRET;
router.createToken = createToken;

module.exports = router;
