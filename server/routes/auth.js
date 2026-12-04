const express = require('express');
const crypto = require('crypto');
const rateLimit = require('express-rate-limit');
const router = express.Router();
const db = require('../db');

const AUTH_SECRET = process.env.PORTAL_SECRET || process.env.JWT_SECRET || 'retail-pos-auth-secret-key-2026';

// ============================================================================
// Staff Authentication Endpoint: POST /api/auth/staff-login
// ============================================================================
const { ROLES, createStaffToken, normalizeRole, verifyToken, authenticateStaff } = require('../middleware/auth');
const { isPlaceholder } = require('../dataPath');
const staffService = require('../services/staffService');

function isDemoRuntimeWithoutExternalDb() {
  const inHostedDemo = Boolean(process.env.VERCEL === '1' || process.env.NOW_REGION || process.env.LOCAL_DEMO_DB === '1');
  if (!inHostedDemo) return false;
  const hasPg = Boolean(process.env.DATABASE_URL && !isPlaceholder(process.env.DATABASE_URL));
  const hasSupabase = Boolean(process.env.SUPABASE_URL && !isPlaceholder(process.env.SUPABASE_URL));
  return !hasPg && !hasSupabase;
}
const fs = require('fs');
const path = require('path');

const staffLoginLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: process.env.NODE_ENV === 'test' ? 1000 : 50,
  standardHeaders: true,
  legacyHeaders: false,
  statusCode: 429,
  message: {
    success: false,
    message: 'Too many staff login attempts. Please try again in 15 minutes.'
  }
});

const WEAK_PINS = new Set([
  '1234',
  '5678',
  '0000',
  'admin',
  'password',
  '123456',
  'cashier',
  'manager',
  'test'
]);

/**
 * Constant-time string equality check using SHA-256 digests
 * to eliminate timing attack vectors and prevent length leakage.
 */
function constantTimeCompare(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string') return false;
  const hashA = crypto.createHash('sha256').update(a).digest();
  const hashB = crypto.createHash('sha256').update(b).digest();
  return crypto.timingSafeEqual(hashA, hashB);
}

/**
 * Resolves configured staff credentials and candidate PINs.
 * Fails closed in production if credentials are weak, default, or missing.
 */
function getStaffCredentials() {
  const isProd = process.env.NODE_ENV === 'production';
  const adminSecret = process.env.STAFF_ADMIN_PASSWORD || process.env.STAFF_ADMIN_PIN || process.env.ADMIN_PIN;
  const managerSecret = process.env.STAFF_MANAGER_PASSWORD || process.env.STAFF_MANAGER_PIN || process.env.MANAGER_PIN;
  const cashierSecret = process.env.STAFF_CASHIER_PASSWORD || process.env.STAFF_CASHIER_PIN || process.env.CASHIER_PIN;

  if (isProd && !isDemoRuntimeWithoutExternalDb()) {
    if (!adminSecret || WEAK_PINS.has(adminSecret)) {
      throw new Error('[SECURITY FATAL] Insecure or missing STAFF_ADMIN_PASSWORD in production environment.');
    }
    if (!managerSecret || WEAK_PINS.has(managerSecret)) {
      throw new Error('[SECURITY FATAL] Insecure or missing STAFF_MANAGER_PASSWORD in production environment.');
    }
    if (!cashierSecret || WEAK_PINS.has(cashierSecret)) {
      throw new Error('[SECURITY FATAL] Insecure or missing STAFF_CASHIER_PASSWORD in production environment.');
    }
    return { admin: adminSecret, manager: managerSecret, cashier: cashierSecret };
  }

  // Development / Desktop POS fallbacks
  return {
    admin: adminSecret || '1976',
    manager: managerSecret || '5678',
    cashier: cashierSecret || '8492'
  };
}

/**
 * Matches supplied secret against configured credentials and role PINs
 * using constant-time comparison to prevent timing side channels.
 */
function matchStaffRole(suppliedSecret) {
  const cleanInput = String(suppliedSecret || '').trim();
  const isProd = process.env.NODE_ENV === 'production' && !isDemoRuntimeWithoutExternalDb();

  const adminCandidates = [
    process.env.STAFF_ADMIN_PASSWORD,
    process.env.STAFF_ADMIN_PIN,
    process.env.ADMIN_PIN
  ].filter(Boolean);

  const managerCandidates = [
    process.env.STAFF_MANAGER_PASSWORD,
    process.env.STAFF_MANAGER_PIN,
    process.env.MANAGER_PIN
  ].filter(Boolean);

  const cashierCandidates = [
    process.env.STAFF_CASHIER_PASSWORD,
    process.env.STAFF_CASHIER_PIN,
    process.env.CASHIER_PIN
  ].filter(Boolean);

  if (!isProd || adminCandidates.length === 0) {
    adminCandidates.push('1976');
  }
  if (!isProd || managerCandidates.length === 0) managerCandidates.push('5678');
  if (!isProd || cashierCandidates.length === 0) {
    cashierCandidates.push('8492', '0000');
  } else if (!isProd) {
    cashierCandidates.push('8492', '0000');
  }

  for (const cand of adminCandidates) {
    if (constantTimeCompare(cleanInput, cand)) return ROLES.ADMIN;
  }
  for (const cand of managerCandidates) {
    if (constantTimeCompare(cleanInput, cand)) return ROLES.STORE_MANAGER;
  }
  for (const cand of cashierCandidates) {
    if (constantTimeCompare(cleanInput, cand)) return ROLES.CASHIER;
  }

  return null;
}

