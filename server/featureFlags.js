/**
 * Centralized Feature-Flag Service for ONAM
 * 
 * Manages runtime controls for:
 * 1. Five-Level System (MLM_FEATURE_ENABLED) - Default: false
 * 2. Customer Network Features (CUSTOMER_NETWORK_ENABLED) - Default: false
 * 
 * Storage:
 * Persistently stored in config.json via server/dataPath.js (getConfigPath).
 * 
 * Dependency Rule:
 * The Five-Level System depends on Customer Network Features.
 * - MLM_FEATURE_ENABLED cannot be enabled unless CUSTOMER_NETWORK_ENABLED is true.
 * - CUSTOMER_NETWORK_ENABLED cannot be disabled while MLM_FEATURE_ENABLED is true.
 */

const fs = require('fs');
const path = require('path');
const { getConfigPath, getLogsDir } = require('./dataPath');
const { ROLES } = require('./middleware/auth');

const DEFAULT_SETTINGS = Object.freeze({
  MLM_FEATURE_ENABLED: false,
  CUSTOMER_NETWORK_ENABLED: false
});

let cachedSettings = null;
let lastReadTime = 0;
const CACHE_TTL_MS = 1000;

/**
 * Safely reads the persistent store configuration.
 */
function readConfigFile() {
  const configPath = getConfigPath();
  try {
    if (fs.existsSync(configPath)) {
      const raw = fs.readFileSync(configPath, 'utf8');
      if (raw && raw.trim()) {
        return JSON.parse(raw);
      }
    }
  } catch (err) {
    console.warn('[FeatureFlags] Warning reading config.json:', err.message);
  }
  return null;
}

/**
 * Safely writes configuration to disk with atomic replacement.
 */
function writeConfigFile(config) {
  const configPath = getConfigPath();
  const dir = path.dirname(configPath);
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }

  const tmpPath = `${configPath}.tmp.${process.pid}.${Date.now()}`;
  fs.writeFileSync(tmpPath, JSON.stringify(config, null, 2), 'utf8');
  fs.renameSync(tmpPath, configPath);
}

/**
 * Appends an audit event to the persistent feature flag audit log.
 */
function logAudit(entry) {
  try {
    const logsDir = getLogsDir();
    if (!fs.existsSync(logsDir)) {
      fs.mkdirSync(logsDir, { recursive: true });
    }
    const auditPath = path.join(logsDir, 'customise_audit.log');
    const logLine = JSON.stringify({
      timestamp: new Date().toISOString(),
      ...entry
    }) + '\n';
    fs.appendFileSync(auditPath, logLine, 'utf8');
  } catch (err) {
    console.warn('[FeatureFlags] Warning appending to audit log:', err.message);
  }
}

/**
 * Normalizes boolean inputs safely.
 */
function toBoolean(val, fallback = false) {
  if (typeof val === 'boolean') return val;
  if (typeof val === 'string') {
    const clean = val.trim().toLowerCase();
    if (clean === 'true' || clean === '1' || clean === 'on') return true;
    if (clean === 'false' || clean === '0' || clean === 'off') return false;
  }
  if (typeof val === 'number') return val === 1;
  return fallback;
}

/**
 * Retrieves the current Customise feature settings.
 * Authoritative backend truth with fallback to safe disabled state.
 */
