/**
 * ==============================================================================
 * ONAM Windows Runtime Activation & Atomic Directory Swap Regression Test Suite
 * File: test/windowsRuntimeActivationTest.js
 * ==============================================================================
 * Validates fixes for Windows filesystem permission locks (EPERM / EBUSY):
 * %APPDATA%\ONAM\runtimes\v<ver>-staging -> %APPDATA%\ONAM\runtimes\v<ver>
 *
 * Test Scenarios:
 * 1. Existing destination runtime (safe vacation to backup, atomic swap, active runtime protection).
 * 2. Transient rename failure (antivirus / search indexer lock) with adaptive backoff retries.
 * 3. Persistent rename failure with non-destructive copy promotion fallback.
 * 4. Files held open by a running process (copy promotion succeeds while read-lock is held).
 * 5. Failed activation with rollback (candidate preflight failure restores original backup).
 * 6. Deferred post-exit activation & startup recovery after process shutdown.
 * 7. Interrupted activation crash recovery (cleans abandoned staging & restores IDLE state).
 * 8. Concurrent update execution protection (in-process mutex).
 * 9. Preservation of user data (cleanup strictly protects .env, database, and backups).
 * ==============================================================================
 */

const assert = require('assert');
const fs = require('fs');
const path = require('path');

const REPO_ROOT = path.resolve(__dirname, '..');
const supervisorEngine = require('../server/supervisor/supervisorEngine');
const runtimeContract = require('../server/supervisor/runtimeContract');
const dataPath = require('../server/dataPath');
const updateJournal = require('../server/updateJournal');

const TEST_SANDBOX = path.join('/tmp', 'onam_activation_test_' + Date.now());
const MOCK_RUNTIMES = path.join(TEST_SANDBOX, 'runtimes');
const MOCK_DATA = path.join(TEST_SANDBOX, 'data');

let totalTests = 0;
let passedTests = 0;

function test(name, fn) {
  totalTests++;
  try {
    fn();
    passedTests++;
    console.log(`  ✓ PASS: ${name}`);
  } catch (err) {
    console.error(`  ✗ FAIL: ${name}`);
    console.error(`    ${err.stack || err.message}`);
    throw err;
  }
}

async function asyncTest(name, fn) {
  totalTests++;
  try {
    await fn();
    passedTests++;
    console.log(`  ✓ PASS: ${name}`);
  } catch (err) {
    console.error(`  ✗ FAIL: ${name}`);
    console.error(`    ${err.stack || err.message}`);
    throw err;
  }
}

function setupSandbox() {
  fs.mkdirSync(MOCK_RUNTIMES, { recursive: true });
  fs.mkdirSync(MOCK_DATA, { recursive: true });
}

function cleanupSandbox() {
  try {
    if (fs.existsSync(TEST_SANDBOX)) {
      supervisorEngine.makeTreeWritable(TEST_SANDBOX);
      fs.rmSync(TEST_SANDBOX, { recursive: true, force: true });
    }
  } catch (_) {}
}

function createMockRuntimePayload(dir, version = '1.0.6') {
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'package.json'), JSON.stringify({ version }));
  // Minimal valid node server script that responds to contract flags
  const mockServerJs = `
    const flag = process.argv[2];
    if (flag === '--preflight' || flag === '--health') {
      console.log(JSON.stringify({ success: true, status: 'ok', version: '${version}' }));
      process.exit(0);
    }
    console.log(JSON.stringify({ success: true }));
  `;
  fs.writeFileSync(path.join(dir, 'server.js'), mockServerJs, 'utf8');
}