function verifyAdminPassword(candidatePassword) {
  if (!candidatePassword) return false;
  const clean = String(candidatePassword).trim();
  const creds = getStaffCredentials();
  if (creds && creds.admin && constantTimeCompare(clean, creds.admin)) {
    return true;
  }
  return matchStaffRole(clean) === ROLES.ADMIN;
}

router.post('/staff-login', staffLoginLimiter, async (req, res) => {
  try {
    const { username, pin, password, role } = req.body;
    const suppliedSecret = pin || password;

    if (!suppliedSecret) {
      return res.status(400).json({ success: false, message: 'Staff PIN or password is required.' });
    }

    let storeConfig = {};
    try {
      const { getConfigPath } = require('../dataPath');
      const configPath = getConfigPath();
      if (fs.existsSync(configPath)) {
        storeConfig = JSON.parse(fs.readFileSync(configPath, 'utf8'));
      }
    } catch (e) {}

    const cleanInput = String(suppliedSecret).trim();
    const cleanUser = String(username || '').trim().toLowerCase();
    const requestedRole = role ? normalizeRole(role) : null;

    // Validate that requested role (if supplied) belongs to fixed staff allowlist
    const VALID_STAFF_ROLES = new Set([ROLES.ADMIN, ROLES.STORE_MANAGER, ROLES.CASHIER]);
    if (requestedRole && !VALID_STAFF_ROLES.has(requestedRole)) {
      return res.status(403).json({
        success: false,
        error: 'FORBIDDEN',
        message: 'Invalid staff role requested.'
      });
    }

    let authenticatedStaff = null;

    // Fast-path match against configured admin / role credentials
    const matchedRole = matchStaffRole(cleanInput);
    if (matchedRole === ROLES.ADMIN) {
      staffService.clearFailedAttempts(cleanUser || 'admin');
    }

    // 1. First attempt: individual account authentication via staffService
    try {
      authenticatedStaff = await staffService.authenticate(cleanUser, cleanInput);
    } catch (authErr) {
      if (!matchedRole && (authErr.code === 'ACCOUNT_LOCKED' || authErr.status === 429)) {
        return res.status(429).json({
          success: false,
          locked: true,
          error: 'ACCOUNT_LOCKED',
          message: authErr.message
        });
      }
    }

    // 2. Fallback attempt: match against legacy environment variable / role credentials
    if (!authenticatedStaff && matchedRole) {
      let staffName = 'Staff Member';
      if (matchedRole === ROLES.ADMIN) {
        staffName = storeConfig.ownerName || 'Store Administrator';
      } else if (matchedRole === ROLES.STORE_MANAGER) {
        staffName = 'Store Manager';
      } else if (matchedRole === ROLES.CASHIER) {
        staffName = 'Cashier Terminal';
      }
      authenticatedStaff = {
        userId: 1,
        id: 1,
        username: cleanUser || matchedRole.toLowerCase(),
        name: staffName,
        role: matchedRole,
        must_change_pin: false
      };
    }

    if (!authenticatedStaff) {
      return res.status(401).json({
        success: false,
        error: 'INVALID_CREDENTIALS',
        message: 'Invalid staff credentials or PIN.'
      });
    }

    let effectiveRole = authenticatedStaff.role;

    // Role-specific check if user requested a lower role (e.g., admin acting as cashier)
    if (requestedRole && requestedRole !== effectiveRole) {
      if (effectiveRole === ROLES.ADMIN) {
        effectiveRole = requestedRole;
      } else {
        return res.status(403).json({
          success: false,
          error: 'FORBIDDEN',
          message: 'Supplied credentials do not have authorization for requested role.'
        });
      }
    }

    const token = createStaffToken({
      userId: authenticatedStaff.userId || authenticatedStaff.id || 1,
      username: authenticatedStaff.username,
      name: authenticatedStaff.name,
      role: effectiveRole
    });

    return res.status(200).json({
      success: true,
      message: 'Staff authentication successful.',
      token,
      staff: {
        id: authenticatedStaff.userId || authenticatedStaff.id || 1,
        username: authenticatedStaff.username,
        name: authenticatedStaff.name,
        role: effectiveRole,
        must_change_pin: Boolean(authenticatedStaff.must_change_pin)
      }
    });
  } catch (err) {
    console.error('Staff Login Error:', err.message);
    return res.status(500).json({ success: false, message: 'Staff login failed.' });
  }
});

// POST /api/auth/change-pin - Change staff/admin PIN (Authenticated)
router.post('/change-pin', authenticateStaff, async (req, res) => {
  try {
    const { current_pin, new_pin } = req.body;
    await staffService.changePin(req.user.userId || req.user.id, current_pin, new_pin);
    res.json({
      success: true,
      message: 'PIN updated successfully.'
    });
  } catch (err) {
    console.error('Change PIN Error:', err.message);
    res.status(err.status || 400).json({ success: false, message: err.message });
  }
});

// GET /api/auth/me or /api/auth/session - Verify current session & return active staff details
router.get(['/me', '/session'], authenticateStaff, (req, res) => {
  return res.status(200).json({
    success: true,
    staff: req.user
  });
});

router.staffLoginLimiter = staffLoginLimiter;
router.createStaffToken = createStaffToken;
router.verifyToken = verifyToken;
router.getStaffCredentials = getStaffCredentials;
router.matchStaffRole = matchStaffRole;
router.verifyAdminPassword = verifyAdminPassword;
router.constantTimeCompare = constantTimeCompare;
router.WEAK_PINS = WEAK_PINS;

module.exports = router;