function getCustomiseSettings() {
  const now = Date.now();
  if (cachedSettings && (now - lastReadTime < CACHE_TTL_MS)) {
    return { ...cachedSettings };
  }

  const config = readConfigFile() || {};
  const customiseBlock = config.customise || config.features || {};

  // Check if explicit environment variables override in dev/test, otherwise use persisted config
  const mlmEnv = process.env.MLM_FEATURE_ENABLED !== undefined ? toBoolean(process.env.MLM_FEATURE_ENABLED, false) : undefined;
  const netEnv = process.env.CUSTOMER_NETWORK_ENABLED !== undefined ? toBoolean(process.env.CUSTOMER_NETWORK_ENABLED, false) : undefined;

  const mlmEnabled = mlmEnv !== undefined ? mlmEnv : toBoolean(customiseBlock.MLM_FEATURE_ENABLED, DEFAULT_SETTINGS.MLM_FEATURE_ENABLED);
  const netEnabled = netEnv !== undefined ? netEnv : toBoolean(customiseBlock.CUSTOMER_NETWORK_ENABLED, DEFAULT_SETTINGS.CUSTOMER_NETWORK_ENABLED);

  // Enforce authoritative dependency invariant: MLM can never be true if Customer Network is false
  const effectiveMlm = mlmEnabled && netEnabled;

  cachedSettings = {
    MLM_FEATURE_ENABLED: effectiveMlm,
    CUSTOMER_NETWORK_ENABLED: netEnabled,
    updatedAt: customiseBlock.updatedAt || config.updatedAt || new Date().toISOString()
  };
  lastReadTime = now;

  return { ...cachedSettings };
}

/**
 * Checks if the Five-Level MLM System is currently active and authorized.
 * Strict check: Requires BOTH MLM_FEATURE_ENABLED AND CUSTOMER_NETWORK_ENABLED to be true.
 */
function isMlmEnabled() {
  const settings = getCustomiseSettings();
  return Boolean(settings.MLM_FEATURE_ENABLED && settings.CUSTOMER_NETWORK_ENABLED);
}

/**
 * Checks if Customer Network features are currently active and authorized.
 */
function isCustomerNetworkEnabled() {
  const settings = getCustomiseSettings();
  return Boolean(settings.CUSTOMER_NETWORK_ENABLED);
}

/**
 * Atomically updates Customise feature settings.
 * Enforces Administrator authorization, dependency rules, and audit logging.
 */
