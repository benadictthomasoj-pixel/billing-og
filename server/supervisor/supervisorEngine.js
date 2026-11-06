const fs = require('fs');
const path = require('path');
const http = require('http');
const https = require('https');
const { execSync, spawn, fork } = require('child_process');

const dataPath = require('../dataPath');
function getDataDir() { return dataPath.getDataDir(); }
function getRuntimesDir() { return dataPath.getRuntimesDir(); }
function getDownloadsDir() { return dataPath.getDownloadsDir(); }
function getStagingDir() { return dataPath.getStagingDir(); }

const updateJournal = require('../updateJournal');
const financialCoordinator = require('../financialCoordinator');
const {
  compareSemver,
  verifyManifestSignature,
  verifyArtifactDigest,
  validateSafePath,
  validateManifest
} = require('./cryptoManifest');

const runtimeContract = require('./runtimeContract');
function activateRuntimeVersion(v) { return runtimeContract.activateRuntimeVersion(v); }
function getActiveRuntimeDirectory() { return runtimeContract.getActiveRuntimeDirectory(); }
function resolvePreviousRuntimeDirectory() { return runtimeContract.resolvePreviousRuntimeDirectory(); }
function performHttpHealthCheck(...args) { return runtimeContract.performHttpHealthCheck(...args); }
function executeRuntimeContractCommand(...args) { return runtimeContract.executeRuntimeContractCommand(...args); }
function inspectDirectoryLocks(d) { return runtimeContract.inspectDirectoryLocks(d); }
function pruneOldRuntimes(...args) { return runtimeContract.pruneOldRuntimes(...args); }

const {
  applyMigration,
  createPreMigrationBackup
} = require('../migration/migrationEngine');

/**
 * Supervisor Engine Status
 */
const supervisorState = {
  status: 'IDLE',
  currentOperation: null,
  activeRelease: null,
  error: null
};

/**
 * In-process mutex for update workflows to prevent concurrent installation / activation
 */
let updateWorkflowInProgress = false;

function isUpdateWorkflowActive() {
  return updateWorkflowInProgress;
}

function acquireUpdateLock() {
  if (updateWorkflowInProgress) {
    return false;
  }
  updateWorkflowInProgress = true;
  return true;
}

function releaseUpdateLock() {
  updateWorkflowInProgress = false;
}

/**
 * Removes read-only attributes recursively across a directory tree.
 * Essential on Windows NTFS where read-only attributes prevent rename and deletion.
 */
function makeTreeWritable(dir) {
  if (!fs.existsSync(dir)) return;

  // On Windows, proactively clear read-only/system/hidden attributes recursively
  if (process.platform === 'win32') {
    try {
      execSync(`attrib -r "${path.join(dir, '*')}" /s /d`, { timeout: 4000, stdio: 'ignore' });
    } catch (_) {}
  }

  try {
    const stat = fs.statSync(dir);
    if (!stat.isDirectory()) {
      try { fs.chmodSync(dir, 0o666); } catch (_) {}
      return;
    }
    const entries = fs.readdirSync(dir, { withFileTypes: true });
    for (const ent of entries) {
      const full = path.join(dir, ent.name);
      try { fs.chmodSync(full, 0o666); } catch (_) {}
      if (ent.isDirectory()) {
        makeTreeWritable(full);
      }
    }
    fs.chmodSync(dir, 0o777);
  } catch (_) {}
}

/**
 * Safely renames a directory or file with bounded retries and adaptive exponential backoff
 * for transient Windows filesystem locks (EPERM, EBUSY, ENOTEMPTY, EACCES).
 * Default 8 retries (~15s) provides sufficient margin for real-time Windows Defender
 * scanning of large packaged desktop executables.
 */
async function safeRenameWithRetry(source, destination, options = {}) {
  const maxRetries = options.maxRetries || 8;
  const initialDelayMs = options.initialDelayMs || 150;
  let delay = initialDelayMs;

  for (let attempt = 1; attempt <= maxRetries; attempt++) {
    try {
      fs.renameSync(source, destination);
      return { success: true, attempts: attempt };
    } catch (err) {
      const isTransient = ['EPERM', 'EBUSY', 'ENOTEMPTY', 'EACCES'].includes(err.code) ||
                          (err.message && (err.message.includes('operation not permitted') || err.message.includes('resource busy')));

      if (!isTransient || attempt === maxRetries) {
        return {
          success: false,
          error: err,
          attempts: attempt,
          code: err.code
        };
      }

      makeTreeWritable(source);
      if (typeof global.gc === 'function') {
        try { global.gc(); } catch (_) {}
      }

      await new Promise(resolve => setTimeout(resolve, delay));
      delay = Math.min(Math.round(delay * 1.6), 2500);
    }
  }
}

/**
 * Deferred Post-Exit Activation Helpers
 * When a running process or persistent system file lock prevents immediate in-process rename,
 * the verified staging directory is registered for activation on application shutdown/restart.
 */
function getPendingActivationPath() {
  return path.join(getRuntimesDir(), 'pending_activation.json');
}

function scheduleDeferredActivation(stagingDir, finalDir, version) {
  const pendingPath = getPendingActivationPath();
  const descriptor = {
    target_version: version,
    staging_dir: stagingDir,
    final_dir: finalDir,
    scheduled_at: new Date().toISOString(),
    status: 'PENDING_RESTART'
  };
  fs.writeFileSync(pendingPath, JSON.stringify(descriptor, null, 2), 'utf8');
  console.log(`[SupervisorEngine] Staged pending deferred activation for v${version} at ${pendingPath}`);
  return descriptor;
}

function getPendingActivation() {
  const pendingPath = getPendingActivationPath();
  if (fs.existsSync(pendingPath)) {
    try {
      return JSON.parse(fs.readFileSync(pendingPath, 'utf8'));
    } catch (_) {}
  }
  return null;
}

function clearPendingActivation() {
  const pendingPath = getPendingActivationPath();
  if (fs.existsSync(pendingPath)) {
    try { fs.unlinkSync(pendingPath); } catch (_) {}
  }
}

/**
 * Fallback promotion mechanism: Non-destructive copy & verify.
 * When Windows Defender / Indexer locks prevent renaming the parent directory,
 * files can still be read and copied because scanners open with FILE_SHARE_READ.
 */
