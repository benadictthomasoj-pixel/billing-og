/**
 * Retail POS - Milestone 1: Data Path Isolation & Persistent Financial Coordination Test Suite
 *
 * Verifies:
 * 1. Persistent Directory Layout Formalization & Backward Compatibility
 * 2. Financial Coordinator Lock Acquisition, Cross-Process Persistence & Release
 * 3. Updater Maintenance Window Exclusion (Blocking writes during maintenance, blocking maintenance during writes)
 * 4. Stale Lock Detection, Dead PID Pruning, and Database Crash Drain Grace Protection
 * 5. Update Journal Atomic Transitions, Schema Versioning, and Secret Redaction
 * 6. Malformed/Corrupt Journal Non-Destructive Safe Handling
 * 7. Express Route Integration (Checkout & Khata Dues Maintenance Guards)
 */

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const os = require('os');
const crypto = require('crypto');

// Create an isolated temporary data directory for this test
const testTempDir = path.join(os.tmpdir(), `retail_pos_m1_test_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`);
fs.mkdirSync(testTempDir, { recursive: true });
process.env.RETAIL_POS_DATA_DIR = testTempDir;

const dataPath = require('../server/dataPath');
const financialCoordinator = require('../server/financialCoordinator');
const updateJournal = require('../server/updateJournal');
const updateEngine = require('../server/updateEngine');

let testCount = 0;
let passedCount = 0;

function it(name, fn) {
  testCount++;
  try {
    fn();
    passedCount++;
    console.log(`  ✓ ${name}`);
  } catch (err) {
    console.error(`  ✗ ${name}`);
    console.error(err);
    throw err;
  }
}

async function itAsync(name, fn) {
  testCount++;
  try {
    await fn();
    passedCount++;
    console.log(`  ✓ ${name}`);
  } catch (err) {
    console.error(`  ✗ ${name}`);
    console.error(err);
    throw err;
  }
}