async function updateCustomiseSettings(newSettings, user) {
  const previousSettings = getCustomiseSettings();

  // 1. Authorize: strictly require ADMIN role
  const role = user?.role || (typeof user === 'string' ? user : null);
  if (role !== ROLES.ADMIN && role !== 'ADMIN' && role !== 'ADMINISTRATOR') {
    const errorMsg = 'Unauthorized: Only Store Administrator can modify Customise feature controls.';
    logAudit({
      user: user?.name || user?.username || 'UNKNOWN',
      role: role || 'NONE',
      action: 'UPDATE_CUSTOMISE',
      previous: previousSettings,
      attempted: newSettings,
      success: false,
      error: errorMsg
    });
    const err = new Error(errorMsg);
    err.status = 403;
    err.code = 'UNAUTHORIZED';
    throw err;
  }

  // 2. Parse candidate values
  const candidateNet = newSettings.CUSTOMER_NETWORK_ENABLED !== undefined
    ? toBoolean(newSettings.CUSTOMER_NETWORK_ENABLED, previousSettings.CUSTOMER_NETWORK_ENABLED)
    : previousSettings.CUSTOMER_NETWORK_ENABLED;

  const candidateMlm = newSettings.MLM_FEATURE_ENABLED !== undefined
    ? toBoolean(newSettings.MLM_FEATURE_ENABLED, previousSettings.MLM_FEATURE_ENABLED)
    : previousSettings.MLM_FEATURE_ENABLED;

  // 3. Enforce Dependency Invariants:
  // Rule B: When owner attempts to disable Customer Network while Five-Level System is ON,
  // require owner to disable Five-Level System first.
  if (previousSettings.MLM_FEATURE_ENABLED === true && candidateNet === false && candidateMlm !== false) {
    const errorMsg = 'The Five-Level System depends on Customer Network Features. Please disable the Five-Level System first.';
    logAudit({
      user: user?.name || user?.username || 'ADMIN',
      role,
      action: 'UPDATE_CUSTOMISE',
      previous: previousSettings,
      attempted: { MLM_FEATURE_ENABLED: candidateMlm, CUSTOMER_NETWORK_ENABLED: candidateNet },
      success: false,
      error: errorMsg
    });
    const err = new Error(errorMsg);
    err.status = 400;
    err.code = 'DEPENDENCY_ERROR';
    err.requiresMlmDisableFirst = true;
    throw err;
  }

  // Rule A: Five-Level System must not be enabled unless Customer Network Features are also enabled.
  if (candidateMlm === true && candidateNet === false) {
    const errorMsg = 'Customer Network Features must be enabled before activating the Five-Level System.';
    logAudit({
      user: user?.name || user?.username || 'ADMIN',
      role,
      action: 'UPDATE_CUSTOMISE',
      previous: previousSettings,
      attempted: { MLM_FEATURE_ENABLED: candidateMlm, CUSTOMER_NETWORK_ENABLED: candidateNet },
      success: false,
      error: errorMsg
    });
    const err = new Error(errorMsg);
    err.status = 400;
    err.code = 'DEPENDENCY_ERROR';
    err.requiresCustomerNetwork = true;
    throw err;
  }

  // 4. Safe deactivation guard: Check for active in-flight financial operations if disabling MLM
  if (previousSettings.MLM_FEATURE_ENABLED && !candidateMlm) {
    try {
      const financialCoordinator = require('./financialCoordinator');
      if (typeof financialCoordinator.isFinancialOperationActive === 'function' && financialCoordinator.isFinancialOperationActive()) {
        console.log('[FeatureFlags] Notice: Active financial operation in progress during MLM deactivation; completing transaction safely.');
      }
    } catch (_) {}
  }

  // 5. Persist to config.json
  const config = readConfigFile() || {};
  const timestamp = new Date().toISOString();

  const updatedCustomise = {
    MLM_FEATURE_ENABLED: candidateMlm,
    CUSTOMER_NETWORK_ENABLED: candidateNet,
    updatedAt: timestamp,
    updatedBy: user?.name || user?.username || 'Administrator'
  };

  config.customise = updatedCustomise;
  config.updatedAt = timestamp;

  writeConfigFile(config);

  // Invalidate cache immediately
  cachedSettings = {
    MLM_FEATURE_ENABLED: candidateMlm,
    CUSTOMER_NETWORK_ENABLED: candidateNet,
    updatedAt: timestamp
  };
  lastReadTime = Date.now();

  // 6. Record successful audit event
  logAudit({
    user: user?.name || user?.username || 'Administrator',
    role,
    action: 'UPDATE_CUSTOMISE',
    previous: previousSettings,
    new: cachedSettings,
    success: true
  });

  console.log(`✅ [FeatureFlags] Customise settings updated by ${user?.name || 'Admin'}: MLM=${candidateMlm}, Network=${candidateNet}`);

  return { ...cachedSettings };
}

/**
 * Express Middleware: Guard routes that strictly require Five-Level MLM System.
 */
function requireMlmEnabled(req, res, next) {
  if (!isMlmEnabled()) {
    return res.status(403).json({
      success: false,
      code: 'FEATURE_DISABLED',
      error: 'Five-Level MLM System is currently disabled in Settings.',
      message: 'Five-Level MLM System is currently disabled in Settings.'
    });
  }
  next();
}

/**
 * Express Middleware: Guard routes that strictly require Customer Network Features.
 */
function requireCustomerNetworkEnabled(req, res, next) {
  if (!isCustomerNetworkEnabled()) {
    return res.status(403).json({
      success: false,
      code: 'FEATURE_DISABLED',
      error: 'Customer Network Features are currently disabled in Settings.',
      message: 'Customer Network Features are currently disabled in Settings.'
    });
  }
  next();
}

/**
 * Resets cached settings (useful for tests).
 */
function resetCache() {
  cachedSettings = null;
  lastReadTime = 0;
}

module.exports = {
  DEFAULT_SETTINGS,
  getCustomiseSettings,
  isMlmEnabled,
  isCustomerNetworkEnabled,
  updateCustomiseSettings,
  requireMlmEnabled,
  requireCustomerNetworkEnabled,
  logAudit,
  resetCache
};