async function copyAndVerifyRuntime(sourceDir, targetDir, version) {
  console.log(`[SupervisorEngine] Initiating non-destructive copy promotion for v${version}...`);
  if (!fs.existsSync(sourceDir)) {
    throw new Error(`SOURCE_NOT_FOUND: Source staging directory missing: ${sourceDir}`);
  }

  // Ensure target directory exists and is writable
  if (fs.existsSync(targetDir)) {
    makeTreeWritable(targetDir);
  } else {
    fs.mkdirSync(targetDir, { recursive: true });
  }

  // Copy contents recursively
  if (typeof fs.cpSync === 'function') {
    fs.cpSync(sourceDir, targetDir, { recursive: true, force: true, dereference: true });
  } else {
    function copyRecursive(src, dst) {
      const stats = fs.statSync(src);
      if (stats.isDirectory()) {
        if (!fs.existsSync(dst)) fs.mkdirSync(dst, { recursive: true });
        for (const file of fs.readdirSync(src)) {
          copyRecursive(path.join(src, file), path.join(dst, file));
        }
      } else {
        fs.copyFileSync(src, dst);
      }
    }
    copyRecursive(sourceDir, targetDir);
  }

  // Verify copied directory structure and PE/ASAR integrity
  const preflightRes = executeRuntimeContractCommand(targetDir, '--preflight');
  if (!preflightRes.success) {
    try {
      makeTreeWritable(targetDir);
      fs.rmSync(targetDir, { recursive: true, force: true });
    } catch (_) {}
    throw new Error(`COPY_VERIFY_FAILED: Copied candidate v${version} failed preflight validation: ${preflightRes.error}`);
  }

  console.log(`[SupervisorEngine] ✓ Non-destructive copy promotion validated successfully for v${version}.`);

  // Attempt non-fatal cleanup of stagingDir (scheduled for later if still scanner-locked)
  try {
    makeTreeWritable(sourceDir);
    fs.rmSync(sourceDir, { recursive: true, force: true });
    console.log(`[SupervisorEngine] ✓ Staging directory cleaned up.`);
  } catch (cleanErr) {
    console.log(`[SupervisorEngine] Notice: Staging directory scheduled for background cleanup (${cleanErr.message})`);
  }

  return true;
}

/**
 * Cleans up abandoned staging and backup directories safely.
 * Strictly preserves the active runtime, previous runtimes, and all user data.
 */
function cleanupAbandonedStagingDirectories(maxAgeMs = 300000) {
  try {
    const runtimesDir = getRuntimesDir();
    if (!fs.existsSync(runtimesDir)) return;

    const entries = fs.readdirSync(runtimesDir, { withFileTypes: true });
    const now = Date.now();

    for (const ent of entries) {
      if (!ent.isDirectory()) continue;
      const isStaging = ent.name.includes('-staging');
      const isBackup = ent.name.includes('-backup-');
      const isTmp = ent.name.includes('-tmp-') || ent.name.startsWith('.tmp');

      if (isStaging || isBackup || isTmp) {
        const fullPath = path.join(runtimesDir, ent.name);
        try {
          const stats = fs.statSync(fullPath);
          const age = now - stats.mtimeMs;
          if (maxAgeMs === 0 || age >= maxAgeMs) {
            makeTreeWritable(fullPath);
            fs.rmSync(fullPath, { recursive: true, force: true });
            console.log(`[SupervisorEngine] Cleaned up abandoned runtime folder: ${ent.name}`);
          }
        } catch (e) {
          console.warn(`[SupervisorEngine] Notice cleaning up ${ent.name}:`, e.message);
        }
      }
    }
  } catch (err) {
    console.warn('[SupervisorEngine] Notice in cleanupAbandonedStagingDirectories:', err.message);
  }
}

/**
 * Promotes a validated staged runtime directory to the final versioned directory.
 * Multi-tier activation design:
 * Tier 1: Atomic directory rename via safeRenameWithRetry (fastest path).
 * Tier 2: Non-destructive copy promotion if directory rename is blocked by transient locks.
 * Tier 3: Deferred post-exit activation if destination or files are held by running processes.
 *
 * Guaranteed invariants:
 * - Active running runtime is never corrupted.
 * - Previous working runtime remains intact for rollback.
 * - Business records, customer data, and databases in %APPDATA%\ONAM are never touched.
 */
async function promoteStagedRuntime(stagingDir, finalDir, version) {
  if (!fs.existsSync(stagingDir)) {
    throw new Error(`STAGING_NOT_FOUND: Staging directory does not exist: ${stagingDir}`);
  }

  // Check if destination is currently the active in-use runtime
  const activeDir = getActiveRuntimeDirectory();
  if (fs.existsSync(finalDir)) {
    if (activeDir && path.resolve(activeDir).toLowerCase() === path.resolve(finalDir).toLowerCase()) {
      console.warn(`[SupervisorEngine] Destination runtime v${version} is currently active in running process. Scheduling deferred post-exit activation...`);
      scheduleDeferredActivation(stagingDir, finalDir, version);
      return { deferred: true, version };
    }
  }

  const runtimesDir = path.dirname(finalDir);
  let backupDir = null;

  // If destination exists, safely relocate it to a backup directory first
  if (fs.existsSync(finalDir)) {
    backupDir = path.join(runtimesDir, `v${version}-backup-${Date.now()}`);
    makeTreeWritable(finalDir);

    const backupRes = await safeRenameWithRetry(finalDir, backupDir, {
      maxRetries: 8,
      initialDelayMs: 150
    });

    if (!backupRes.success) {
      const err = backupRes.error;
      const isPerm = ['EPERM', 'EACCES', 'EBUSY'].includes(backupRes.code);
      if (isPerm) {
        console.warn(`[SupervisorEngine] Destination locked by active process. Scheduling deferred post-exit activation...`);
        scheduleDeferredActivation(stagingDir, finalDir, version);
        return { deferred: true, version };
      }
      throw new Error(`DESTINATION_BACKUP_FAILED: Failed to vacate existing runtime directory (${err.message}).`);
    }
  }

  // Tier 1: Attempt atomic directory rename with bounded adaptive backoff
  makeTreeWritable(stagingDir);
  const promoteRes = await safeRenameWithRetry(stagingDir, finalDir, {
    maxRetries: 8,
    initialDelayMs: 150
  });

  if (promoteRes.success) {
    // Promotion succeeded via atomic rename! Clean up temporary backup
    if (backupDir && fs.existsSync(backupDir)) {
      try {
        makeTreeWritable(backupDir);
        fs.rmSync(backupDir, { recursive: true, force: true });
      } catch (cleanupErr) {
        console.warn(`[SupervisorEngine] Notice: Old backup directory scheduled for next cleanup:`, cleanupErr.message);
      }
    }
    return { success: true, method: 'rename', version };
  }

  // Tier 2: Atomic rename failed due to file lock. Log diagnostics and attempt Non-Destructive Copy Fallback
  const promoteErr = promoteRes.error;
  const lockedFiles = inspectDirectoryLocks(stagingDir);
  const diagLockedStr = lockedFiles.length > 0
    ? ` Locked files detected: ${lockedFiles.map(f => f.relPath + ' (' + f.code + ')').join(', ')}`
    : '';
  console.warn(`[SupervisorEngine] Atomic rename encountered lock (${promoteErr.code || promoteErr.message}).${diagLockedStr} Proceeding to non-destructive copy promotion fallback...`);

  try {
    await copyAndVerifyRuntime(stagingDir, finalDir, version);
    if (backupDir && fs.existsSync(backupDir)) {
      try {
        makeTreeWritable(backupDir);
        fs.rmSync(backupDir, { recursive: true, force: true });
      } catch (_) {}
    }
    return { success: true, method: 'copy', version };
  } catch (copyErr) {
    console.error(`[SupervisorEngine] Copy promotion fallback failed: ${copyErr.message}`);

    // Rollback: restore backup directory if one was created
    if (backupDir && fs.existsSync(backupDir)) {
      console.warn(`[SupervisorEngine] Restoring existing runtime from backup...`);
      try {
        await safeRenameWithRetry(backupDir, finalDir, { maxRetries: 5, initialDelayMs: 100 });
      } catch (restoreErr) {
        console.error(`[SupervisorEngine] Critical: Failed to restore backup: ${restoreErr.message}`);
      }
    }

    // Tier 3: In-process activation was blocked by persistent locks.
    // Register deferred post-exit activation to execute cleanly when the application exits/restarts.
    console.warn(`[SupervisorEngine] In-process activation blocked. Scheduling deferred post-exit activation for v${version}...`);
    scheduleDeferredActivation(stagingDir, finalDir, version);
    return { deferred: true, version };
  }
}