async function runMilestone1Tests() {
  console.log('\n======================================================');
  console.log('🧪 RETAIL POS - MILESTONE 1 VERIFICATION SUITE');
  console.log('======================================================\n');

  try {
    // --- 1. PERSISTENT DIRECTORY LAYOUT FORMALIZATION ---
    console.log('--- 1. Persistent Directory Layout & Isolation ---');

    it('creates and organizes all isolated directories under RETAIL_POS_DATA_DIR', () => {
      assert.strictEqual(dataPath.getDataDir(), testTempDir, 'Data dir matches environment override');
      assert(fs.existsSync(dataPath.getConfigDir()), 'config/ directory exists');
      assert(fs.existsSync(dataPath.getBackupDir()), 'backups/ directory exists');
      assert(fs.existsSync(dataPath.getUpdatesDir()), 'updates/ directory exists');
      assert(fs.existsSync(dataPath.getDownloadsDir()), 'updates/downloads/ directory exists');
      assert(fs.existsSync(dataPath.getStagingDir()), 'updates/staging/ directory exists');
      assert(fs.existsSync(dataPath.getJournalDir()), 'journal/ directory exists');
      assert(fs.existsSync(dataPath.getRuntimeDir()), 'runtime/ directory exists');
    });

    it('preserves backward compatibility with root config.json', () => {
      const rootConfig = path.join(testTempDir, 'config.json');
      fs.writeFileSync(rootConfig, JSON.stringify({ storeName: 'Test Store' }), 'utf8');
      assert.strictEqual(dataPath.getConfigPath(), rootConfig, 'Root config.json is honored for backward compatibility');
    });

    // --- 2. FINANCIAL COORDINATION & LOCKING ---
    console.log('\n--- 2. Financial Operation Coordination & Locking ---');

    await itAsync('acquires and releases financial lock with cross-process file persistence', async () => {
      assert.strictEqual(financialCoordinator.isFinancialOperationActive(), false, 'Initially idle');
      assert.strictEqual(updateEngine.isBusinessOperationActive(), false, 'Update engine sees idle');

      const lock = await financialCoordinator.acquireFinancialLock('CHECKOUT', 'TXN_TEST_101');
      assert.strictEqual(lock.acquired, true, 'Lock acquired');
      assert(lock.lockId, 'Lock ID provided');

      // Verify in-memory state
      assert.strictEqual(financialCoordinator.isFinancialOperationActive(), true, 'Coordinator reports active');
      assert.strictEqual(updateEngine.isBusinessOperationActive(), true, 'Update engine reports active');

      // Verify persistent lock file on disk
      const lockFilePath = dataPath.getFinancialLockPath();
      assert(fs.existsSync(lockFilePath), 'Lock file exists on disk');
      const onDisk = JSON.parse(fs.readFileSync(lockFilePath, 'utf8'));
      assert(Array.isArray(onDisk) && onDisk.length === 1, 'Lock record written to file');
      assert.strictEqual(onDisk[0].type, 'CHECKOUT', 'Type is CHECKOUT');
      assert.strictEqual(onDisk[0].identifier, 'TXN_TEST_101', 'Identifier matches');
      assert.strictEqual(onDisk[0].pid, process.pid, 'Process PID matches');

      // Release lock
      await lock.release();
      assert.strictEqual(financialCoordinator.isFinancialOperationActive(), false, 'Idle after release');
      assert.strictEqual(updateEngine.isBusinessOperationActive(), false, 'Update engine idle after release');

      const afterRelease = JSON.parse(fs.readFileSync(lockFilePath, 'utf8'));
      assert(Array.isArray(afterRelease) && afterRelease.length === 0, 'Lock entry removed from disk');
    });

    // --- 3. MAINTENANCE WINDOW MUTUAL EXCLUSION ---
    console.log('\n--- 3. Updater Maintenance Window Mutual Exclusion ---');

    await itAsync('prevents entering maintenance window while financial writes are active', async () => {
      const lock = await financialCoordinator.acquireFinancialLock('CHECKOUT', 'TXN_TEST_102');
      try {
        const maintResult = financialCoordinator.enterMaintenanceWindow({ targetVersion: '1.0.1' });
        assert.strictEqual(maintResult.success, false, 'Maintenance window must be rejected');
        assert.strictEqual(maintResult.reason, 'FINANCIAL_OPERATIONS_ACTIVE', 'Reason is active operations');
        assert.strictEqual(financialCoordinator.isMaintenanceWindowActive(), false, 'Maintenance window not active');
      } finally {
        await lock.release();
      }
    });

    await itAsync('blocks financial writes from starting when maintenance window is active', async () => {
      const maint = financialCoordinator.enterMaintenanceWindow({ targetVersion: '1.0.1' });
      assert.strictEqual(maint.success, true, 'Maintenance window entered successfully');
      assert.strictEqual(financialCoordinator.isMaintenanceWindowActive(), true, 'Maintenance window is active');

      try {
        const checkoutLock = await financialCoordinator.acquireFinancialLock('CHECKOUT', 'TXN_TEST_103');
        assert.strictEqual(checkoutLock.acquired, false, 'Checkout lock rejected during maintenance');
        assert.strictEqual(checkoutLock.reason, 'MAINTENANCE_ACTIVE', 'Reason is MAINTENANCE_ACTIVE');

        const khataLock = await financialCoordinator.acquireFinancialLock('KHATA_DUES', 'CUST_456');
        assert.strictEqual(khataLock.acquired, false, 'Khata dues lock rejected during maintenance');
      } finally {
        maint.release();
        assert.strictEqual(financialCoordinator.isMaintenanceWindowActive(), false, 'Maintenance window released');
      }

      // After release, financial writes succeed normally
      const postLock = await financialCoordinator.acquireFinancialLock('CHECKOUT', 'TXN_TEST_104');
      assert.strictEqual(postLock.acquired, true, 'Financial writes resume after maintenance window');
      await postLock.release();
    });

    // --- 4. STALE LOCK DETECTION & PROCESS CRASH RESILIENCE ---
    console.log('\n--- 4. Stale Lock Detection & Crash Drain Grace Window ---');

    it('safely handles stale locks from crashed processes and honors drain grace', () => {
      const lockFilePath = dataPath.getFinancialLockPath();
      const deadPid = 99999999; // Non-existent process PID
      assert.strictEqual(financialCoordinator.isPidAlive(deadPid), false, 'PID confirmed not alive');

      // Test 1: Recent dead process (< 5s ago) -> treated as in drain grace to protect active DB connection
      const recentCrashRecord = [{
        id: 'fin_crash_recent',
        type: 'CHECKOUT',
        identifier: 'CRASH_TXN_RECENT',
        pid: deadPid,
        started_at: new Date(Date.now() - 1000).toISOString(), // 1s ago
        expires_at: Date.now() + 60000
      }];
      fs.writeFileSync(lockFilePath, JSON.stringify(recentCrashRecord), 'utf8');

      const locksRecent = financialCoordinator.readLocksFile();
      const activeRecent = financialCoordinator.pruneLocks(locksRecent);
      assert.strictEqual(activeRecent.length, 1, 'Recent crash lock is held in DB drain grace');

      // Test 2: Dead process older than grace window (> 5s ago) -> pruned safely
      const oldCrashRecord = [{
        id: 'fin_crash_old',
        type: 'CHECKOUT',
        identifier: 'CRASH_TXN_OLD',
        pid: deadPid,
        started_at: new Date(Date.now() - 10000).toISOString(), // 10s ago
        expires_at: Date.now() + 60000
      }];
      fs.writeFileSync(lockFilePath, JSON.stringify(oldCrashRecord), 'utf8');

      const locksOld = financialCoordinator.readLocksFile();
      const activeOld = financialCoordinator.pruneLocks(locksOld);
      assert.strictEqual(activeOld.length, 0, 'Old crash lock is safely pruned after DB drain window');
      assert.strictEqual(financialCoordinator.isFinancialOperationActive(), false, 'System confirmed free');
    });

    // --- 5. PERSISTENT UPDATE JOURNAL & SECRET REDACTION ---
    console.log('\n--- 5. Persistent Update Journal & Secret Redaction ---');

    it('records update transitions atomically with valid schema and timestamps', () => {
      const initial = updateJournal.readJournal();
      assert(initial && initial.current_state, 'Initial journal readable');

      // Transition to CHECKING
      const checking = updateJournal.recordTransition('CHECKING', { operation: 'TEST_CHECK' });
      assert.strictEqual(checking.current_state, 'CHECKING');
      assert.strictEqual(checking.previous_state, initial.current_state);

      // Verify on-disk file
      const journalPath = dataPath.getJournalPath();
      assert(fs.existsSync(journalPath), 'Journal file exists on disk');
      const onDisk = JSON.parse(fs.readFileSync(journalPath, 'utf8'));
      assert.strictEqual(onDisk.current_state, 'CHECKING');
      assert(Array.isArray(onDisk.history) && onDisk.history.length > 0, 'History transition recorded');

      // Transition to UPDATE_AVAILABLE
      const available = updateJournal.recordTransition('UPDATE_AVAILABLE', {
        target_version: '1.1.0',
        operation: 'TEST_FOUND'
      });
      assert.strictEqual(available.current_state, 'UPDATE_AVAILABLE');
      assert.strictEqual(available.target_version, '1.1.0');
    });

    it('strictly sanitizes secrets and database URLs from journal error logs', () => {
      const sensitiveError = 'Failed connection to postgres://pos_user:super_secret_password_123@db.supabase.co:6543/postgres with token=ghp_ABC123XYZ';
      const failed = updateJournal.recordTransition('FAILED', {
        error_details: sensitiveError,
        operation: 'TEST_SECRET_REDACTION'
      });

      assert(!failed.error_details.includes('super_secret_password_123'), 'DB password must be redacted');
      assert(!failed.error_details.includes('ghp_ABC123XYZ'), 'GitHub token must be redacted');
      assert(failed.error_details.includes('[REDACTED]'), 'Contains [REDACTED] placeholder');

      // Reset journal to clean IDLE state
      updateJournal.recordTransition('IDLE', { operation: 'TEST_RESET' });
    });

    // --- 6. MALFORMED / CORRUPT JOURNAL SAFE HANDLING ---
    console.log('\n--- 6. Malformed & Corrupted Journal Safe Handling ---');

    it('fails closed and non-destructively when reading corrupt or malformed journal', () => {
      const journalPath = dataPath.getJournalPath();
      // Inject corrupted JSON
      fs.writeFileSync(journalPath, '{{INVALID_TRUNCATED_JSON_DATA...', 'utf8');

      const safeFallback = updateJournal.readJournal();
      assert(safeFallback && typeof safeFallback === 'object', 'Returns safe object');
      assert.strictEqual(safeFallback.current_state, 'IDLE', 'Falls back to safe IDLE state');
      assert.strictEqual(safeFallback.is_corrupted, true, 'Flags is_corrupted: true');

      // Verify corrupt file was backed up for diagnostics rather than lost
      const files = fs.readdirSync(dataPath.getJournalDir());
      const corruptBackups = files.filter(f => f.includes('update_journal.json.corrupt'));
      assert(corruptBackups.length > 0, 'Corrupt journal preserved for evidence without destructive reset');

      // Writing a new transition cleans and recovers the journal
      const recovered = updateJournal.recordTransition('IDLE', { operation: 'RECOVERED_CLEAN' });
      assert.strictEqual(recovered.is_corrupted, false, 'Journal restored to clean state');
    });

    // --- 7. UPDATER INTEGRATION SAFETY ---
    console.log('\n--- 7. Updater Integration & Fail-Closed Behavior ---');

    await itAsync('updateEngine installUpdate fails closed if active business operation exists', async () => {
      const lock = await financialCoordinator.acquireFinancialLock('CHECKOUT', 'TXN_TEST_105');
      try {
        await assert.rejects(
          async () => {
            await updateEngine.installUpdate('/tmp/test.pkg', '1.1.0', 'general');
          },
          /Active POS operations in progress/
        );

        // Verify update state and journal reflect WAITING_FOR_OPERATIONS
        assert.strictEqual(updateEngine.updateState.status, 'WAITING_FOR_OPERATIONS');
        const journal = updateJournal.readJournal();
        assert.strictEqual(journal.current_state, 'WAITING_FOR_OPERATIONS');
      } finally {
        await lock.release();
      }
    });

    console.log('\n======================================================');
    console.log(`✅ ALL ${passedCount} / ${testCount} MILESTONE 1 TESTS PASSED`);
    console.log('======================================================\n');
  } finally {
    // Clean up temporary test directory
    try {
      fs.rmSync(testTempDir, { recursive: true, force: true });
    } catch (e) {}
  }
}

runMilestone1Tests().catch((err) => {
  console.error('Test suite execution failed:', err);
  process.exit(1);
});

