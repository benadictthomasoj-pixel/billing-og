const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { getFinancialLockPath, getMaintenanceLockPath } = require('./dataPath');

// In-memory registry of active financial operations owned by this process
const activeLocalOperations = new Map();

// Minimum time (in milliseconds) to wait after an external process crashes before assuming its DB connection is fully closed
const DB_CRASH_DRAIN_GRACE_MS = 3000;

// Maximum default TTL for any financial write operation (e.g. 90 seconds)
const DEFAULT_OP_TTL_MS = 90000;

/**
 * Checks if a given OS Process ID is alive.
 */
function isPidAlive(pid) {
  if (!pid || typeof pid !== 'number' || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return false;
  }
}

/**
 * Safely reads the persistent financial locks file.
 */
function readLocksFile() {
  const lockFilePath = getFinancialLockPath();
  if (!fs.existsSync(lockFilePath)) {
    return [];
  }

  try {
    const raw = fs.readFileSync(lockFilePath, 'utf8');
    if (!raw || !raw.trim()) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch (err) {
    console.warn('[FinancialCoordinator] Warning reading lock file:', err.message);
    return [];
  }
}

/**
 * Atomically writes the persistent financial locks file.
 */
function writeLocksFile(locks) {
  const lockFilePath = getFinancialLockPath();
  const tmpPath = `${lockFilePath}.tmp.${process.pid}.${Date.now()}`;

  try {
    fs.writeFileSync(tmpPath, JSON.stringify(locks, null, 2), 'utf8');
    fs.renameSync(tmpPath, lockFilePath);
    return true;
  } catch (err) {
    console.warn('[FinancialCoordinator] Failed to atomically write locks file:', err.message);
    try {
      if (fs.existsSync(tmpPath)) fs.unlinkSync(tmpPath);
    } catch (e) {}
    return false;
  }
}

/**
 * Evaluates whether an entry in the locks file is currently active,
 * taking process liveness, TTL, and post-crash DB drain grace windows into account.
 */
function evaluateLockEntry(entry, now = Date.now()) {
  if (!entry || !entry.id || !entry.pid) {
    return { isActive: false, isStale: true };
  }

  // If owned by current process, cross-reference local in-memory state
  if (entry.pid === process.pid) {
    if (activeLocalOperations.has(entry.id)) {
      return { isActive: true, isStale: false };
    }
    return { isActive: false, isStale: true };
  }

  // If owned by an external process, test OS liveness
  const alive = isPidAlive(entry.pid);
  const startedAt = entry.started_at ? new Date(entry.started_at).getTime() : now;
  const expiresAt = entry.expires_at || (startedAt + DEFAULT_OP_TTL_MS);

  if (alive) {
    // Process is running: active if within TTL
    if (now <= expiresAt) {
      return { isActive: true, isStale: false };
    }
    // Hard expiration if exceeded TTL significantly (process may be hung)
    if (now > expiresAt + 60000) {
      return { isActive: false, isStale: true };
    }
    return { isActive: true, isStale: false };
  }

  // Process is NOT alive (crashed or killed)
  // Ensure we do not immediately declare DB free if the crash happened within DB_CRASH_DRAIN_GRACE_MS
  const timeSinceStart = now - startedAt;
  if (timeSinceStart < DB_CRASH_DRAIN_GRACE_MS) {
    // Database connection may still be timing out or rolling back at the server level
    return { isActive: true, isStale: false, inDrainGrace: true };
  }

  // Grace window passed: DB connection has terminated and rolled back
  return { isActive: false, isStale: true };
}

/**
 * Prunes stale entries from a list of locks.
 */
function pruneLocks(locksList) {
  const now = Date.now();
  const activeLocks = [];

  for (const entry of locksList) {
    const { isActive } = evaluateLockEntry(entry, now);
    if (isActive) {
      activeLocks.push(entry);
    }
  }

  if (activeLocks.length !== locksList.length) {
    writeLocksFile(activeLocks);
  }
  return activeLocks;
}

/**
 * Checks whether the system is currently under a maintenance window.
 */
function isMaintenanceWindowActive() {
  const maintPath = getMaintenanceLockPath();
  if (!fs.existsSync(maintPath)) {
    return false;
  }

  try {
    const raw = fs.readFileSync(maintPath, 'utf8');
    if (!raw || !raw.trim()) return false;
    const data = JSON.parse(raw);

    const now = Date.now();
    const expiresAt = data.expires_at || 0;

    // Check TTL
    if (now > expiresAt) {
      try { fs.unlinkSync(maintPath); } catch (e) {}
      return false;
    }

    // Check process liveness
    if (!isPidAlive(data.pid)) {
      try { fs.unlinkSync(maintPath); } catch (e) {}
      return false;
    }

    return Boolean(data.active);
  } catch (err) {
    return false;
  }
}

/**
 * Enters an updater maintenance window, preventing new financial writes.
 */
function enterMaintenanceWindow(options = {}) {
  // Guard: Cannot enter maintenance if financial operations are active
  if (isFinancialOperationActive()) {
    return {
      success: false,
      reason: 'FINANCIAL_OPERATIONS_ACTIVE',
      message: 'Active cashier billing or payment operations in progress.'
    };
  }

  const maintPath = getMaintenanceLockPath();
  const timeoutMs = options.timeoutMs || 45000;
  const now = Date.now();

  const data = {
    active: true,
    target_version: options.targetVersion || 'unknown',
    pid: process.pid,
    started_at: new Date(now).toISOString(),
    expires_at: now + timeoutMs
  };

  const tmpPath = `${maintPath}.tmp.${process.pid}.${now}`;
  try {
    fs.writeFileSync(tmpPath, JSON.stringify(data, null, 2), 'utf8');
    fs.renameSync(tmpPath, maintPath);
  } catch (err) {
    try { if (fs.existsSync(tmpPath)) fs.unlinkSync(tmpPath); } catch (e) {}
    return { success: false, reason: 'LOCK_WRITE_FAILED', message: err.message };
  }

  // Race guard: verify no financial operation was acquired during write
  if (isFinancialOperationActive()) {
    exitMaintenanceWindow();
    return {
      success: false,
      reason: 'CONCURRENT_OPERATION_RACE',
      message: 'A cashier operation began during maintenance window acquisition.'
    };
  }

  return {
    success: true,
    release: () => exitMaintenanceWindow()
  };
}

/**
 * Exits the updater maintenance window.
 */
function exitMaintenanceWindow() {
  const maintPath = getMaintenanceLockPath();
  try {
    if (fs.existsSync(maintPath)) {
      fs.unlinkSync(maintPath);
    }
    return true;
  } catch (err) {
    return false;
  }
}

/**
 * Acquires a financial operation lock for checkout or Khata collection.
 *
 * @param {'CHECKOUT'|'KHATA_DUES'} operationType
 * @param {string} identifier (e.g. client_txn_id or customerId)
 * @param {object} options
 * @returns {Promise<{acquired: boolean, lockId?: string, release?: Function, message?: string}>}
 */
async function acquireFinancialLock(operationType, identifier, options = {}) {
  // Check if system is in maintenance mode
  if (isMaintenanceWindowActive()) {
    return {
      acquired: false,
      reason: 'MAINTENANCE_ACTIVE',
      message: 'System update in progress. Transaction temporarily paused. Please retry in a few moments.'
    };
  }

  const now = Date.now();
  const ttl = options.timeoutMs || DEFAULT_OP_TTL_MS;
  const lockId = `fin_${now}_${process.pid}_${crypto.randomBytes(4).toString('hex')}`;

  const record = {
    id: lockId,
    type: operationType,
    identifier: String(identifier || 'unidentified'),
    pid: process.pid,
    started_at: new Date(now).toISOString(),
    expires_at: now + ttl
  };

  // Register locally in memory
  activeLocalOperations.set(lockId, record);

  // Synchronize to persistent lock file
  try {
    const existing = readLocksFile();
    const pruned = pruneLocks(existing);
    pruned.push(record);
    writeLocksFile(pruned);
  } catch (err) {
    console.warn('[FinancialCoordinator] Notice writing lock to file:', err.message);
  }

  let released = false;
  const release = async () => {
    if (released) return;
    released = true;
    activeLocalOperations.delete(lockId);

    try {
      const existing = readLocksFile();
      const updated = existing.filter(e => e.id !== lockId);
      writeLocksFile(updated);
    } catch (e) {}
  };

  return {
    acquired: true,
    lockId,
    release
  };
}

/**
 * Checks whether any financial operation is active across all processes or locally.
 */
function isFinancialOperationActive() {
  // 1. Check local in-memory active operations
  if (activeLocalOperations.size > 0) {
    return true;
  }

  // 2. Check legacy in-memory router sets for backward compatibility
  try {
    const billingRouter = require('./routes/billing');
    if (billingRouter.activeCheckoutTxns && billingRouter.activeCheckoutTxns.size > 0) {
      return true;
    }
  } catch (e) {}

  try {
    const customersRouter = require('./routes/customers');
    if (customersRouter.activeCustomerDuesLocks && customersRouter.activeCustomerDuesLocks.size > 0) {
      return true;
    }
  } catch (e) {}

  // 3. Check persistent cross-process lock file
  try {
    const existing = readLocksFile();
    const pruned = pruneLocks(existing);
    if (pruned.length > 0) {
      return true;
    }
  } catch (e) {}

  return false;
}

module.exports = {
  isPidAlive,
  acquireFinancialLock,
  isFinancialOperationActive,
  isMaintenanceWindowActive,
  enterMaintenanceWindow,
  exitMaintenanceWindow,
  readLocksFile,
  pruneLocks,
  activeLocalOperations
};