/**
 * Downloads a remote file over HTTP/HTTPS with streaming, redirects, configurable timeouts,
 * bounded retries with exponential backoff, and HTTP Range resume support.
 */
function downloadFile(url, destPath, options = {}) {
  const timeoutMs = options.timeoutMs || 60000;
  const maxRetries = options.maxRetries !== undefined ? options.maxRetries : 3;
  const backoffMs = options.backoffMs || 1000;
  const allowResume = options.allowResume !== undefined ? options.allowResume : true;
  const onProgress = typeof options.onProgress === 'function' ? options.onProgress : null;

  return new Promise((resolve, reject) => {
    let attempts = 0;

    function attemptDownload() {
      attempts++;

      // Check if partial file exists for resume
      let startBytes = 0;
      if (allowResume && fs.existsSync(destPath)) {
        try {
          startBytes = fs.statSync(destPath).size;
        } catch (_) {
          startBytes = 0;
        }
      }

      function handle(targetUrl, redirectCount = 0) {
        if (redirectCount > 5) {
          return retryOrReject(new Error('Too many HTTP redirects'));
        }

        const client = targetUrl.startsWith('https') ? https : http;
        const headers = {
          'User-Agent': 'ONAM-Downloader/1.0'
        };

        if (startBytes > 0) {
          headers['Range'] = `bytes=${startBytes}-`;
        }

        const req = client.get(targetUrl, { headers }, (res) => {
          // Handle HTTP redirects (301, 302, 307, 308)
          if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
            res.resume();
            return handle(res.headers.location, redirectCount + 1);
          }

          let fileStream;
          let totalBytes = 0;
          let downloaded = 0;

          if (res.statusCode === 206) {
            // Partial content - resuming download
            fileStream = fs.createWriteStream(destPath, { flags: 'a' });
            downloaded = startBytes;
            const contentRange = res.headers['content-range'];
            if (contentRange) {
              const match = contentRange.match(/\/(\d+)$/);
              if (match) totalBytes = parseInt(match[1], 10);
            }
          } else if (res.statusCode === 200) {
            // Full content - start fresh
            startBytes = 0;
            fileStream = fs.createWriteStream(destPath, { flags: 'w' });
            downloaded = 0;
            totalBytes = parseInt(res.headers['content-length'] || '0', 10);
          } else if (res.statusCode === 416) {
            // Range not satisfiable - restart from 0
            res.resume();
            startBytes = 0;
            try { fs.unlinkSync(destPath); } catch (_) {}
            return handle(targetUrl, redirectCount);
          } else {
            res.resume();
            return retryOrReject(new Error(`Download failed with HTTP ${res.statusCode}`));
          }

          res.on('data', (chunk) => {
            downloaded += chunk.length;
            if (onProgress) {
              onProgress(downloaded, totalBytes);
            }
          });

          res.pipe(fileStream);

          fileStream.on('finish', () => {
            fileStream.close(() => resolve(destPath));
          });

          fileStream.on('error', (err) => {
            retryOrReject(err);
          });
        });

        // Set connection and stream activity timeout
        req.setTimeout(timeoutMs, () => {
          req.destroy(new Error(`Download connection timed out after ${timeoutMs}ms`));
        });

        req.on('error', (err) => {
          retryOrReject(err);
        });
      }

      function retryOrReject(err) {
        if (attempts <= maxRetries) {
          const delay = backoffMs * Math.pow(2, attempts - 1);
          console.warn(`[Downloader] Download notice (${err.message}). Retrying in ${delay}ms (Attempt ${attempts}/${maxRetries})...`);
          setTimeout(attemptDownload, delay);
        } else {
          reject(err);
        }
      }

      handle(url);
    }

    attemptDownload();
  });
}

/**
 * Discovers and validates a remote signed release manifest.
 */
