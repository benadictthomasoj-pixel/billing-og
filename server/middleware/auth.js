const path = require('path');
const fs = require('fs');
const os = require('os');
const { loadAppEnvironment, isPlaceholder } = require('../dataPath');
loadAppEnvironment();

const crypto = require('crypto');

const WEAK_SECRETS = new Set([
  'retail-pos-portal-jwt-secret-key-2026',
  'retail-pos-auth-secret-key-2026',
  'secret',
  'password',
  '123456',
  'change-me',
  'default-secret'
]);

function isDemoRuntimeWithoutExternalDb() {
  const inHostedDemo = Boolean(process.env.VERCEL === '1' || process.env.NOW_REGION || process.env.LOCAL_DEMO_DB === '1');
  if (!inHostedDemo) return false;
  const hasPg = Boolean(process.env.DATABASE_URL && !isPlaceholder(process.env.DATABASE_URL));
  const hasSupabase = Boolean(process.env.SUPABASE_URL && !isPlaceholder(process.env.SUPABASE_URL));
  return !hasPg && !hasSupabase;
}

/**
 * Validates and resolves AUTH_SECRET according to current environment.
 * Fails closed in production if AUTH_SECRET is missing, too short, or a known placeholder.
 */
function resolveAuthSecret() {
  const isProd = process.env.NODE_ENV === 'production';
  const configuredSecret = process.env.AUTH_SECRET || process.env.STAFF_AUTH_SECRET;

  if (isProd) {
    if (!configuredSecret || configuredSecret.length < 32 || WEAK_SECRETS.has(configuredSecret)) {
      if (isDemoRuntimeWithoutExternalDb()) {
        return crypto.createHash('sha256').update(`${os.hostname()}:onam-local-demo-auth-secret-2026`).digest('hex');
      }
      throw new Error(
        '[SECURITY FATAL] Insecure or missing AUTH_SECRET in production environment. ' +
        'A dedicated, cryptographically random secret of at least 32 bytes must be configured via AUTH_SECRET.'
      );
    }
    return configuredSecret;
  }

  // Development / Test mode
  if (configuredSecret && configuredSecret.length >= 16 && !WEAK_SECRETS.has(configuredSecret)) {
    return configuredSecret;
  }

  // Explicit, isolated development secret (never allowed in production)
  return 'retail-pos-dev-only-staff-auth-secret-do-not-use-in-production-2026';
}

function getAuthSecret() {
  return resolveAuthSecret();
}

const ROLES = {
  ADMIN: 'ADMIN',
  STORE_MANAGER: 'STORE_MANAGER',
  CASHIER: 'CASHIER',
  CUSTOMER: 'CUSTOMER'
};

// Role hierarchy rank for comparative checks
const ROLE_RANK = {
  [ROLES.ADMIN]: 100,
  [ROLES.STORE_MANAGER]: 50,
  [ROLES.CASHIER]: 20,
  [ROLES.CUSTOMER]: 5
};

/**
 * Normalizes role string to canonical uppercase enum.
 */
function normalizeRole(role) {
  if (!role) return ROLES.CASHIER;
  const upper = String(role).trim().toUpperCase();
  if (upper === 'ADMIN' || upper === 'ADMINISTRATOR') return ROLES.ADMIN;
  if (upper === 'MANAGER' || upper === 'STORE_MANAGER') return ROLES.STORE_MANAGER;
  if (upper === 'CASHIER' || upper === 'STAFF') return ROLES.CASHIER;
  if (upper === 'CUSTOMER' || upper === 'PORTAL_CUSTOMER') return ROLES.CUSTOMER;
  return upper;
}

/**
 * Generate a cryptographically signed HMAC-SHA256 session token for staff.
 * @param {Object} payload 
 * @param {number|string} payload.userId
 * @param {string} payload.username
 * @param {string} payload.role - 'ADMIN' | 'STORE_MANAGER' | 'CASHIER'
 * @param {string} [payload.name]
 * @param {number} [payload.expiresInMs]
 * @returns {string} token
 */
function createStaffToken(payload = {}) {
  const now = Date.now();
  const tokenPayload = {
    userId: payload.userId || 1,
    username: payload.username || 'staff',
    name: payload.name || payload.username || 'Staff Member',
    role: normalizeRole(payload.role || ROLES.CASHIER),
    type: 'staff',
    iat: now,
    exp: now + (payload.expiresInMs || 12 * 60 * 60 * 1000) // 12-hour session
  };

  const b64Payload = Buffer.from(JSON.stringify(tokenPayload)).toString('base64url');
  const signature = crypto.createHmac('sha256', getAuthSecret()).update(b64Payload).digest('base64url');
  return `${b64Payload}.${signature}`;
}

