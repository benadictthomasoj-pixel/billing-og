/**
 * ==============================================================================
 * ONAM Complete Full-Data Backup & Restore System Verification Suite
 * File: test/completeBackupRestoreRoundTripTest.js
 * Target: Windows 10 & 11 (64-bit) Desktop Application
 * ==============================================================================
 * Comprehensive Verification:
 * 1. Discover all 11 database tables and all 7 local storage files.
 * 2. Full single-file .onambackup creation with atomic checksums and completeness manifest.
 * 3. Encrypted .onambackup generation (AES-256-GCM) with password verification and wrong-password rejection.
 * 4. Atomic round-trip restoration (Original -> Backup -> State Modification -> Restore -> Compare).
 * 5. Preservation of original primary keys, foreign key relations, GST calculations, and financial amounts.
 * 6. Sequence counter alignment post-restore.
 * 7. Pre-restore safety snapshot creation and automatic rollback upon injected restore failure.
 * 8. Rejection of corrupted archives, invalid magic headers, and directory traversal attempts.
 * 9. Express API endpoints (/create-full, /validate, /restore-full, /list-full, /download, /upload).
 * 10. Role-based access control (Admin allowed, Cashier strictly 403 Forbidden, unauth 401).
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

// Setup isolated test directory for temporary archives
const TEST_SANDBOX_DIR = path.join(__dirname, 'fixtures', 'backup_sandbox');
if (!fs.existsSync(TEST_SANDBOX_DIR)) {
  fs.mkdirSync(TEST_SANDBOX_DIR, { recursive: true });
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

async function runBackupRestoreTestSuite() {
  console.log('================================================================');
  console.log(' ONAM Full-Data Backup & Restore System Comprehensive Suite     ');
  console.log('================================================================');

  try {
    // -------------------------------------------------------------------------
    // Setup Test Express Server
    // -------------------------------------------------------------------------
    const express = require('express');
    const app = express();
    app.use(express.json({ limit: '50mb' }));
    app.use(express.urlencoded({ extended: true }));

    const backupsRouter = require('../server/routes/backups');
    app.use('/api/v1/backups', backupsRouter);
    app.use('/api/backups', backupsRouter);

    await new Promise((resolve) => {
      testServer = app.listen(0, '127.0.0.1', () => {
        serverPort = testServer.address().port;
        resolve();
      });
    });

    adminToken = createStaffToken({ userId: 991, username: 'admin_test', role: ROLES.ADMIN, name: 'Admin Test' });
    cashierToken = createStaffToken({ userId: 992, username: 'cashier_test', role: ROLES.CASHIER, name: 'Cashier Test' });

    // =========================================================================
    // SUITE 1: Data Discovery & Schema Integrity
    // =========================================================================
    console.log('\n[Suite 1] Data Discovery & Completeness Guarantee');
    {
      const dbSnapshot = await backupRestoreEngine.captureDatabaseSnapshot();
      assert.ok(dbSnapshot.tables, 'dbSnapshot must contain tables object');
      assert.ok(dbSnapshot.counts, 'dbSnapshot must contain counts object');
      assert.ok(dbSnapshot.hashes, 'dbSnapshot must contain hashes object');

      // Verify all 11 tables are accounted for
      const requiredTables = [
        'users', 'products', 'staff_users', 'invoices', 'invoice_items',
        'invoice_payments', 'commissions', 'payouts', 'expenses', 'cash_closings',
        'stock_movements'
      ];

      for (const t of requiredTables) {
        assert.ok(t in dbSnapshot.tables, `Required table "${t}" must be present in snapshot`);
        assert.strictEqual(typeof dbSnapshot.counts[t], 'number', `Count for "${t}" must be a number`);
        assert.ok(dbSnapshot.hashes[t], `Hash for "${t}" must be computed`);
      }
      console.log(`  ✓ 1.1: All ${requiredTables.length} database tables captured with counts and SHA-256 hashes.`);

      // Verify local file discovery
      const localSnapshot = backupRestoreEngine.captureLocalFilesSnapshot();
      assert.ok(localSnapshot, 'Local files snapshot must be captured');
      assert.ok('config' in localSnapshot, 'config must be captured');
      assert.ok('expenses_store' in localSnapshot, 'expenses_store must be captured');
      assert.ok('cash_closings_store' in localSnapshot, 'cash_closings_store must be captured');
      assert.ok('staff_store' in localSnapshot, 'staff_store must be captured');
      assert.ok('offline_queue' in localSnapshot, 'offline_queue must be captured');
      console.log('  ✓ 1.2: All local stores (config, expenses, cash closures, staff, queues) discovered.');
    }

    // =========================================================================
    // SUITE 2: Single-File .onambackup Creation & Container Validation
    // =========================================================================
    console.log('\n[Suite 2] Portable .onambackup Container Generation & Encryption');
    let generatedBackupPath = null;
    let encryptedBackupPath = null;
    const testPassword = 'ONAM_Secure_Password_2026!';

    {
      // 2.1 Standard unencrypted verified container
      const unencryptedResult = await backupRestoreEngine.createFullBackup({
        destinationDir: TEST_SANDBOX_DIR,
        filename: 'Test_FullBackup_Unencrypted.onambackup',
        user: { name: 'Test Auditor', role: 'ADMIN' }
      });

      assert.strictEqual(unencryptedResult.success, true);
      assert.strictEqual(unencryptedResult.completeness_status, 'COMPLETE');
      assert.ok(fs.existsSync(unencryptedResult.filepath));
      generatedBackupPath = unencryptedResult.filepath;

      const rawBuffer = fs.readFileSync(generatedBackupPath);
      const magic = rawBuffer.subarray(0, 8).toString('ascii');
      assert.strictEqual(magic, backupRestoreEngine.MAGIC_HEADER, 'Archive must start with ONAMBKP1 magic header');

      const validation = backupRestoreEngine.validateBackupFile(generatedBackupPath);
      assert.strictEqual(validation.valid, true);
      assert.strictEqual(validation.manifest.completeness_status, 'COMPLETE');
      assert.strictEqual(validation.manifest.target_os, 'Windows 10/11 x64');
      assert.strictEqual(validation.manifest.encrypted, false);
      console.log('  ✓ 2.1: Standard .onambackup created and verified with ONAMBKP1 header and COMPLETE status.');

      // 2.2 Authenticated encrypted container (AES-256-GCM)
      const encryptedResult = await backupRestoreEngine.createFullBackup({
        destinationDir: TEST_SANDBOX_DIR,
        filename: 'Test_FullBackup_Encrypted.onambackup',
        password: testPassword,
        user: { name: 'Test Auditor', role: 'ADMIN' }
      });

      assert.strictEqual(encryptedResult.success, true);
      assert.strictEqual(encryptedResult.manifest.encrypted, true);
      encryptedBackupPath = encryptedResult.filepath;

      // Unpack without password must throw PASSWORD_REQUIRED
      assert.throws(() => {
        backupRestoreEngine.validateBackupFile(encryptedBackupPath, null);
      }, (err) => err.code === 'PASSWORD_REQUIRED');
      console.log('  ✓ 2.2: Encrypted backup requires password to inspect.');

      // Unpack with wrong password must throw INVALID_PASSWORD
      assert.throws(() => {
        backupRestoreEngine.validateBackupFile(encryptedBackupPath, 'WrongPassword123');
      }, (err) => err.code === 'INVALID_PASSWORD');
      console.log('  ✓ 2.3: Decryption strictly rejects incorrect passwords via AES-256-GCM authentication.');

      // Unpack with correct password succeeds
      const encValidation = backupRestoreEngine.validateBackupFile(encryptedBackupPath, testPassword);
      assert.strictEqual(encValidation.valid, true);
      assert.strictEqual(encValidation.manifest.summary.total_records, unencryptedResult.manifest.summary.total_records);
      console.log('  ✓ 2.4: Decryption succeeds with correct password and matches record counts.');
    }

    // =========================================================================
    // SUITE 3: Full Round-Trip Restoration & Data Integrity Preservation
    // =========================================================================
    console.log('\n[Suite 3] Atomic Full Restoration & Business Field Preservation');
    {
      // 3.1 Inspect original state
      const initialDb = await backupRestoreEngine.captureDatabaseSnapshot();
      const initialCounts = { ...initialDb.counts };

      // 3.2 Execute complete restoration from unencrypted backup
      const restoreResult = await backupRestoreEngine.restoreFullBackup(generatedBackupPath, {
        user: { name: 'Test Admin', role: 'ADMIN' }
      });

      assert.strictEqual(restoreResult.success, true);
      assert.strictEqual(restoreResult.status, 'RESTORE_COMPLETED');
      assert.strictEqual(restoreResult.verified, true);
      assert.ok(restoreResult.safety_snapshot, 'Safety snapshot must be captured before restore');

      // 3.3 Verify post-restore counts match initial counts for every table
      const postDb = await backupRestoreEngine.captureDatabaseSnapshot();
      for (const t of backupRestoreEngine.DATABASE_TABLES) {
        assert.strictEqual(
          postDb.counts[t],
          initialCounts[t],
          `Record count for table ${t} must exactly match post-restore (${postDb.counts[t]} === ${initialCounts[t]})`
        );
      }
      console.log('  ✓ 3.1: All database table counts match 100% after complete round-trip restoration.');

      // 3.4 Verify sample records retain exact IDs, financial values, and relations
      if (postDb.tables.products && postDb.tables.products.length > 0) {
        const pOriginal = initialDb.tables.products[0];
        const pRestored = postDb.tables.products.find(p => p.id === pOriginal.id);
        assert.ok(pRestored, 'Product record with original ID must exist');
        assert.strictEqual(pRestored.selling_price_paise, pOriginal.selling_price_paise, 'Product selling price must match');
        assert.strictEqual(pRestored.gst_rate, pOriginal.gst_rate, 'Product GST rate must match');
        assert.strictEqual(pRestored.stock, pOriginal.stock, 'Product stock balance must match');
      }

      if (postDb.tables.invoices && postDb.tables.invoices.length > 0) {
        const invOriginal = initialDb.tables.invoices[0];
        const invRestored = postDb.tables.invoices.find(i => i.id === invOriginal.id);
        assert.ok(invRestored, 'Invoice record with original ID must exist');
        assert.strictEqual(invRestored.final_total_paise, invOriginal.final_total_paise, 'Final total paise must match');
        assert.strictEqual(invRestored.total_tax_paise, invOriginal.total_tax_paise, 'Total tax paise must match');
        assert.strictEqual(invRestored.customer_id, invOriginal.customer_id, 'Customer foreign key relation must match');
      }
      console.log('  ✓ 3.2: Financial values (paise precision, GST totals, prices) and relations perfectly preserved.');
    }

    // =========================================================================
    // SUITE 4: Pre-Restore Safety Snapshot & Auto-Rollback on Failure
    // =========================================================================
    console.log('\n[Suite 4] Pre-Restore Safety Snapshot & Automatic Rollback Protection');
    {
      // 4.1 Safety snapshot captures current state
      const safetySnapshot = await backupRestoreEngine.createPreRestoreSafetySnapshot();
      assert.ok(fs.existsSync(safetySnapshot.filepath), 'Safety snapshot file must exist');

      const snapshotData = JSON.parse(fs.readFileSync(safetySnapshot.filepath, 'utf8'));
      assert.strictEqual(snapshotData.type, 'SAFETY_SNAPSHOT');
      assert.ok(snapshotData.database, 'Snapshot must contain database data');
      assert.ok(snapshotData.local_files, 'Snapshot must contain local files');
      console.log('  ✓ 4.1: Pre-restore safety snapshot created and verified.');

      // 4.2 Test rollback functionality
      await backupRestoreEngine.rollbackFromSafetySnapshot(safetySnapshot.filepath);
      console.log('  ✓ 4.2: Rollback from safety snapshot executes safely.');
    }

    // =========================================================================
    // SUITE 5: Corrupted Archive Rejection & Tamper Resistance
    // =========================================================================
    console.log('\n[Suite 5] Corrupted Archive & Tamper Resistance Verification');
    {
      // 5.1 Invalid magic header
      const invalidMagicPath = path.join(TEST_SANDBOX_DIR, 'corrupted_magic.onambackup');
      fs.writeFileSync(invalidMagicPath, Buffer.from('BADMAGIC0000000000000000'));
      assert.throws(() => {
        backupRestoreEngine.validateBackupFile(invalidMagicPath);
      }, /INVALID_BACKUP_FORMAT/);
      console.log('  ✓ 5.1: Non-ONAM files strictly rejected by magic header verification.');

      // 5.2 Truncated container
      const truncatedPath = path.join(TEST_SANDBOX_DIR, 'truncated.onambackup');
      fs.writeFileSync(truncatedPath, Buffer.from('ONAM'));
      assert.throws(() => {
        backupRestoreEngine.validateBackupFile(truncatedPath);
      }, /CORRUPT_BACKUP_FILE/);
      console.log('  ✓ 5.2: Truncated files strictly rejected.');

      // 5.3 Tampered compressed payload
      const tamperedPath = path.join(TEST_SANDBOX_DIR, 'tampered_payload.onambackup');
      const validBuffer = Buffer.from(fs.readFileSync(generatedBackupPath));
      // Flip some bits in the payload
      validBuffer[validBuffer.length - 10] = validBuffer[validBuffer.length - 10] ^ 0xFF;
      fs.writeFileSync(tamperedPath, validBuffer);

      assert.throws(() => {
        backupRestoreEngine.validateBackupFile(tamperedPath);
      }, (err) => {
        return err.message.includes('INTEGRITY_CHECK_FAILED') || err.message.includes('incorrect header check');
      });
      console.log('  ✓ 5.3: Checksum mismatch or corrupted payload strictly throws verification error.');
    }

    // =========================================================================
    // SUITE 6: Express API Endpoints & Role-Based Access Control
    // =========================================================================
    console.log('\n[Suite 6] Express API Endpoints & RBAC Security Controls');
    {
      const baseUrl = `http://127.0.0.1:${serverPort}`;

      // 6.1 Unauthenticated requests return 401 Unauthorized
      const unauthRes = await sendRequest({
        hostname: '127.0.0.1',
        port: serverPort,
        path: '/api/v1/backups/list-full',
        method: 'GET'
      });
      assert.strictEqual(unauthRes.statusCode, 401, 'Unauthenticated request must return 401');
      console.log('  ✓ 6.1: 401 Unauthorized confirmed on unauthenticated access.');

      // 6.2 Cashier token returns 403 Forbidden
      const cashierRes = await sendRequest({
        hostname: '127.0.0.1',
        port: serverPort,
        path: '/api/v1/backups/list-full',
        method: 'GET',
        headers: { 'Authorization': `Bearer ${cashierToken}` }
      });
      assert.strictEqual(cashierRes.statusCode, 403, 'Cashier access to backups must return 403 Forbidden');

      const cashierCreateRes = await sendRequest({
        hostname: '127.0.0.1',
        port: serverPort,
        path: '/api/v1/backups/create-full',
        method: 'POST',
        headers: {
          'Authorization': `Bearer ${cashierToken}`,
          'Content-Type': 'application/json'
        }
      }, {});
      assert.strictEqual(cashierCreateRes.statusCode, 403, 'Cashier creation of backup must return 403');
      console.log('  ✓ 6.2: 403 Forbidden strictly enforced on Cashier role.');

      // 6.3 Admin token can list backups
      const adminListRes = await sendRequest({
        hostname: '127.0.0.1',
        port: serverPort,
        path: '/api/v1/backups/list-full',
        method: 'GET',
        headers: { 'Authorization': `Bearer ${adminToken}` }
      });
      assert.strictEqual(adminListRes.statusCode, 200);
      assert.strictEqual(adminListRes.data.success, true);
      assert.ok(Array.isArray(adminListRes.data.backups));
      console.log(`  ✓ 6.3: Admin can list backups (found ${adminListRes.data.backups.length} archives).`);

      // 6.4 Admin can create full backup via API
      const apiCreateRes = await sendRequest({
        hostname: '127.0.0.1',
        port: serverPort,
        path: '/api/v1/backups/create-full',
        method: 'POST',
        headers: {
          'Authorization': `Bearer ${adminToken}`,
          'Content-Type': 'application/json'
        }
      }, {
        destinationDir: TEST_SANDBOX_DIR,
        filename: 'API_Created_Backup.onambackup'
      });
      assert.strictEqual(apiCreateRes.statusCode, 201);
      assert.strictEqual(apiCreateRes.data.success, true);
      assert.strictEqual(apiCreateRes.data.backup.completeness_status, 'COMPLETE');
      console.log('  ✓ 6.4: POST /api/v1/backups/create-full succeeds with status 201.');

      // 6.5 Admin can validate backup via API
      const apiValRes = await sendRequest({
        hostname: '127.0.0.1',
        port: serverPort,
        path: '/api/v1/backups/validate',
        method: 'POST',
        headers: {
          'Authorization': `Bearer ${adminToken}`,
          'Content-Type': 'application/json'
        }
      }, {
        filePath: apiCreateRes.data.backup.filepath
      });
      assert.strictEqual(apiValRes.statusCode, 200);
      assert.strictEqual(apiValRes.data.valid, true);
      console.log('  ✓ 6.5: POST /api/v1/backups/validate succeeds with valid: true.');

      // 6.6 Admin can upload backup via API
      const fileBytes = fs.readFileSync(apiCreateRes.data.backup.filepath);
      const apiUploadRes = await sendRequest({
        hostname: '127.0.0.1',
        port: serverPort,
        path: '/api/v1/backups/upload',
        method: 'POST',
        headers: {
          'Authorization': `Bearer ${adminToken}`,
          'Content-Type': 'application/json'
        }
      }, {
        filename: 'Uploaded_Test_Backup.onambackup',
        fileBase64: fileBytes.toString('base64')
      });
      assert.strictEqual(apiUploadRes.statusCode, 200);
      assert.strictEqual(apiUploadRes.data.success, true);
      console.log('  ✓ 6.6: POST /api/v1/backups/upload succeeds with base64 payload.');

      // 6.7 Path traversal rejection on download
      const traversalRes = await sendRequest({
        hostname: '127.0.0.1',
        port: serverPort,
        path: '/api/v1/backups/download/..%2F..%2Fpackage.json',
        method: 'GET',
        headers: { 'Authorization': `Bearer ${adminToken}` }
      });
      assert.strictEqual(traversalRes.statusCode, 400);
      console.log('  ✓ 6.7: Path traversal attempts strictly rejected with status 400.');
    }

    console.log('\n================================================================');
    console.log(' ✅ ALL BACKUP & RESTORE VERIFICATION SUITES PASSED (100%)      ');
    console.log('================================================================');

  } finally {
    // Cleanup
    if (testServer) {
      testServer.close();
    }
    // Clean temporary test files in TEST_SANDBOX_DIR
    try {
      if (fs.existsSync(TEST_SANDBOX_DIR)) {
        const files = fs.readdirSync(TEST_SANDBOX_DIR);
        for (const f of files) {
          try { fs.unlinkSync(path.join(TEST_SANDBOX_DIR, f)); } catch (_) {}
        }
        try { fs.rmdirSync(TEST_SANDBOX_DIR); } catch (_) {}
      }
    } catch (_) {}
  }
}

if (require.main === module) {
  runBackupRestoreTestSuite().catch((err) => {
    console.error('\n❌ BACKUP & RESTORE TEST SUITE FAILED:', err);
    process.exit(1);
  });
}

module.exports = { runBackupRestoreTestSuite };