async function discoverAndVerifyRelease(manifestUrl, signatureUrl, currentVersion = '1.0.0') {
  updateJournal.recordTransition('CHECKING', { operation: 'DISCOVER_RELEASE' });

  const tempManifestPath = path.join(getDownloadsDir(), `manifest_${Date.now()}.json`);
  const tempSigPath = path.join(getDownloadsDir(), `manifest_${Date.now()}.sig`);

  try {
    await downloadFile(manifestUrl, tempManifestPath);
    await downloadFile(signatureUrl, tempSigPath);

    const manifestRaw = fs.readFileSync(tempManifestPath, 'utf8');
    const manifestObj = JSON.parse(manifestRaw);
    const signatureHex = fs.readFileSync(tempSigPath, 'utf8').trim();

    // 1. Cryptographic Signature Verification (Ed25519)
    const isSignatureValid = verifyManifestSignature(manifestObj, signatureHex);
    if (!isSignatureValid) {
      updateJournal.recordTransition('FAILED', {
        error_details: 'Cryptographic signature verification failed (Untrusted release manifest)',
        operation: 'VERIFY_SIGNATURE'
      });
      throw new Error('SECURITY_ERROR: Release manifest signature is invalid or not signed by a trusted key.');
    }

    // 2. Schema and Anti-Rollback Validation
    validateManifest(manifestObj, currentVersion);

    updateJournal.recordTransition('DISCOVERED', {
      current_version: currentVersion,
      target_version: manifestObj.version,
      operation: 'RELEASE_DISCOVERED'
    });

    return {
      verified: true,
      manifest: manifestObj,
      signature: signatureHex
    };
  } finally {
    try { if (fs.existsSync(tempManifestPath)) fs.unlinkSync(tempManifestPath); } catch (_) {}
    try { if (fs.existsSync(tempSigPath)) fs.unlinkSync(tempSigPath); } catch (_) {}
  }
}

/**
 * Downloads an update artifact and verifies its SHA-256 checksum.
 */
async function downloadAndVerifyArtifact(manifest, options = {}) {
  const art = manifest.artifact;
  const downloadTarget = path.join(getDownloadsDir(), art.filename);

  // Re-use already downloaded and verified package if digest matches
  if (fs.existsSync(downloadTarget)) {
    const isCachedValid = verifyArtifactDigest(downloadTarget, art.sha256);
    if (isCachedValid) {
      console.log(`[SupervisorEngine] Verified existing cached download for ${art.filename}. Skipping network transfer.`);
      updateJournal.recordTransition('VERIFIED', {
        target_version: manifest.version,
        operation: 'ARTIFACT_VERIFIED'
      });
      return downloadTarget;
    }
  }

  updateJournal.recordTransition('DOWNLOADING', {
    target_version: manifest.version,
    operation: `DOWNLOAD_${art.filename}`
  });

  const timeoutMs = options.timeoutMs || 180000;
  await downloadFile(art.download_url, downloadTarget, {
    timeoutMs,
    maxRetries: 3,
    allowResume: true,
    onProgress: options.onProgress
  });

  updateJournal.recordTransition('DOWNLOADED', {
    target_version: manifest.version,
    operation: 'DOWNLOAD_COMPLETE'
  });

  updateJournal.recordTransition('VERIFYING', {
    target_version: manifest.version,
    operation: 'VERIFY_SHA256'
  });

  const isDigestValid = verifyArtifactDigest(downloadTarget, art.sha256);
  if (!isDigestValid) {
    try { fs.unlinkSync(downloadTarget); } catch (_) {}
    updateJournal.recordTransition('FAILED', {
      target_version: manifest.version,
      error_details: `SHA-256 digest mismatch for artifact ${art.filename}`,
      operation: 'VERIFY_SHA256'
    });
    throw new Error(`INTEGRITY_ERROR: Checksum mismatch for artifact ${art.filename}`);
  }

  updateJournal.recordTransition('VERIFIED', {
    target_version: manifest.version,
    operation: 'ARTIFACT_VERIFIED'
  });

  return downloadTarget;
}

/**
 * Stages an extracted runtime and executes preflight contract checks.
 */
async function stageAndPreflightRuntime(manifest, archivePath) {
  const version = manifest.version;
  const stagingDir = path.join(getRuntimesDir(), `v${version}-staging`);

  if (fs.existsSync(stagingDir)) {
    try { fs.rmSync(stagingDir, { recursive: true, force: true }); } catch (_) {}
  }
  fs.mkdirSync(stagingDir, { recursive: true });

  updateJournal.recordTransition('STAGED', {
    target_version: version,
    operation: 'STAGE_EXTRACTED_FILES'
  });

  // Safe extraction (tar / zip extraction with path traversal guards)
  try {
    if (archivePath.endsWith('.tar.gz') || archivePath.endsWith('.tgz')) {
      execSync(`tar -xzf "${archivePath}" -C "${stagingDir}"`, { timeout: 30000 });
    } else if (archivePath.endsWith('.zip')) {
      if (process.platform === 'win32') {
        try {
          execSync(`tar -xf "${archivePath}" -C "${stagingDir}"`, { timeout: 30000 });
        } catch (_) {
          execSync(`powershell -NoProfile -Command "Expand-Archive -LiteralPath '${archivePath}' -DestinationPath '${stagingDir}' -Force"`, { timeout: 30000 });
        }
      } else {
        execSync(`unzip -q "${archivePath}" -d "${stagingDir}"`, { timeout: 30000 });
      }
    }

    // Preflight validation: ensure no entry escaped stagingDir
    function assertSafeTree(dir) {
      const entries = fs.readdirSync(dir, { withFileTypes: true });
      for (const ent of entries) {
        const fullPath = path.join(dir, ent.name);
        validateSafePath(path.relative(stagingDir, fullPath), stagingDir);
        if (ent.isDirectory()) {
          assertSafeTree(fullPath);
        }
      }
    }
    assertSafeTree(stagingDir);
  } catch (extractErr) {
    if (fs.existsSync(stagingDir)) {
      try { fs.rmSync(stagingDir, { recursive: true, force: true }); } catch (_) {}
    }
    throw extractErr;
  }

  // Execute runtime contract preflight
  const preflightRes = executeRuntimeContractCommand(stagingDir, '--preflight');
  if (!preflightRes.success) {
    updateJournal.recordTransition('FAILED', {
      target_version: version,
      error_details: `Runtime preflight failed: ${preflightRes.error || preflightRes.stderr}`,
      operation: 'PREFLIGHT_CHECK'
    });
    // Ensure safe cleanup of incomplete staging directory on preflight failure
    try {
      if (fs.existsSync(stagingDir)) {
        fs.rmSync(stagingDir, { recursive: true, force: true });
      }
    } catch (_) {}
    throw new Error(`PREFLIGHT_FAILED: Staged runtime failed preflight contract checks: ${preflightRes.error}`);
  }

  updateJournal.recordTransition('PRECHECKED', {
    target_version: version,
    operation: 'PREFLIGHT_PASSED'
  });

  return stagingDir;
}

/**
 * Executes schema migrations required by a release manifest before activation.
 */
