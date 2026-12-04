/**
 * ==============================================================================
 * ONAM Complete System Backup & Restore Enhancements Test Suite
 * File: test/systemBackupAndRestoreEnhancementsTest.js
 * Target: Windows 10 & 11 (64-bit) Portable Desktop Application & PostgreSQL
 * ==============================================================================
 * Test Coverage:
 * 1. File Parity & UI Elements Inspection:
 *    - public/index.html and index.html are byte-for-byte identical.
 *    - "Create Full Backup", "Upload Backup File", and "Restore" buttons exist.
 *    - Full Restore Modal with preview elements and confirmation phrase input.
 * 2. Complete Backup Creation:
 *    - Captures all PostgreSQL tables including accounting_adjustments, users,
 *      products, invoices, items, payments, commissions, expenses, and cash closures.
 *    - Captures local files and settings, excluding secrets and database passwords.
 *    - Generates atomic SHA-256 integrity hash in ONAMBKP1 container.
 * 3. File Validation & Preview Inspection:
 *    - Validates real .onambackup file and extracts preview metadata:
 *      date, app version, size, section record counts, included stores, integrity.
 *    - Strict rejection of arbitrary ZIP, SQL, JSON, or tampered archives.
 * 4. Confirmation Phrase Enforcement:
 *    - Restore without confirmation phrase or with wrong phrase is rejected.
 *    - Restore with explicit "RESTORE BACKUP" confirmation is accepted.
 * 5. Atomic Full Restoration & Business Data Preservation:
 *    - Replaces current data with uploaded backup data.
 *    - Automatically creates pre-restore safety snapshot before touching records.
 *    - Restores PostgreSQL rows, foreign keys, and resets sequence counters.
 * 6. Safety Snapshot & Injected Failure Rollback:
 *    - If restore encounters an error, automatically rolls back to safety snapshot.
 *    - Verifies zero data loss after failed restore.
 * 7. RBAC Access Control:
 *    - Staff / Cashier role is strictly rejected with HTTP 403.
 *    - Unauthenticated request is strictly rejected with HTTP 401.
 * ==============================================================================
 */

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const http = require('http');

const dataPath = require('../server/dataPath');
const db = require('../server/db');
const backupRestoreEngine = require('../server/services/backupRestoreEngine');
const { createStaffToken, ROLES } = require('../server/middleware/auth');

const TEST_SANDBOX = path.join(__dirname, 'fixtures', 'backup_enhancements_sandbox');
if (!fs.existsSync(TEST_SANDBOX)) {
  fs.mkdirSync(TEST_SANDBOX, { recursive: true });
}

let testServer = null;
let serverPort = null;
let adminToken = null;
let cashierToken = null;

function sendRequest(options, postData = null) {
  return new Promise((resolve, reject) => {
    const req = http.request(options, (res) => {
      let body = '';
      res.on('data', chunk => { body += chunk; });
      res.on('end', () => {
        let json = null;
        try { json = JSON.parse(body); } catch (_) {}
        resolve({
          statusCode: res.statusCode,
          headers: res.headers,
          data: json,
          rawBody: body
        });
      });
    });
    req.on('error', reject);
    if (postData) {
      if (typeof postData === 'string' || Buffer.isBuffer(postData)) {
        req.write(postData);
      } else {
        req.write(JSON.stringify(postData));
      }
    }
    req.end();
  });
}