async function runTests() {
  console.log('================================================================');
  console.log(' ONAM Windows Runtime Activation & Atomic Swap Test Suite       ');
  console.log('================================================================\n');

  setupSandbox();

  // ---------------------------------------------------------------------------
  // Scenario 1: Destination directory already exists
  // ---------------------------------------------------------------------------
  console.log('[Scenario 1] Destination directory already exists');

  await asyncTest('1.1: promoteStagedRuntime safely vacates existing destination directory and swaps atomically', async () => {
    const finalDir = path.join(MOCK_RUNTIMES, 'v1.0.6');
    const stagingDir = path.join(MOCK_RUNTIMES, 'v1.0.6-staging');

    // Create preexisting finalDir with old content
    createMockRuntimePayload(finalDir, '1.0.5');
    fs.writeFileSync(path.join(finalDir, 'old_marker.txt'), 'old_version_data');

    // Create stagingDir with new content
    createMockRuntimePayload(stagingDir, '1.0.6');
    fs.writeFileSync(path.join(stagingDir, 'new_marker.txt'), 'new_version_data');

    const res = await supervisorEngine.promoteStagedRuntime(stagingDir, finalDir, '1.0.6');
    assert(res === true || (res && res.success === true), 'promoteStagedRuntime must indicate success');

    // Verify finalDir now contains new content
    assert(fs.existsSync(finalDir), 'finalDir must exist');
    assert(fs.existsSync(path.join(finalDir, 'new_marker.txt')), 'finalDir must contain new marker');
    assert(!fs.existsSync(path.join(finalDir, 'old_marker.txt')), 'old marker must no longer be in finalDir');
    assert(!fs.existsSync(stagingDir), 'stagingDir must be cleaned up / promoted');

    // Verify no leftover backup folders remain
    const leftovers = fs.readdirSync(MOCK_RUNTIMES).filter(f => f.includes('backup'));
    assert.strictEqual(leftovers.length, 0, 'Temporary backup directories must be removed on success');
  });

  await asyncTest('1.2: Destination currently active in running process schedules deferred post-exit activation', async () => {
    const activeDir = path.join(MOCK_RUNTIMES, 'v1.0.6-active');
    const stagingDir = path.join(MOCK_RUNTIMES, 'v1.0.6-active-staging');

    createMockRuntimePayload(activeDir, '1.0.6');
    createMockRuntimePayload(stagingDir, '1.0.6');

    const origGetActive = runtimeContract.getActiveRuntimeDirectory;
    const origGetRuntimes = dataPath.getRuntimesDir;
    try {
      runtimeContract.getActiveRuntimeDirectory = () => activeDir;
      dataPath.getRuntimesDir = () => MOCK_RUNTIMES;

      const res = await supervisorEngine.promoteStagedRuntime(stagingDir, activeDir, '1.0.6-active');
      assert.strictEqual(res.deferred, true, 'Active runtime in use must trigger deferred activation');

      const pending = supervisorEngine.getPendingActivation();
      assert(pending !== null, 'pending_activation.json must be written');
      assert.strictEqual(pending.target_version, '1.0.6-active');
    } finally {
      runtimeContract.getActiveRuntimeDirectory = origGetActive;
      dataPath.getRuntimesDir = origGetRuntimes;
      supervisorEngine.clearPendingActivation();
      if (fs.existsSync(activeDir)) fs.rmSync(activeDir, { recursive: true, force: true });
      if (fs.existsSync(stagingDir)) fs.rmSync(stagingDir, { recursive: true, force: true });
    }
  });

  // ---------------------------------------------------------------------------
  // Scenario 2: Transient rename failure (Windows EPERM/EBUSY handle locks)
  // ---------------------------------------------------------------------------
  console.log('\n[Scenario 2] Transient rename failure with bounded retries');

  await asyncTest('2.1: safeRenameWithRetry succeeds after transient EPERM errors via backoff', async () => {
    const src = path.join(TEST_SANDBOX, 'transient_src');
    const dst = path.join(TEST_SANDBOX, 'transient_dst');
    fs.mkdirSync(src, { recursive: true });
    fs.writeFileSync(path.join(src, 'file.txt'), 'content');

    let attempts = 0;
    const origRename = fs.renameSync;

    // Simulate Windows Defender / Indexer holding a lock on the directory for 2 attempts
    fs.renameSync = (s, d) => {
      attempts++;
      if (attempts < 3) {
        const epermErr = new Error('EPERM: operation not permitted, rename');
        epermErr.code = 'EPERM';
        throw epermErr;
      }
      return origRename(s, d);
    };

    try {
      const res = await supervisorEngine.safeRenameWithRetry(src, dst, {
        maxRetries: 5,
        initialDelayMs: 20
      });

      assert.strictEqual(res.success, true, 'Must succeed after transient retries');
      assert.strictEqual(attempts, 3, 'Must have attempted exactly 3 times before succeeding');
      assert(fs.existsSync(dst), 'Destination must exist after retry');
      assert(!fs.existsSync(src), 'Source must no longer exist');
    } finally {
      fs.renameSync = origRename;
      if (fs.existsSync(dst)) fs.rmSync(dst, { recursive: true, force: true });
    }
  });

  // ---------------------------------------------------------------------------
  // Scenario 3: Persistent rename failure with Non-Destructive Copy Fallback
  // ---------------------------------------------------------------------------
  console.log('\n[Scenario 3] Persistent rename failure with copy promotion fallback');

  await asyncTest('3.1: When atomic rename fails with EPERM, copy promotion fallback creates verified destination', async () => {
    const finalDir = path.join(MOCK_RUNTIMES, 'v1.0.6-copy-fallback');
    const stagingDir = path.join(MOCK_RUNTIMES, 'v1.0.6-copy-fallback-staging');

    createMockRuntimePayload(stagingDir, '1.0.6');
    fs.writeFileSync(path.join(stagingDir, 'critical_app_file.txt'), 'vital_app_code');

    let renameCount = 0;
    const origRename = fs.renameSync;

    // Simulate atomic rename permanently failing with EPERM
    fs.renameSync = (s, d) => {
      if (s === stagingDir && d === finalDir) {
        renameCount++;
        const eperm = new Error('EPERM: operation not permitted, rename');
        eperm.code = 'EPERM';
        throw eperm;
      }
      return origRename(s, d);
    };

    try {
      const res = await supervisorEngine.promoteStagedRuntime(stagingDir, finalDir, '1.0.6-copy-fallback');
      assert.strictEqual(res.success, true, 'Promotion must succeed via copy fallback');
      assert.strictEqual(res.method, 'copy', 'Method used must be copy');
      assert(renameCount >= 1, 'safeRenameWithRetry must have been attempted');

      // Final directory must exist and contain verified content
      assert(fs.existsSync(finalDir), 'finalDir must exist after copy fallback');
      assert(fs.existsSync(path.join(finalDir, 'critical_app_file.txt')), 'Critical file must be copied to finalDir');
      assert.strictEqual(fs.readFileSync(path.join(finalDir, 'critical_app_file.txt'), 'utf8'), 'vital_app_code');
    } finally {
      fs.renameSync = origRename;
      if (fs.existsSync(finalDir)) fs.rmSync(finalDir, { recursive: true, force: true });
      if (fs.existsSync(stagingDir)) fs.rmSync(stagingDir, { recursive: true, force: true });
    }
  });

  // ---------------------------------------------------------------------------
  // Scenario 4: Files held open by a process (Scanner read-locks)
  // ---------------------------------------------------------------------------
  console.log('\n[Scenario 4] Files held open by a process');

  await asyncTest('4.1: Copy promotion succeeds when files in staging have an open read handle', async () => {
    const finalDir = path.join(MOCK_RUNTIMES, 'v1.0.6-open-handle');
    const stagingDir = path.join(MOCK_RUNTIMES, 'v1.0.6-open-handle-staging');

    createMockRuntimePayload(stagingDir, '1.0.6');
    const scannedFile = path.join(stagingDir, 'scanned_binary.dat');
    fs.writeFileSync(scannedFile, Buffer.alloc(1024, 0xAA));

    // Open a persistent read file descriptor simulating Defender/Indexer scanning
    const readFd = fs.openSync(scannedFile, 'r');

    try {
      // Diagnostic tool detects the file exists and is readable
      const locks = runtimeContract.inspectDirectoryLocks(stagingDir);
      // In-process write probe should catch r+ access limitation on the open file
      assert(Array.isArray(locks), 'inspectDirectoryLocks must return array');

      // Copy promotion can copy files even while readFd is held open
      const copyRes = await supervisorEngine.copyAndVerifyRuntime(stagingDir, finalDir, '1.0.6');
      assert.strictEqual(copyRes, true, 'copyAndVerifyRuntime must succeed while file is open for reading');

      assert(fs.existsSync(path.join(finalDir, 'scanned_binary.dat')), 'Scanned file must exist in finalDir');
    } finally {
      try { fs.closeSync(readFd); } catch (_) {}
      if (fs.existsSync(finalDir)) fs.rmSync(finalDir, { recursive: true, force: true });
      if (fs.existsSync(stagingDir)) fs.rmSync(stagingDir, { recursive: true, force: true });
    }
  });

  // ---------------------------------------------------------------------------
  // Scenario 5: Failed activation and rollback
  // ---------------------------------------------------------------------------
  console.log('\n[Scenario 5] Failed activation & safe rollback');

  test('5.1: Pointer and active runtime remain unchanged when activation fails', () => {
    const v105Dir = path.join(MOCK_RUNTIMES, 'v1.0.5');
    createMockRuntimePayload(v105Dir, '1.0.5');

    const pointerFile = path.join(MOCK_RUNTIMES, 'current_runtime.json');
    const origGetPointer = dataPath.getRuntimePointerPath;
    const origGetRuntimes = dataPath.getRuntimesDir;

    try {
      dataPath.getRuntimePointerPath = () => pointerFile;
      dataPath.getRuntimesDir = () => MOCK_RUNTIMES;

      fs.writeFileSync(pointerFile, JSON.stringify({
        active_version: '1.0.5',
        active_path: v105Dir
      }));

      // Active runtime must be 1.0.5
      assert.strictEqual(runtimeContract.getActiveRuntimeDirectory(), v105Dir);

      // Attempting to activate a nonexistent version fails without corrupting pointer
      assert.throws(() => {
        runtimeContract.activateRuntimeVersion('1.0.99-nonexistent');
      }, /Target runtime directory does not exist/);

      // Pointer still safely points to v1.0.5
      const pointerAfter = JSON.parse(fs.readFileSync(pointerFile, 'utf8'));
      assert.strictEqual(pointerAfter.active_version, '1.0.5');
      assert.strictEqual(runtimeContract.getActiveRuntimeDirectory(), v105Dir);
    } finally {
      dataPath.getRuntimePointerPath = origGetPointer;
      dataPath.getRuntimesDir = origGetRuntimes;
    }
  });

  await asyncTest('5.2: Corrupt candidate runtime preflight failure restores original backup', async () => {
    const finalDir = path.join(MOCK_RUNTIMES, 'v1.0.6-rollback');
    const stagingDir = path.join(MOCK_RUNTIMES, 'v1.0.6-rollback-staging');

    // Create existing working version
    createMockRuntimePayload(finalDir, '1.0.5');
    fs.writeFileSync(path.join(finalDir, 'baseline.txt'), 'original_content');

    // Create corrupt staging directory (empty, no server.js or ONAM.exe)
    fs.mkdirSync(stagingDir, { recursive: true });
    fs.writeFileSync(path.join(stagingDir, 'corrupt.txt'), 'bad');

    const origRename = fs.renameSync;
    // Force atomic rename to fail so it attempts copy & verify, which will fail preflight
    fs.renameSync = (s, d) => {
      if (s === stagingDir && d === finalDir) {
        const eperm = new Error('EPERM: rename blocked');
        eperm.code = 'EPERM';
        throw eperm;
      }
      return origRename(s, d);
    };

    try {
      const res = await supervisorEngine.promoteStagedRuntime(stagingDir, finalDir, '1.0.6-rollback');
      // When copy promotion fails preflight on corrupt payload, it safely restores backup and schedules deferred
      assert(res.deferred === true, 'Failed candidate copy must schedule deferred activation or safe rollback');
      // Original working directory must be restored
      assert(fs.existsSync(finalDir), 'finalDir must be restored after failed candidate copy');
      assert(fs.existsSync(path.join(finalDir, 'baseline.txt')), 'Original content must remain intact');
    } finally {
      fs.renameSync = origRename;
      supervisorEngine.clearPendingActivation();
      if (fs.existsSync(finalDir)) fs.rmSync(finalDir, { recursive: true, force: true });
      if (fs.existsSync(stagingDir)) fs.rmSync(stagingDir, { recursive: true, force: true });
    }
  });

  // ---------------------------------------------------------------------------
  // Scenario 6: Deferred post-exit activation & shutdown recovery
  // ---------------------------------------------------------------------------
  console.log('\n[Scenario 6] Deferred post-exit activation & shutdown recovery');

  await asyncTest('6.1: handleStartupCrashRecovery finalizes pending deferred activation after process shutdown', async () => {
    const finalDir = path.join(MOCK_RUNTIMES, 'v1.0.8');
    const stagingDir = path.join(MOCK_RUNTIMES, 'v1.0.8-staging');
    createMockRuntimePayload(stagingDir, '1.0.8');
    fs.writeFileSync(path.join(stagingDir, 'deferred_marker.txt'), 'verified_new_code');

    const origGetRuntimes = dataPath.getRuntimesDir;
    const origGetPointer = dataPath.getRuntimePointerPath;
    const pointerFile = path.join(MOCK_RUNTIMES, 'current_runtime.json');

    try {
      dataPath.getRuntimesDir = () => MOCK_RUNTIMES;
      dataPath.getRuntimePointerPath = () => pointerFile;

      // Stage deferred descriptor as scheduled by update install
      supervisorEngine.scheduleDeferredActivation(stagingDir, finalDir, '1.0.8');

      // Call handleStartupCrashRecovery simulating post-shutdown restart
      const recoveryRes = await supervisorEngine.handleStartupCrashRecovery();
      assert.strictEqual(recoveryRes.status, 'DEFERRED_ACTIVATION_COMPLETED');
      assert.strictEqual(recoveryRes.version, '1.0.8');

      // Final directory must exist and contain deferred marker
      assert(fs.existsSync(finalDir), 'finalDir must exist after restart recovery');
      assert(fs.existsSync(path.join(finalDir, 'deferred_marker.txt')), 'New version marker must be present');

      // Pointer file must be updated to 1.0.8
      const pointer = JSON.parse(fs.readFileSync(pointerFile, 'utf8'));
      assert.strictEqual(pointer.active_version, '1.0.8');

      // Pending activation descriptor must be cleaned up
      assert.strictEqual(supervisorEngine.getPendingActivation(), null, 'pending_activation.json must be cleared');
    } finally {
      dataPath.getRuntimesDir = origGetRuntimes;
      dataPath.getRuntimePointerPath = origGetPointer;
      supervisorEngine.clearPendingActivation();
      if (fs.existsSync(finalDir)) fs.rmSync(finalDir, { recursive: true, force: true });
      if (fs.existsSync(stagingDir)) fs.rmSync(stagingDir, { recursive: true, force: true });
    }
  });

  // ---------------------------------------------------------------------------
  // Scenario 7: Interrupted activation crash recovery
  // ---------------------------------------------------------------------------
  console.log('\n[Scenario 7] Interrupted activation crash recovery');

  await asyncTest('7.1: handleStartupCrashRecovery cleans abandoned staging & backup folders and restores active version', async () => {
    const v105Dir = path.join(MOCK_RUNTIMES, 'v1.0.5');
    createMockRuntimePayload(v105Dir, '1.0.5');

    // Create orphaned staging and backup directories
    const orphanStaging = path.join(MOCK_RUNTIMES, 'v1.0.6-staging');
    const orphanBackup = path.join(MOCK_RUNTIMES, 'v1.0.6-backup-123456');
    fs.mkdirSync(orphanStaging, { recursive: true });
    fs.mkdirSync(orphanBackup, { recursive: true });

    const origGetRuntimes = dataPath.getRuntimesDir;
    const origGetActive = runtimeContract.getActiveRuntimeDirectory;
    const origReadJournal = updateJournal.readJournal;

    try {
      dataPath.getRuntimesDir = () => MOCK_RUNTIMES;
      runtimeContract.getActiveRuntimeDirectory = () => v105Dir;

      // Mock update journal in interrupted ACTIVATING state
      updateJournal.readJournal = () => ({
        current_state: 'ACTIVATING',
        history: [{ state: 'ACTIVATING', timestamp: new Date().toISOString() }]
      });

      const recoveryRes = await supervisorEngine.handleStartupCrashRecovery();
      assert.strictEqual(recoveryRes.status, 'RECOVERED_TO_IDLE');

      // Orphaned folders must be gone
      assert(!fs.existsSync(orphanStaging), 'Abandoned staging folder must be removed on crash recovery');
      assert(!fs.existsSync(orphanBackup), 'Abandoned backup folder must be removed on crash recovery');

      // Active runtime must remain intact
      assert(fs.existsSync(v105Dir), 'Active runtime v1.0.5 must be preserved intact');
    } finally {
      dataPath.getRuntimesDir = origGetRuntimes;
      runtimeContract.getActiveRuntimeDirectory = origGetActive;
      updateJournal.readJournal = origReadJournal;
    }
  });

  // ---------------------------------------------------------------------------
  // Scenario 8: Concurrent update attempts
  // ---------------------------------------------------------------------------
  console.log('\n[Scenario 8] Concurrent update execution protection');

  test('8.1: Mutex prevents concurrent update workflows', () => {
    assert.strictEqual(supervisorEngine.isUpdateWorkflowActive(), false);
    const lock1 = supervisorEngine.acquireUpdateLock();
    assert.strictEqual(lock1, true, 'First lock acquisition must succeed');
    assert.strictEqual(supervisorEngine.isUpdateWorkflowActive(), true);

    const lock2 = supervisorEngine.acquireUpdateLock();
    assert.strictEqual(lock2, false, 'Concurrent lock acquisition must be blocked');

    supervisorEngine.releaseUpdateLock();
    assert.strictEqual(supervisorEngine.isUpdateWorkflowActive(), false);

    const lock3 = supervisorEngine.acquireUpdateLock();
    assert.strictEqual(lock3, true, 'Must be able to acquire lock after release');
    supervisorEngine.releaseUpdateLock();
  });

  // ---------------------------------------------------------------------------
  // Scenario 9: Cleanup must not remove user data
  // ---------------------------------------------------------------------------
  console.log('\n[Scenario 9] User data preservation during cleanup');

  test('9.1: cleanupAbandonedStagingDirectories never removes user data files or databases', () => {
    // 1. Create simulated user data files in data directory
    const envFile = path.join(MOCK_DATA, '.env');
    const dbFile = path.join(MOCK_DATA, 'pos_database.sqlite');
    const backupDir = path.join(MOCK_DATA, 'backups', 'checkpoints');
    fs.writeFileSync(envFile, 'DATABASE_URL=sqlite://localhost/data\nSECRET_KEY=test');
    fs.writeFileSync(dbFile, 'SQLITE_BINARY_DATA_DUMMY');
    fs.mkdirSync(backupDir, { recursive: true });
    fs.writeFileSync(path.join(backupDir, 'snapshot.sql'), 'CREATE TABLE test (id INT);');

    // 2. Create runtime directories
    const activeRuntime = path.join(MOCK_RUNTIMES, 'v1.0.5');
    const oldStaging = path.join(MOCK_RUNTIMES, 'v1.0.6-staging');
    const oldBackup = path.join(MOCK_RUNTIMES, 'v1.0.6-backup-999');
    fs.mkdirSync(activeRuntime, { recursive: true });
    fs.mkdirSync(oldStaging, { recursive: true });
    fs.mkdirSync(oldBackup, { recursive: true });

    const origGetRuntimes = dataPath.getRuntimesDir;
    try {
      dataPath.getRuntimesDir = () => MOCK_RUNTIMES;

      supervisorEngine.cleanupAbandonedStagingDirectories(0);

      assert(!fs.existsSync(oldStaging), 'Staging folder must be cleaned');
      assert(!fs.existsSync(oldBackup), 'Backup folder must be cleaned');
      assert(fs.existsSync(activeRuntime), 'Active runtime must NOT be deleted');

      assert(fs.existsSync(envFile), 'User .env must NEVER be deleted');
      assert.strictEqual(fs.readFileSync(envFile, 'utf8'), 'DATABASE_URL=sqlite://localhost/data\nSECRET_KEY=test');
      assert(fs.existsSync(dbFile), 'Database file must NEVER be deleted');
      assert(fs.existsSync(path.join(backupDir, 'snapshot.sql')), 'Database backups must NEVER be deleted');
    } finally {
      dataPath.getRuntimesDir = origGetRuntimes;
    }
  });

  cleanupSandbox();

  console.log('\n================================================================');
  console.log(`✅ ALL ${passedTests} / ${totalTests} RUNTIME ACTIVATION TESTS PASSED!`);
  console.log('================================================================\n');
}

if (require.main === module) {
  runTests().catch(err => {
    cleanupSandbox();
    console.error('Test suite failed:', err);
    process.exit(1);
  });
}

module.exports = { runTests };