async function executeMigrationsForRelease(manifest, dbClient, options = {}) {
  if (!manifest || !manifest.database || !manifest.database.requires_migration) {
    return { required: false };
  }

  const steps = manifest.database.migration_steps || manifest.database.migration_plan?.steps || [];
  if (steps.length === 0) {
    return { required: false, message: 'No migration steps specified in manifest' };
  }

  updateJournal.recordTransition('MIGRATING', {
    target_version: manifest.version,
    operation: 'APPLYING_MIGRATIONS'
  });

  const applied = [];
  try {
    for (const step of steps) {
      const version = step.version || step.step_id;
      const name = step.name || step.step_id;
      const upSql = step.upSql || (step.up_file && fs.existsSync(step.up_file) ? fs.readFileSync(step.up_file, 'utf8') : null);
      const expectedChecksum = step.expectedChecksum || step.sha256;

      if (!upSql) {
        throw new Error(`MISSING_MIGRATION_SQL: No up SQL content found for step ${version}`);
      }

      const isDirectPg = options.isDirectPg !== undefined
        ? options.isDirectPg
        : (typeof dbClient.isDirectPgAvailable === 'function' ? dbClient.isDirectPgAvailable() : dbClient.isDirectPg);

      const res = await applyMigration(dbClient, {
        version,
        name,
        upSql,
        downSql: step.downSql,
        expectedChecksum
      }, {
        ...options,
        isDirectPg
      });

      applied.push(res);
    }

    updateJournal.recordTransition('MIGRATED', {
      target_version: manifest.version,
      operation: 'MIGRATIONS_APPLIED'
    });

    return {
      required: true,
      applied
    };
  } catch (err) {
    updateJournal.recordTransition('FAILED', {
      target_version: manifest.version,
      error_details: `Migration execution failed: ${err.message}`,
      operation: 'MIGRATION_FAILED'
    });
    throw err;
  }
}

/**
 * Coordinates financial drain and activates a staged runtime atomically.
 */
async function drainAndActivateRuntime(manifest, options = {}) {
  const version = manifest.version;
  const timeoutMs = options.drainTimeoutMs || 30000;
  const startTime = Date.now();

  updateJournal.recordTransition('DRAINING', {
    target_version: version,
    operation: 'DRAIN_FINANCIAL_OPERATIONS'
  });

  // 1. Wait for in-flight checkouts and Khata payments to finish
  while (financialCoordinator.isFinancialOperationActive()) {
    if (Date.now() - startTime > timeoutMs) {
      updateJournal.recordTransition('FAILED', {
        target_version: version,
        error_details: 'Financial drain timed out: active cashier transactions in progress',
        operation: 'DRAIN_TIMEOUT'
      });
      throw new Error('DRAIN_TIMEOUT: Active financial operations did not finish within the allowed grace window.');
    }
    await new Promise(r => setTimeout(r, 500));
  }

  // 2. Acquire exclusive updater maintenance window
  const maintenance = financialCoordinator.enterMaintenanceWindow({
    targetVersion: version,
    timeoutMs: 60000
  });

  if (!maintenance.success) {
    throw new Error(`Cannot enter maintenance window: ${maintenance.message}`);
  }

  try {
    // 3. Execute database migrations if requested in release manifest
    if (manifest && manifest.database && manifest.database.requires_migration) {
      const dbClient = options.dbClient || require('../db');
      await executeMigrationsForRelease(manifest, dbClient, options);
    }

    updateJournal.recordTransition('ACTIVATING', {
      target_version: version,
      operation: 'ATOMIC_SWAP'
    });

    const runtimesDir = getRuntimesDir();
    const stagingDir = path.join(runtimesDir, `v${version}-staging`);
    const finalDir = path.join(runtimesDir, `v${version}`);

    // Promote staging directory to final versioned directory with atomic swap, copy fallback, or deferred scheduling
    let promotionResult = { success: true };
    if (fs.existsSync(stagingDir)) {
      promotionResult = await promoteStagedRuntime(stagingDir, finalDir, version);
    }

    let pointer = null;
    if (!promotionResult.deferred) {
      // Atomically swap the symlink and pointer to the new version
      pointer = activateRuntimeVersion(version);
    }

    updateJournal.recordTransition('ACTIVATED', {
      target_version: version,
      operation: promotionResult.deferred ? 'DEFERRED_ACTIVATION_SCHEDULED' : 'RUNTIME_ACTIVATED'
    });

    return {
      success: true,
      version,
      runtimePath: finalDir,
      deferred: !!promotionResult.deferred,
      maintenance
    };
  } catch (err) {
    if (maintenance && typeof maintenance.release === 'function') {
      maintenance.release();
    }
    updateJournal.recordTransition('FAILED', {
      target_version: version,
      error_details: `Activation swap failed: ${err.message}`,
      operation: 'ACTIVATION_ERROR'
    });
    throw err;
  }
}

/**
 * Validates post-activation health checks and finalizes the release.
 */
async function healthCheckAndCompleteRelease(manifest, healthUrl, maintenanceHandle) {
  const version = manifest.version;

  updateJournal.recordTransition('HEALTH_CHECKED', {
    target_version: version,
    operation: 'WAIT_FOR_HEALTH'
  });

  const health = await performHttpHealthCheck(healthUrl, 25000);

  if (!health.success) {
    // Health check failed! Initiate automated safe rollback!
    updateJournal.recordTransition('FAILED', {
      target_version: version,
      error_details: `Health check failed on new runtime: ${health.error}`,
      operation: 'HEALTH_CHECK_FAILED'
    });

    // Rollback to previous runtime
    await rollbackToPreviousRuntime();
    throw new Error(`HEALTH_CHECK_FAILED: New runtime v${version} failed health verification. Rollback executed.`);
  }

  // Mark release COMPLETED
  updateJournal.recordTransition('COMPLETED', {
    target_version: version,
    operation: 'RELEASE_FINALIZED'
  });

  // Prune older runtimes, strictly preserving current and previous compatible version
  pruneOldRuntimes(2);

  // Release maintenance window so full billing can resume
  if (maintenanceHandle && typeof maintenanceHandle.release === 'function') {
    maintenanceHandle.release();
  }

  return {
    success: true,
    version,
    status: 'COMPLETED'
  };
}

/**
 * Rolls back atomically to the previous compatible runtime.
 */