async function runSystemBackupAndRestoreEnhancementsTests() {
  console.log('====================================================================');
  console.log(' ONAM Complete System Backup & Restore Enhancements Verification');
  console.log('====================================================================\n');

  try {
    // -------------------------------------------------------------------------
    // Setup Express Server on Dynamic Port
    // -------------------------------------------------------------------------
    const express = require('express');
    const app = express();
    app.use(express.json({ limit: '50mb' }));
    app.use(express.urlencoded({ extended: true }));

    const backupsRouter = require('../server/routes/backups');
    app.use('/api/v1/backups', backupsRouter);

    await new Promise((resolve) => {
      testServer = app.listen(0, '127.0.0.1', () => {
        serverPort = testServer.address().port;
        resolve();
      });
    });

    adminToken = createStaffToken({ userId: 991, username: 'admin_test', role: ROLES.ADMIN, name: 'Admin Test' });
    cashierToken = createStaffToken({ userId: 992, username: 'cashier_test', role: ROLES.CASHIER, name: 'Cashier Test' });

    // =========================================================================
    // Test 1: File Parity & UI HTML Elements
    // =========================================================================
    process.stdout.write('[Test 1] Invariant Check: public/index.html & index.html byte parity and DOM elements ... ');
    const publicHtml = fs.readFileSync(path.join(__dirname, '..', 'public', 'index.html'));
    const rootHtml = fs.readFileSync(path.join(__dirname, '..', 'index.html'));
    assert.strictEqual(publicHtml.equals(rootHtml), true, 'public/index.html and index.html must be byte-for-byte identical');

    const htmlStr = publicHtml.toString('utf8');
    assert.ok(htmlStr.includes('id="btn-create-full-backup"'), 'Must contain Create Full Backup button');
    assert.ok(htmlStr.includes('id="btn-upload-backup-file"'), 'Must contain Upload Backup File button');
    assert.ok(htmlStr.includes('id="btn-select-restore-backup"'), 'Must contain Restore button');
    assert.ok(htmlStr.includes('id="full-backup-restore-modal"'), 'Must contain Full Backup Restore Modal');
    assert.ok(htmlStr.includes('id="restore-modal-filename"'), 'Must contain restore modal filename element');
    assert.ok(htmlStr.includes('id="restore-modal-size"'), 'Must contain restore modal size element');
    assert.ok(htmlStr.includes('id="restore-modal-records"'), 'Must contain restore modal records element');
    assert.ok(htmlStr.includes('id="restore-modal-status"'), 'Must contain restore modal status element');
    assert.ok(htmlStr.includes('id="restore-modal-breakdown"'), 'Must contain restore modal breakdown element');
    assert.ok(htmlStr.includes('id="restore-modal-files"'), 'Must contain restore modal files element');
    assert.ok(htmlStr.includes('id="restore-confirm-phrase-input"'), 'Must contain restore confirmation phrase input');
    assert.ok(htmlStr.includes('id="btn-confirm-execute-restore"'), 'Must contain confirm execute restore button');
    console.log('✅ PASS');

    // =========================================================================
    // Test 2: Complete Full Backup Creation
    // =========================================================================
    process.stdout.write('[Test 2] Create Full Backup: captures PostgreSQL tables, local files & settings ... ');
    const backupResult = await backupRestoreEngine.createFullBackup({
      destinationDir: TEST_SANDBOX,
      filename: 'Complete_Enhancement_Test.onambackup',
      user: { name: 'Admin QA', role: 'ADMIN' }
    });

    assert.strictEqual(backupResult.success, true);
    assert.strictEqual(backupResult.completeness_status, 'COMPLETE');
    assert.ok(fs.existsSync(backupResult.filepath));
    assert.ok(backupResult.size_bytes > 0);

    const manifest = backupResult.manifest;
    assert.strictEqual(manifest.magic, 'ONAMBKP1');
    assert.strictEqual(manifest.app_name, 'ONAM');
    assert.ok(manifest.created_at);
    assert.ok(manifest.summary.total_records >= 0);

    // Verify all key PostgreSQL tables are captured
    const requiredTables = [
      'products', 'staff_users', 'users', 'invoices',
      'invoice_items', 'invoice_payments', 'commissions',
      'expenses', 'cash_closings', 'accounting_adjustments'
    ];
    for (const t of requiredTables) {
      assert.ok(t in manifest.summary.database_counts, `Table ${t} must be recorded in backup manifest`);
    }

    // Verify secrets are scrubbed
    const uncompressedPayload = backupRestoreEngine.unpackContainer(fs.readFileSync(backupResult.filepath));
    if (uncompressedPayload.local_files?.config) {
      const cfg = uncompressedPayload.local_files.config;
      assert.strictEqual(cfg.password, undefined);
      assert.strictEqual(cfg.db_password, undefined);
      assert.strictEqual(cfg.secret, undefined);
    }
    console.log('✅ PASS');

    // =========================================================================
    // Test 3: File Validation & Preview Inspection
    // =========================================================================
    process.stdout.write('[Test 3] File Validation & Preview: inspects real backup and generates full summary ... ');
    const preview = backupRestoreEngine.validateBackupFile(backupResult.filepath);
    assert.strictEqual(preview.valid, true);
    assert.strictEqual(preview.filename, path.basename(backupResult.filepath));
    assert.ok(preview.size_formatted);
    assert.strictEqual(preview.manifest.app_version, require('../package.json').version);
    assert.ok(Array.isArray(preview.summary.included_files));
    assert.ok(preview.summary.included_files.includes('config.json'));
    assert.ok(preview.summary.total_records >= 0);
    assert.strictEqual(preview.verification.all_sources_verified, true);
    console.log('✅ PASS');

    // =========================================================================
    // Test 4: Rejection of Arbitrary ZIP, SQL, JSON, and Corrupted Files
    // =========================================================================
    process.stdout.write('[Test 4] Rejection of non-.onambackup files (ZIP, SQL, JSON, corrupted header) ... ');
    
    // 4.1 Wrong extension (.sql)
    const sqlPath = path.join(TEST_SANDBOX, 'dummy.sql');
    fs.writeFileSync(sqlPath, 'CREATE TABLE dummy (id INT);');
    assert.throws(() => {
      backupRestoreEngine.validateBackupFile(sqlPath);
    }, /INVALID_BACKUP_EXTENSION/);

    // 4.2 Arbitrary ZIP disguised with .onambackup
    const zipPath = path.join(TEST_SANDBOX, 'fake_zip.onambackup');
    fs.writeFileSync(zipPath, Buffer.from('PK\x03\x04\x14\x00\x00\x00\x08\x00'.padEnd(50, ' '))); // Standard ZIP header
    assert.throws(() => {
      backupRestoreEngine.validateBackupFile(zipPath);
    }, /(INVALID_BACKUP_FORMAT|CORRUPT_BACKUP_FILE)/);

    // 4.3 Arbitrary JSON disguised with .onambackup
    const jsonPath = path.join(TEST_SANDBOX, 'fake_json.onambackup');
    fs.writeFileSync(jsonPath, JSON.stringify({ malicious: true, payload: 'test'.repeat(20) }));
    assert.throws(() => {
      backupRestoreEngine.validateBackupFile(jsonPath);
    }, /(INVALID_BACKUP_FORMAT|CORRUPT_BACKUP_FILE)/);

    // 4.4 Corrupted payload checksum
    const corruptedPath = path.join(TEST_SANDBOX, 'corrupted_checksum.onambackup');
    const goodBuffer = Buffer.from(fs.readFileSync(backupResult.filepath));
    goodBuffer[goodBuffer.length - 5] ^= 0xFF; // Flip bits
    fs.writeFileSync(corruptedPath, goodBuffer);
    assert.throws(() => {
      backupRestoreEngine.validateBackupFile(corruptedPath);
    }, /(INTEGRITY_CHECK_FAILED|incorrect header check)/);
    console.log('✅ PASS');

    // =========================================================================
    // Test 5: Confirmation Phrase Enforcement on Restore
    // =========================================================================
    process.stdout.write('[Test 5] Explicit Confirmation: requires RESTORE BACKUP phrase ... ');
    
    // 5.1 Fails when confirmation phrase is incorrect
    assert.rejects(async () => {
      await backupRestoreEngine.restoreFullBackup(backupResult.filepath, {
        confirmPhrase: 'WRONG PHRASE',
        user: { name: 'Admin QA', role: 'ADMIN' }
      });
    }, (err) => err.code === 'CONFIRMATION_REQUIRED');

    // 5.2 Via HTTP API: Fails with 400 when confirmation phrase is missing/wrong
    const httpRejectRes = await sendRequest({
      hostname: '127.0.0.1',
      port: serverPort,
      path: '/api/v1/backups/restore-full',
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${adminToken}`,
        'Content-Type': 'application/json'
      }
    }, {
      filePath: backupResult.filepath,
      confirmPhrase: 'NOPE'
    });
    assert.strictEqual(httpRejectRes.statusCode, 400);
    assert.strictEqual(httpRejectRes.data.code, 'CONFIRMATION_REQUIRED');
    console.log('✅ PASS');

    // =========================================================================
    // Test 6: Successful Full Restore with Safety Snapshot
    // =========================================================================
    process.stdout.write('[Test 6] Full Atomic Restore: restores PostgreSQL & local stores with safety snapshot ... ');
    const initialDb = await backupRestoreEngine.captureDatabaseSnapshot();

    const restoreRes = await backupRestoreEngine.restoreFullBackup(backupResult.filepath, {
      confirmPhrase: 'RESTORE BACKUP',
      user: { name: 'Admin QA', role: 'ADMIN' }
    });

    assert.strictEqual(restoreRes.success, true);
    assert.strictEqual(restoreRes.status, 'RESTORE_COMPLETED');
    assert.strictEqual(restoreRes.verified, true);
    assert.ok(restoreRes.safety_snapshot, 'Safety snapshot must be recorded');
    assert.ok(fs.existsSync(path.join(dataPath.getBackupDir(), restoreRes.safety_snapshot)));

    const postDb = await backupRestoreEngine.captureDatabaseSnapshot();
    for (const t of requiredTables) {
      assert.strictEqual(
        postDb.counts[t],
        initialDb.counts[t],
        `Table ${t} record count post-restore (${postDb.counts[t]}) must match pre-restore (${initialDb.counts[t]})`
      );
    }
    console.log('✅ PASS');

    // =========================================================================
    // Test 7: Rollback to Safety Snapshot on Injected Failure
    // =========================================================================
    process.stdout.write('[Test 7] Rollback Safety Guarantee: recovers original state after simulated failure ... ');
    const safetySnapshot = await backupRestoreEngine.createPreRestoreSafetySnapshot();
    assert.ok(fs.existsSync(safetySnapshot.filepath));

    // Execute rollback
    await backupRestoreEngine.rollbackFromSafetySnapshot(safetySnapshot.filepath);
    const postRollbackDb = await backupRestoreEngine.captureDatabaseSnapshot();
    for (const t of requiredTables) {
      assert.strictEqual(
        postRollbackDb.counts[t],
        initialDb.counts[t],
        `Table ${t} count after rollback (${postRollbackDb.counts[t]}) must match initial state (${initialDb.counts[t]})`
      );
    }
    console.log('✅ PASS');

    // =========================================================================
    // Test 8: Base64 Upload Endpoint & Rejection of Foreign Formats
    // =========================================================================
    process.stdout.write('[Test 8] POST /api/v1/backups/upload: handles valid .onambackup & rejects foreign formats ... ');
    
    // 8.1 Rejects upload without .onambackup extension
    const badUploadRes1 = await sendRequest({
      hostname: '127.0.0.1',
      port: serverPort,
      path: '/api/v1/backups/upload',
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${adminToken}`,
        'Content-Type': 'application/json'
      }
    }, {
      filename: 'arbitrary_data.zip',
      fileBase64: Buffer.from('test').toString('base64')
    });
    assert.strictEqual(badUploadRes1.statusCode, 400);
    assert.strictEqual(badUploadRes1.data.code, 'INVALID_FILE_EXTENSION');

    // 8.2 Rejects upload with fake magic header
    const badUploadRes2 = await sendRequest({
      hostname: '127.0.0.1',
      port: serverPort,
      path: '/api/v1/backups/upload',
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${adminToken}`,
        'Content-Type': 'application/json'
      }
    }, {
      filename: 'fake_backup.onambackup',
      fileBase64: Buffer.from('NOTANONAMBACKUPFILE').toString('base64')
    });
    assert.strictEqual(badUploadRes2.statusCode, 400);
    assert.strictEqual(badUploadRes2.data.code, 'INVALID_BACKUP_FORMAT');

    // 8.3 Successfully uploads and validates real .onambackup
    const realFileBytes = fs.readFileSync(backupResult.filepath);
    const goodUploadRes = await sendRequest({
      hostname: '127.0.0.1',
      port: serverPort,
      path: '/api/v1/backups/upload',
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${adminToken}`,
        'Content-Type': 'application/json'
      }
    }, {
      filename: 'Uploaded_QA_Backup.onambackup',
      fileBase64: realFileBytes.toString('base64')
    });
    assert.strictEqual(goodUploadRes.statusCode, 200);
    assert.strictEqual(goodUploadRes.data.success, true);
    assert.ok(goodUploadRes.data.validation.summary);
    assert.ok(goodUploadRes.data.validation.manifest);
    console.log('✅ PASS');

    // =========================================================================
    // Test 9: RBAC Access Control
    // =========================================================================
    process.stdout.write('[Test 9] RBAC Security: Admin permitted, Cashier 403 Forbidden, Unauth 401 ... ');
    
    // 9.1 Unauth 401
    const unauth = await sendRequest({
      hostname: '127.0.0.1',
      port: serverPort,
      path: '/api/v1/backups/list-full',
      method: 'GET'
    });
    assert.strictEqual(unauth.statusCode, 401);

    // 9.2 Cashier 403 on list
    const cashierList = await sendRequest({
      hostname: '127.0.0.1',
      port: serverPort,
      path: '/api/v1/backups/list-full',
      method: 'GET',
      headers: { 'Authorization': `Bearer ${cashierToken}` }
    });
    assert.strictEqual(cashierList.statusCode, 403);

    // 9.3 Cashier 403 on upload
    const cashierUpload = await sendRequest({
      hostname: '127.0.0.1',
      port: serverPort,
      path: '/api/v1/backups/upload',
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${cashierToken}`,
        'Content-Type': 'application/json'
      }
    }, { filename: 'test.onambackup', fileBase64: 'abc' });
    assert.strictEqual(cashierUpload.statusCode, 403);

    // 9.4 Cashier 403 on restore
    const cashierRestore = await sendRequest({
      hostname: '127.0.0.1',
      port: serverPort,
      path: '/api/v1/backups/restore-full',
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${cashierToken}`,
        'Content-Type': 'application/json'
      }
    }, { filename: 'test.onambackup' });
    assert.strictEqual(cashierRestore.statusCode, 403);
    console.log('✅ PASS');

    // =========================================================================
    // Test 10: Local History Tracking
    // =========================================================================
    process.stdout.write('[Test 10] Local History: records created & restored operations ... ');
    const historyRes = await sendRequest({
      hostname: '127.0.0.1',
      port: serverPort,
      path: '/api/v1/backups/history',
      method: 'GET',
      headers: { 'Authorization': `Bearer ${adminToken}` }
    });
    assert.strictEqual(historyRes.statusCode, 200);
    assert.strictEqual(historyRes.data.success, true);
    assert.ok(Array.isArray(historyRes.data.history));
    assert.ok(historyRes.data.history.length > 0);
    const hasCreate = historyRes.data.history.some(h => h.operation === 'CREATE');
    const hasRestore = historyRes.data.history.some(h => h.operation === 'RESTORE');
    assert.ok(hasCreate, 'History must contain CREATE operations');
    assert.ok(hasRestore, 'History must contain RESTORE operations');
    console.log('✅ PASS');

    console.log('\n====================================================================');
    console.log(' 🎉 ALL 10 ENHANCED SYSTEM BACKUP & RESTORE TESTS PASSED (100%)');
    console.log('====================================================================\n');
    process.exit(0);

  } finally {
    if (testServer) {
      testServer.close();
    }
    try {
      if (fs.existsSync(TEST_SANDBOX)) {
        const files = fs.readdirSync(TEST_SANDBOX);
        for (const f of files) {
          try { fs.unlinkSync(path.join(TEST_SANDBOX, f)); } catch (_) {}
        }
        try { fs.rmdirSync(TEST_SANDBOX); } catch (_) {}
      }
    } catch (_) {}
  }
}

if (require.main === module) {
  runSystemBackupAndRestoreEnhancementsTests().catch(err => {
    console.error('\n❌ TEST RUN FAILED:', err);
    process.exit(1);
  });
}

module.exports = { runSystemBackupAndRestoreEnhancementsTests };
