const fs = require('fs');
const path = require('path');
const { getJournalPath } = require('./dataPath');

/**
 * Valid Update Lifecycle States
 */
const UPDATE_STATES = [
  'IDLE',
  'DISCOVERED',
  'CHECKING',
  'UP_TO_DATE',
  'UPDATE_AVAILABLE',
  'DOWNLOADING',
  'DOWNLOADED',
  'VERIFYING',
  'VERIFIED',
  'STAGED',
  'PRECHECKED',
  'BACKUP_VERIFIED',
  'MIGRATION_PREPARED',
  'MIGRATING',
  'MIGRATED',
  'MIGRATION_VALIDATED',
  'DRAINING',
  'ACTIVATING',
  'ACTIVATED',
  'HEALTH_CHECKED',
  'PREPARING',
  'WAITING_FOR_OPERATIONS',
  'MAINTENANCE_LOCKED',
  'INSTALLING',
  'RESTART_REQUIRED',
  'COMPLETED',
  'FAILED',
  'RECOVERY_REQUIRED',
  'ROLLED_BACK',
  'ABORTED'
];

/**
 * Returns currently installed version from package.json
 */
function getAppVersion() {
  try {
    const pkg = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'package.json'), 'utf8'));
    return pkg.version || '1.0.0';
  } catch (e) {
    return '1.0.0';
  }
}

/**
 * Sanitizes strings, removing credentials, tokens, DB URLs, and secrets
 */
function sanitizeDetails(data) {
  if (!data) return null;
  let str = '';
  if (typeof data !== 'string') {
    try {
      str = JSON.stringify(data);
    } catch (e) {
      str = String(data);
    }
  } else {
    str = data;
  }

  return str
    .replace(/postgres(?:ql)?:\/\/[^\s"'<>]+/gi, 'postgres://[REDACTED_DB_CREDENTIALS]')
    .replace(/(?:password|token|secret|key|authorization|bearer)\s*[:=]\s*[^\s,;]+/gi, '$1=[REDACTED]')
    .replace(/ghp_[A-Za-z0-9]+/g, 'ghp_[REDACTED]')
    .replace(/github_pat_[A-Za-z0-9_]+/g, 'github_pat_[REDACTED]');
}

/**
 * Generates initial default journal structure
 */
function getInitialJournal() {
  return {
    schema_version: 1,
    current_state: 'IDLE',
    previous_state: null,
    current_version: getAppVersion(),
    target_version: null,
    last_completed_operation: 'INITIALIZED',
    last_transition_time: new Date().toISOString(),
    error_details: null,
    is_corrupted: false,
    history: []
  };
}

/**
 * Reads the persistent update journal.
 * Handles corrupt or malformed files safely without destructive recovery.
 */
function readJournal() {
  const journalPath = getJournalPath();

  if (!fs.existsSync(journalPath)) {
    return getInitialJournal();
  }

  try {
    const raw = fs.readFileSync(journalPath, 'utf8');
    if (!raw || !raw.trim()) {
      return getInitialJournal();
    }

    const data = JSON.parse(raw);
    if (!data || typeof data !== 'object' || !data.current_state) {
      throw new Error('Journal is missing required current_state field');
    }

    return data;
  } catch (err) {
    console.warn('[UpdateJournal] Warning: Detected corrupt journal file. Retaining backup and failing safely:', err.message);

    // Preserve the corrupt file for diagnostics rather than destroying it
    try {
      const corruptBackup = `${journalPath}.corrupt.${Date.now()}`;
      fs.copyFileSync(journalPath, corruptBackup);
    } catch (e) {}

    // Return a safe non-destructive fallback state
    return {
      schema_version: 1,
      current_state: 'IDLE',
      previous_state: null,
      current_version: getAppVersion(),
      target_version: null,
      last_completed_operation: 'RECOVERED_FROM_CORRUPT_JOURNAL',
      last_transition_time: new Date().toISOString(),
      error_details: sanitizeDetails(`Previous journal unparseable: ${err.message}`),
      is_corrupted: true,
      history: []
    };
  }
}

/**
 * Writes the update journal atomically using write-to-temp + rename.
 */
function writeJournalAtomic(journal) {
  const journalPath = getJournalPath();
  const tmpPath = `${journalPath}.tmp.${process.pid}.${Date.now()}`;

  try {
    const jsonStr = JSON.stringify(journal, null, 2);
    fs.writeFileSync(tmpPath, jsonStr, 'utf8');
    fs.renameSync(tmpPath, journalPath);
    return true;
  } catch (err) {
    console.error('[UpdateJournal] Failed to write journal atomically:', err.message);
    try {
      if (fs.existsSync(tmpPath)) {
        fs.unlinkSync(tmpPath);
      }
    } catch (e) {}
    return false;
  }
}

/**
 * Records an update lifecycle transition in the journal.
 *
 * @param {string} newState One of UPDATE_STATES
 * @param {object} options Transition details
 * @returns {object} Updated journal
 */
function recordTransition(newState, options = {}) {
  const state = UPDATE_STATES.includes(newState) ? newState : 'FAILED';
  const current = readJournal();

  const previousState = current.current_state;
  const currentVersion = options.current_version || current.current_version || getAppVersion();
  const targetVersion = options.target_version !== undefined ? options.target_version : current.target_version;
  const operation = options.operation || `TRANSITION_TO_${state}`;
  const timestamp = new Date().toISOString();
  const errorDetails = options.error_details ? sanitizeDetails(options.error_details) : null;

  const transitionRecord = {
    from: previousState,
    to: state,
    operation,
    timestamp,
    error: errorDetails
  };

  const history = Array.isArray(current.history) ? current.history : [];
  history.unshift(transitionRecord);

  const updatedJournal = {
    schema_version: 1,
    current_state: state,
    previous_state: previousState,
    current_version: currentVersion,
    target_version: targetVersion,
    last_completed_operation: operation,
    last_transition_time: timestamp,
    error_details: errorDetails,
    is_corrupted: false,
    history: history.slice(0, 50)
  };

  writeJournalAtomic(updatedJournal);
  return updatedJournal;
}

module.exports = {
  UPDATE_STATES,
  getAppVersion,
  sanitizeDetails,
  readJournal,
  recordTransition
};