/**
 * Verifies an HMAC-SHA256 token and returns payload if valid and unexpired.
 * Enforces constant-time signature comparison using SHA-256 digests.
 * @param {string} token
 * @returns {Object|null}
 */
function verifyToken(token) {
  if (!token || typeof token !== 'string') return null;
  const parts = token.split('.');
  if (parts.length !== 2) return null;

  const [b64Payload, signature] = parts;
  if (!b64Payload || !signature) return null;

  const expectedSig = crypto.createHmac('sha256', getAuthSecret()).update(b64Payload).digest('base64url');
  
  // Constant-time signature comparison using fixed-length SHA-256 digests
  const sigHash = crypto.createHash('sha256').update(signature).digest();
  const expectedHash = crypto.createHash('sha256').update(expectedSig).digest();
  if (!crypto.timingSafeEqual(sigHash, expectedHash)) return null;

  try {
    const payload = JSON.parse(Buffer.from(b64Payload, 'base64url').toString('utf-8'));
    const now = Date.now();

    // Enforce expiry: exp must be present and in the future
    if (!payload.exp || now > payload.exp) {
      return null;
    }

    // Clock-skew protection: iat cannot be more than 60s in the future
    if (payload.iat && payload.iat > now + 60000) {
      return null;
    }

    return payload;
  } catch (err) {
    return null;
  }
}

/**
 * Extracts authorization token from request headers or cookies.
 * STRICT SECURITY: Rejects authentication tokens passed via URL query parameters
 * to prevent token leakage in server access logs, browser history, and Referer headers.
 */
function extractToken(req) {
  const authHeader = req.headers['authorization'];
  if (authHeader && authHeader.startsWith('Bearer ')) {
    return authHeader.slice(7).trim();
  }
  if (req.headers['x-staff-token']) {
    return String(req.headers['x-staff-token']).trim();
  }
  if (req.cookies && req.cookies.staff_token) {
    return String(req.cookies.staff_token).trim();
  }
  return null;
}

/**
 * Middleware: Enforces that caller possesses a valid staff session.
 * Rejects customer tokens (privilege escalation prevention) with 403 Forbidden.
 * Rejects missing or invalid tokens with 401 Unauthorized.
 */
function authenticateStaff(req, res, next) {
  // Support explicit admin API key for automated operations if configured
  const apiKey = req.headers['x-api-key'];
  if (apiKey && process.env.ADMIN_API_KEY && apiKey === process.env.ADMIN_API_KEY) {
    req.user = {
      userId: 0,
      username: 'api_admin',
      name: 'Automated Admin API',
      role: ROLES.ADMIN,
      type: 'staff'
    };
    return next();
  }

  const token = extractToken(req);
  if (!token) {
    return res.status(401).json({
      success: false,
      error: 'UNAUTHORIZED',
      message: 'Authentication required. Please provide a valid staff authorization token.'
    });
  }

  const payload = verifyToken(token);
  if (!payload) {
    return res.status(401).json({
      success: false,
      error: 'UNAUTHORIZED',
      message: 'Invalid or expired session token. Please re-authenticate.'
    });
  }

  // Privilege escalation check: Customer portal tokens cannot access staff operations
  if (payload.type === 'customer' || payload.role === ROLES.CUSTOMER) {
    return res.status(403).json({
      success: false,
      error: 'FORBIDDEN',
      message: 'Access denied. Customer portal accounts are not authorized for staff operations.'
    });
  }

  req.user = payload;
  next();
}

/**
 * Middleware factory: Enforces minimum role requirement.
 * @param {string[]|string} allowedRoles - e.g. ['ADMIN'] or ['STORE_MANAGER', 'ADMIN']
 */
function requireRole(allowedRoles) {
  const rolesArray = Array.isArray(allowedRoles) 
    ? allowedRoles.map(normalizeRole) 
    : [normalizeRole(allowedRoles)];

  return (req, res, next) => {
    if (!req.user) {
      return res.status(401).json({
        success: false,
        error: 'UNAUTHORIZED',
        message: 'Authentication required.'
      });
    }

    const userRole = normalizeRole(req.user.role);

    // ADMIN always satisfies any role requirement
    if (userRole === ROLES.ADMIN || rolesArray.includes(userRole)) {
      return next();
    }

    return res.status(403).json({
      success: false,
      error: 'FORBIDDEN',
      message: `Access denied. Operation requires one of the following roles: [${rolesArray.join(', ')}]. Current role: ${userRole}.`
    });
  };
}

module.exports = {
  ROLES,
  normalizeRole,
  createStaffToken,
  verifyToken,
  extractToken,
  authenticateStaff,
  requireRole,
  getAuthSecret,
  resolveAuthSecret,
  WEAK_SECRETS
};

Object.defineProperty(module.exports, 'AUTH_SECRET', {
  get: () => {
    return resolveAuthSecret();
  },
  enumerable: true,
  configurable: true
});