async function rollbackToPreviousRuntime() {
  const previousDir = resolvePreviousRuntimeDirectory();
  if (!previousDir) {
    updateJournal.recordTransition('RECOVERY_REQUIRED', {
      error_details: 'No compatible previous runtime found for automated rollback',
      operation: 'ROLLBACK_FAILED'
    });
    throw new Error('NO_ROLLBACK_TARGET: Cannot perform automated rollback because no previous runtime exists.');
  }

  const prevVersion = path.basename(previousDir).replace(/^v/, '');
  activateRuntimeVersion(prevVersion);

  updateJournal.recordTransition('ROLLED_BACK', {
    target_version: prevVersion,
    operation: 'ROLLBACK_EXECUTED'
  });

  return {
    success: true,
    rolledBackTo: prevVersion,
    runtimeDir: previousDir
  };
}

/**
 * Startup Crash Recovery: Inspects the persistent update journal on startup
 * and recovers safely without ever deleting or corrupting business records.
 */
async function handleStartupCrashRecovery() {
  // 1. Process pending deferred activation scheduled prior to application restart
  const pending = getPendingActivation();
  if (pending && pending.status === 'PENDING_RESTART' && pending.target_version) {
    console.log(`[SupervisorEngine] Processing pending deferred activation for v${pending.target_version}...`);
    try {
      const { staging_dir, final_dir, target_version } = pending;
      if (fs.existsSync(staging_dir)) {
        makeTreeWritable(staging_dir);
        let activated = false;
        try {
          if (fs.existsSync(final_dir)) {
            makeTreeWritable(final_dir);
            fs.rmSync(final_dir, { recursive: true, force: true });
          }
          fs.renameSync(staging_dir, final_dir);
          activated = true;
        } catch (_) {
          fs.cpSync(staging_dir, final_dir, { recursive: true, force: true });
          activated = true;
          try { fs.rmSync(staging_dir, { recursive: true, force: true }); } catch (_) {}
        }

        if (activated) {
          activateRuntimeVersion(target_version);
          clearPendingActivation();
          updateJournal.recordTransition('COMPLETED', {
            target_version,
            operation: 'DEFERRED_ACTIVATION_FINALIZED_ON_STARTUP'
          });
          console.log(`[SupervisorEngine] ✓ Successfully finalized deferred activation for v${target_version}.`);
          return { status: 'DEFERRED_ACTIVATION_COMPLETED', version: target_version };
        }
      }
    } catch (err) {
      console.error(`[SupervisorEngine] Notice: Failed to finalize deferred activation on restart: ${err.message}`);
    }
  }

  const journal = updateJournal.readJournal();
  const state = journal.current_state;

  if (state === 'IDLE' || state === 'COMPLETED' || state === 'ROLLED_BACK') {
    return { status: 'NORMAL', state };
  }

  console.log(`[SupervisorEngine] Notice: Interrupted state detected on startup (${state}). Evaluating recovery...`);

  // Safe recovery for interrupted download or verification
  if (state === 'DISCOVERED' || state === 'DOWNLOADING' || state === 'DOWNLOADED' || state === 'VERIFYING') {
    updateJournal.recordTransition('IDLE', {
      operation: 'RECOVER_ABORTED_DOWNLOAD',
      error_details: 'Interrupted download cleaned up on reboot'
    });
    return { status: 'RECOVERED_TO_IDLE', state: 'IDLE' };
  }

  // Safe recovery for interrupted staging
  if (state === 'STAGED' || state === 'PRECHECKED') {
    cleanupAbandonedStagingDirectories(0);
    updateJournal.recordTransition('IDLE', {
      operation: 'RECOVER_ABORTED_STAGING',
      error_details: 'Interrupted staging directory cleared on reboot'
    });
    return { status: 'RECOVERED_TO_IDLE', state: 'IDLE' };
  }

  // Interrupted migration or activation requires careful non-destructive handling
  if (state === 'MIGRATING' || state === 'DRAINING' || state === 'ACTIVATING') {
    cleanupAbandonedStagingDirectories(0);
    const activeDir = getActiveRuntimeDirectory();
    updateJournal.recordTransition('IDLE', {
      operation: 'INTERRUPTED_CRITICAL_SECTION',
      error_details: `System rebooted while in state ${state}. Retained existing database and active runtime (${activeDir ? path.basename(activeDir) : 'base'}).`
    });
    return {
      status: 'RECOVERED_TO_IDLE',
      state: 'IDLE',
      message: `System safely recovered from interrupted ${state}. Active runtime is ${activeDir ? path.basename(activeDir) : 'base'}.`
    };
  }

  return { status: 'UNRESOLVED', state };
}

/**
 * Spawns an isolated runtime process for testing, health verification, or automatic restart.
 * Captures stdout and stderr to the persistent logs directory.
 */
function startRuntimeProcess(runtimeDir, options = {}) {
  const runtimeContract = require('./runtimeContract');
  const baseDataDir = dataPath.getDataDir();
  const logsDir = path.join(baseDataDir, 'logs');
  if (!fs.existsSync(logsDir)) {
    fs.mkdirSync(logsDir, { recursive: true });
  }

  const resolved = runtimeContract.resolveRuntimeCommand(runtimeDir);
  const logFile = path.join(logsDir, `runtime-${options.version || path.basename(runtimeDir)}.log`);
  const logStream = fs.createWriteStream(logFile, { flags: 'a' });

  const port = options.port || (4000 + Math.floor(Math.random() * 2000));
  const env = {
    ...process.env,
    PORT: String(port),
    HOST: '127.0.0.1',
    RETAIL_POS_DATA_DIR: baseDataDir,
    NODE_ENV: options.nodeEnv || process.env.NODE_ENV || 'test',
    ...options.env
  };

  const child = spawn(resolved.command, resolved.args, {
    cwd: resolved.cwd,
    env,
    stdio: ['ignore', 'pipe', 'pipe']
  });

  if (child.stdout) child.stdout.pipe(logStream);
  if (child.stderr) child.stderr.pipe(logStream);

  let exited = false;
  let exitCode = null;
  child.on('exit', (code) => {
    exited = true;
    exitCode = code;
  });

  return {
    child,
    port,
    logFile,
    hasExited: () => exited,
    getExitCode: () => exitCode,
    kill: async (timeoutMs = 3000) => {
      if (exited) return;
      try { child.kill('SIGTERM'); } catch (_) {}
      const start = Date.now();
      while (!exited && Date.now() - start < timeoutMs) {
        await new Promise(r => setTimeout(r, 100));
      }
      if (!exited) {
        try { child.kill('SIGKILL'); } catch (_) {}
      }
    }
  };
}

/**
 * Polls the runtime's /api/health endpoint until healthy or timeout.
 */
async function waitForRuntimeHealth(port, options = {}) {
  const timeoutMs = options.timeoutMs || 25000;
  const start = Date.now();
  const url = `http://127.0.0.1:${port}/api/health`;

  while (Date.now() - start < timeoutMs) {
    if (options.processHandle && options.processHandle.hasExited()) {
      throw new Error(`Runtime process terminated prematurely with exit code ${options.processHandle.getExitCode()}`);
    }

    try {
      const res = await new Promise((resolve, reject) => {
        const req = http.get(url, { timeout: 2000 }, (resp) => {
          let data = '';
          resp.on('data', chunk => { data += chunk; });
          resp.on('end', () => {
            try {
              resolve({ statusCode: resp.statusCode, body: JSON.parse(data) });
            } catch (_) {
              resolve({ statusCode: resp.statusCode, body: data });
            }
          });
        });
        req.on('error', reject);
        req.on('timeout', () => { req.destroy(); reject(new Error('Health probe timeout')); });
      });

      if (res.statusCode >= 200 && res.statusCode < 300) {
        if (options.expectedVersion && res.body && res.body.version) {
          if (res.body.version !== options.expectedVersion) {
            throw new Error(`VERSION_MISMATCH: Expected version ${options.expectedVersion} but got ${res.body.version}`);
          }
        }
        return { success: true, port, health: res.body };
      }
    } catch (_) {
      // Server not ready yet; wait and retry
    }

    await new Promise(r => setTimeout(r, 300));
  }

  throw new Error(`Runtime health check timed out after ${timeoutMs}ms at ${url}`);
}

/**
 * Safely stops a running runtime process with SIGTERM, falling back to SIGKILL.
 */
async function stopRuntimeProcess(handle, timeoutMs = 3000) {
  if (!handle) return;
  if (typeof handle.kill === 'function') {
    await handle.kill(timeoutMs);
    return;
  }
  const child = handle.child || handle;
  if (!child || child.killed || child.exitCode !== null) return;
  try {
    child.kill('SIGTERM');
    const start = Date.now();
    while (child.exitCode === null && Date.now() - start < timeoutMs) {
      await new Promise(r => setTimeout(r, 100));
    }
    if (child.exitCode === null) {
      try { child.kill('SIGKILL'); } catch (_) {}
    }
  } catch (_) {}
}

/**
 * Executes the complete 11-step application evolution release workflow:
 * 1. Release discovery / Manifest verification
 * 2. Cryptographic signature verification (Ed25519)
 * 3. Artifact download & SHA-256 verification
 * 4. Safe extraction & staging
 * 5. Runtime preflight contract verification
 * 6. Pre-migration snapshot verification
 * 7. Transactional database migration with invariant verifications
 * 8. Financial operation drain
 * 9. Runtime atomic activation (symlink / pointer)
 * 10. Runtime health verification
 * 11. Completion recording & restart preparation
 */
async function applyReleaseWorkflow(options = {}) {
  const currentVersion = options.currentVersion || require('../../package.json').version;
  let maintenanceHandle = null;
  let stagedDir = null;

  // Prevent concurrent update executions
  if (!acquireUpdateLock()) {
    updateJournal.recordTransition('WAITING_FOR_OPERATIONS', {
      error_details: 'Concurrent update execution rejected: an update is already in progress',
      operation: 'CONCURRENT_UPDATE_REJECTED'
    });
    return {
      success: false,
      status: 'CONCURRENT_UPDATE',
      message: 'Another software update operation is currently in progress. Please wait for it to complete.'
    };
  }

  try {
    // Step 1: Pre-flight check for active POS transactions
    if (financialCoordinator.isFinancialOperationActive()) {
      updateJournal.recordTransition('WAITING_FOR_OPERATIONS', {
        error_details: 'Active POS checkout or Khata transactions in progress',
        operation: 'APPLY_DEFERRED'
      });
      return {
        success: false,
        status: 'WAITING_FOR_OPERATIONS',
        message: 'Active cashier checkout or Khata transactions are in progress. Update deferred to protect business records.'
      };
    }

    // Step 2: Key Configuration & Manifest Verification
    const trustedKeys = require('./cryptoManifest').getTrustedPublicKeys();
    if (!trustedKeys || trustedKeys.length === 0) {
      updateJournal.recordTransition('FAILED', {
        error_details: 'No trusted release signing keys configured in trusted_keys/',
        operation: 'VERIFY_KEY_CONFIG'
      });
      throw new Error('CONFIG_ERROR: No trusted release signing keys configured in trusted_keys/. Updates cannot be verified.');
    }

    let manifest = options.manifest;
    let signature = options.signature;

    if (options.manifestUrl && options.signatureUrl) {
      const discovered = await discoverAndVerifyRelease(options.manifestUrl, options.signatureUrl, currentVersion);
      manifest = discovered.manifest;
      signature = discovered.signature;
    } else if (manifest && signature) {
      const isSignatureValid = verifyManifestSignature(manifest, signature);
      if (!isSignatureValid) {
        updateJournal.recordTransition('FAILED', {
          error_details: 'Cryptographic signature verification failed',
          operation: 'VERIFY_SIGNATURE'
        });
        throw new Error('SECURITY_ERROR: Release manifest signature is invalid or not signed by a trusted key.');
      }
      validateManifest(manifest, currentVersion, options);
    } else {
      updateJournal.recordTransition('FAILED', {
        error_details: 'Release is unsigned (missing manifest.json or manifest.sig)',
        operation: 'VERIFY_SIGNATURE'
      });
      throw new Error('SECURITY_ERROR: Unsigned release cannot be installed. A cryptographically signed manifest (manifest.json + manifest.sig) is required.');
    }

    // Step 3: Artifact Download & SHA-256 Checksum Verification
    let archivePath = options.packagePath;
    if (!archivePath || !fs.existsSync(archivePath)) {
      archivePath = await downloadAndVerifyArtifact(manifest);
    } else {
      const isDigestValid = verifyArtifactDigest(archivePath, manifest.artifact.sha256);
      if (!isDigestValid) {
        updateJournal.recordTransition('FAILED', {
          target_version: manifest.version,
          error_details: `SHA-256 mismatch for package ${manifest.artifact.filename}`,
          operation: 'VERIFY_SHA256'
        });
        throw new Error(`INTEGRITY_ERROR: Checksum mismatch for package ${manifest.artifact.filename}`);
      }
    }

    // Step 4 & 5: Safe Extraction, Staging & Preflight Contract Check
    stagedDir = await stageAndPreflightRuntime(manifest, archivePath);

    // Step 6: Backup Verification (when migrations are required)
    if (manifest.database && manifest.database.requires_migration) {
      const dbClient = options.dbClient || require('../db');
      updateJournal.recordTransition('BACKUP_VERIFIED', {
        target_version: manifest.version,
        operation: 'PREPARE_MIGRATION_BACKUP'
      });
      const backupRes = await createPreMigrationBackup(dbClient, manifest.version);
      if (!backupRes || !fs.existsSync(backupRes.backupPath)) {
        throw new Error('BACKUP_FAILED: Failed to create or verify pre-migration database snapshot.');
      }
    }

    // Step 7, 8, 9: Drain Financial Operations, Execute Migrations & Atomically Activate
    const activationRes = await drainAndActivateRuntime(manifest, {
      ...options,
      dbClient: options.dbClient || require('../db')
    });
    maintenanceHandle = activationRes.maintenance;

    // Step 10: Health Verification on Candidate Runtime (only if immediately activated)
    if (!activationRes.deferred) {
      const finalDir = path.join(getRuntimesDir(), `v${manifest.version}`);
      const healthContract = executeRuntimeContractCommand(finalDir, '--health');
      if (!healthContract.success) {
        await rollbackToPreviousRuntime();
        throw new Error(`HEALTH_CHECK_FAILED: Activated runtime v${manifest.version} failed health probe. Rollback executed.`);
      }
    }

    // Step 10b: Live Process Health Check & Auto-Restart (when requested)
    let runningCandidate = null;
    if (options.autoRestart) {
      try {
        runningCandidate = startRuntimeProcess(finalDir, {
          port: options.testPort,
          version: manifest.version,
          env: options.runtimeEnv
        });
        await waitForRuntimeHealth(runningCandidate.port, {
          timeoutMs: options.healthTimeoutMs || 15000,
          expectedVersion: manifest.version,
          processHandle: runningCandidate
        });
      } catch (healthErr) {
        if (runningCandidate) {
          await stopRuntimeProcess(runningCandidate);
        }
        const rollbackInfo = await rollbackToPreviousRuntime();

        if (options.restartPreviousOnFailure && rollbackInfo.runtimeDir) {
          const prevHandle = startRuntimeProcess(rollbackInfo.runtimeDir, {
            port: options.testPort,
            version: rollbackInfo.rolledBackTo,
            env: options.runtimeEnv
          });
          try {
            await waitForRuntimeHealth(prevHandle.port, {
              timeoutMs: 15000,
              expectedVersion: rollbackInfo.rolledBackTo,
              processHandle: prevHandle
            });
          } finally {
            await stopRuntimeProcess(prevHandle);
          }
        }

        throw new Error(`UPDATE_FAILED_ROLLED_BACK: Candidate runtime v${manifest.version} failed live health check: ${healthErr.message}. Automatically rolled back to v${rollbackInfo.rolledBackTo}.`);
      }
    }

    // Step 11: Finalize Release State & Record History
    const targetStatus = options.autoRestart ? 'COMPLETED' : 'RESTART_REQUIRED';
    updateJournal.recordTransition(targetStatus, {
      current_version: currentVersion,
      target_version: manifest.version,
      operation: options.autoRestart ? 'RELEASE_AUTO_RESTARTED' : 'RELEASE_ACTIVATION_COMPLETE'
    });

    try {
      const updateEngine = require('../updateEngine');
      updateEngine.recordUpdateHistory({
        previous_version: currentVersion,
        installed_version: manifest.version,
        update_source: options.source || 'general',
        status: 'SUCCESS',
        details: options.autoRestart
          ? `Release v${manifest.version} verified, activated, and auto-restarted successfully via supervisor.`
          : `Release v${manifest.version} verified and activated successfully via supervisor. Restart required to load.`
      });
      updateEngine.saveUpdateConfig({
        lastSuccessfulInstall: new Date().toISOString()
      });
      if (process.platform === 'win32') {
        updateEngine.setStagedWindowsUpdate({
          stagedDir: finalDir,
          version: manifest.version
        });
      }
    } catch (_) {}

    if (options.autoRestart && !options.keepRunning && runningCandidate) {
      await stopRuntimeProcess(runningCandidate);
    }

    return {
      success: true,
      status: targetStatus,
      version: manifest.version,
      deferred: !!activationRes.deferred,
      message: activationRes.deferred
        ? `Update v${manifest.version} staged and verified. Restart the application to finalize activation.`
        : (options.autoRestart
          ? `Update v${manifest.version} installed, verified, and running successfully.`
          : `Update v${manifest.version} installed and verified. Restart the application to load the new version.`),
      target_version: manifest.version,
      requires_restart: !options.autoRestart,
      processHandle: options.keepRunning ? runningCandidate : null
    };
  } catch (err) {
    if (maintenanceHandle && typeof maintenanceHandle.release === 'function') {
      try { maintenanceHandle.release(); } catch (_) {}
    }
    if (stagedDir && fs.existsSync(stagedDir)) {
      try { fs.rmSync(stagedDir, { recursive: true, force: true }); } catch (_) {}
    }
    throw err;
  } finally {
    releaseUpdateLock();
    if (maintenanceHandle && typeof maintenanceHandle.release === 'function') {
      try { maintenanceHandle.release(); } catch (_) {}
    }
    // Clean up abandoned staging or backup directories safely
    cleanupAbandonedStagingDirectories();
  }
}

module.exports = {
  supervisorState,
  isUpdateWorkflowActive,
  acquireUpdateLock,
  releaseUpdateLock,
  makeTreeWritable,
  safeRenameWithRetry,
  copyAndVerifyRuntime,
  scheduleDeferredActivation,
  getPendingActivation,
  clearPendingActivation,
  cleanupAbandonedStagingDirectories,
  promoteStagedRuntime,
  downloadFile,
  discoverAndVerifyRelease,
  downloadAndVerifyArtifact,
  stageAndPreflightRuntime,
  executeMigrationsForRelease,
  drainAndActivateRuntime,
  healthCheckAndCompleteRelease,
  rollbackToPreviousRuntime,
  handleStartupCrashRecovery,
  applyReleaseWorkflow,
  startRuntimeProcess,
  waitForRuntimeHealth,
  stopRuntimeProcess
};

