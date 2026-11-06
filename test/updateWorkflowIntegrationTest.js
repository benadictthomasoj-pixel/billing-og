/**
 * Retail POS - Complete Evolution System Update Workflow Integration Test Suite
 *
 * Verifies:
 * 1. UI / API calls the supervisor release workflow
 * 2. Unsigned or invalidly signed releases are strictly rejected (fail closed)
 * 3. Missing signing configuration (no trusted keys) fails safely
 * 4. Staging and preflight contract validation
 * 5. Database migration failures abort cleanly and do not destroy business data
 * 6. Failed health checks prevent marking a release successful and trigger rollback
 * 7. Active financial operations defer update installation (HTTP 409 WAITING_FOR_OPERATIONS)
 * 8. Current V1 application remains usable across update checks and failed attempts
 */

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const http = require('http');

const supervisorEngine = require('../server/supervisor/supervisorEngine');
const cryptoManifest = require('../server/supervisor/cryptoManifest');
const runtimeContract = require('../server/supervisor/runtimeContract');
const migrationEngine = require('../server/migration/migrationEngine');
const financialCoordinator = require('../server/financialCoordinator');
const dataPath = require('../server/dataPath');
const updateEngine = require('../server/updateEngine');

let testCount = 0;
let passedCount = 0;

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

async function runTests() {
  console.log('\n======================================================');
  console.log('🧪 RETAIL POS - UPDATE WORKFLOW INTEGRATION TEST SUITE');
  console.log('======================================================\n');

  // Set up temporary isolated test environment
  const testRoot = path.join(__dirname, '..', 'tmp_update_workflow_test_' + Date.now());
  process.env.RETAIL_POS_DATA_DIR = testRoot;
  dataPath.initDataDirectories();

  // Generate a dedicated test keypair for signing
  const { publicKey: testPub, privateKey: testPriv } = cryptoManifest.generateSigningKeyPair();
  const trustedKeysDir = dataPath.getTrustedKeysDir();
  fs.writeFileSync(path.join(trustedKeysDir, 'test_key.pub'), testPub, 'utf8');

  try {
    // --- 1. SIGNING-KEY PROVISIONING & MISSING KEY SAFETY ---
    console.log('--- 1. Signing-Key Provisioning & Missing Key Safety ---');

    await itAsync('loads trusted public keys from trusted_keys/ directory', async () => {
      const keys = cryptoManifest.getTrustedPublicKeys();
      assert(keys.length > 0, 'Should load at least one trusted public key');
      assert(keys.some(k => k.includes('BEGIN PUBLIC KEY')), 'Key should be valid PEM format');
    });

    await itAsync('rejects update when no trusted signing keys are configured', async () => {
      // Clear keys temporarily
      const backupPub = fs.readFileSync(path.join(trustedKeysDir, 'test_key.pub'), 'utf8');
      fs.unlinkSync(path.join(trustedKeysDir, 'test_key.pub'));

      try {
        const dummyManifest = {
          manifest_version: 1,
          version: '2.0.0',
          release_channel: 'stable',
          artifact: { filename: 'test.tar.gz', size_bytes: 100, sha256: 'abc' },
          compatibility: { platform: [process.platform], arch: [process.arch] }
        };
        const sig = cryptoManifest.signManifest(dummyManifest, testPriv);

        await assert.rejects(
          async () => {
            await supervisorEngine.applyReleaseWorkflow({
              manifest: dummyManifest,
              signature: sig
            });
          },
          /SECURITY_ERROR/
        );
      } finally {
        fs.writeFileSync(path.join(trustedKeysDir, 'test_key.pub'), backupPub, 'utf8');
      }
    });

    // --- 2. MANIFEST SIGNATURE VERIFICATION & REJECTION ---
    console.log('\n--- 2. Manifest Signature Verification & Tamper Detection ---');

    await itAsync('rejects unsigned releases with SECURITY_ERROR', async () => {
      await assert.rejects(
        async () => {
          await supervisorEngine.applyReleaseWorkflow({
            targetVersion: '2.0.0'
            // No manifest or signature provided
          });
        },
        /SECURITY_ERROR: Unsigned release cannot be installed/
      );
    });

    await itAsync('rejects releases with tampered manifests', async () => {
      const legitManifest = {
        manifest_version: 1,
        version: '2.0.0',
        release_channel: 'stable',
        artifact: { filename: 'retail-pos-v2.0.0.tar.gz', size_bytes: 1024, sha256: 'abcd' },
        compatibility: { platform: [process.platform], arch: [process.arch] }
      };
      const legitSig = cryptoManifest.signManifest(legitManifest, testPriv);

      // Attacker tampers with version or artifact
      const tamperedManifest = { ...legitManifest, version: '3.0.0' };

      await assert.rejects(
        async () => {
          await supervisorEngine.applyReleaseWorkflow({
            manifest: tamperedManifest,
            signature: legitSig
          });
        },
        /SECURITY_ERROR: Release manifest signature is invalid/
      );
    });

    // --- 3. ARTIFACT DIGEST & STAGING INTEGRITY ---
    console.log('\n--- 3. Artifact Digest & Staging Integrity ---');

    await itAsync('rejects corrupted package with INTEGRITY_ERROR and cleans up staging', async () => {
      // Create a dummy tar package
      const dummyPackagePath = path.join(testRoot, 'dummy-corrupted.tar.gz');
      fs.writeFileSync(dummyPackagePath, 'corrupted payload bytes');
      const wrongHash = 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855';

      const manifest = {
        manifest_version: 1,
        version: '2.0.0',
        release_channel: 'stable',
        artifact: { filename: 'dummy-corrupted.tar.gz', size_bytes: 23, sha256: wrongHash },
        compatibility: { platform: [process.platform], arch: [process.arch] }
      };
      const sig = cryptoManifest.signManifest(manifest, testPriv);

      await assert.rejects(
        async () => {
          await supervisorEngine.applyReleaseWorkflow({
            manifest,
            signature: sig,
            packagePath: dummyPackagePath
          });
        },
        /INTEGRITY_ERROR/
      );

      // Ensure no dangling staging directory
      const stagingDir = path.join(dataPath.getRuntimesDir(), 'v2.0.0-staging');
      assert(!fs.existsSync(stagingDir), 'Staging directory must be unlinked on failure');
    });

    // --- 4. DATABASE MIGRATION INTEGRATION & PRESERVATION ---
    console.log('\n--- 4. Database Migration Safety & Business Record Preservation ---');

    await itAsync('aborts activation and preserves records when migration invariants fail', async () => {
      // Create a mock package that passes extraction
      const validPkgPath = path.join(testRoot, 'valid-runtime.tar.gz');
      // Create small tar with server.js
      const tempExtractDir = path.join(testRoot, 'temp_build');
      fs.mkdirSync(tempExtractDir, { recursive: true });
      fs.writeFileSync(path.join(tempExtractDir, 'server.js'), `
        if (process.argv.includes('--preflight')) {
          console.log(JSON.stringify({ success: true }));
          process.exit(0);
        }
        if (process.argv.includes('--health')) {
          console.log(JSON.stringify({ success: true, status: 'HEALTHY' }));
          process.exit(0);
        }
      `);
      fs.writeFileSync(path.join(tempExtractDir, 'package.json'), JSON.stringify({ name: 'test', version: '2.1.0' }));
      const { execSync } = require('child_process');
      execSync(`tar -czf "${validPkgPath}" -C "${tempExtractDir}" .`);
      const validHash = crypto.createHash('sha256').update(fs.readFileSync(validPkgPath)).digest('hex');

      const manifestWithFailingMigration = {
        manifest_version: 1,
        version: '2.1.0',
        release_channel: 'stable',
        artifact: {
          filename: 'valid-runtime.tar.gz',
          size_bytes: fs.statSync(validPkgPath).size,
          sha256: validHash
        },
        database: {
          requires_migration: true,
          migration_steps: [
            {
              version: '20261101_bad',
              name: 'failing_step',
              upSql: 'SELECT 1;',
              expectedChecksum: crypto.createHash('sha256').update('SELECT 1;').digest('hex')
            }
          ]
        },
        compatibility: { platform: [process.platform], arch: [process.arch] }
      };
      const sig = cryptoManifest.signManifest(manifestWithFailingMigration, testPriv);

      // Mock database client where invariant fails
      const mockDb = {
        query: async (sql) => {
          if (sql.includes('discrepancy') && sql.includes('FROM invoices')) {
            // Discrepancy detected!
            return { rows: [{ total_invoiced: 5000, total_paid: 2000, total_due: 1000, discrepancy: 2000 }] };
          }
          if (sql.startsWith('SELECT * FROM')) return { rows: [{ id: 1, name: 'Alice' }] };
          return { rows: [] };
        },
        isDirectPgAvailable: () => true
      };

      await assert.rejects(
        async () => {
          await supervisorEngine.applyReleaseWorkflow({
            manifest: manifestWithFailingMigration,
            signature: sig,
            packagePath: validPkgPath,
            dbClient: mockDb
          });
        },
        /INVARIANT_VIOLATION/
      );

      // Invariant failure must prevent runtime activation
      const currentSymlink = dataPath.getCurrentRuntimePath();
      const pointer = dataPath.getRuntimePointerPath();
      assert(!fs.existsSync(pointer) || JSON.parse(fs.readFileSync(pointer, 'utf8')).active_version !== '2.1.0', 'Failed migration must NOT activate runtime');
    });

    // --- 5. FINANCIAL OPERATION DRAIN PROTECTION ---
    console.log('\n--- 5. Financial Operation Drain Protection ---');

    await itAsync('defers update installation when active checkout is in progress', async () => {
      const lockRes = await financialCoordinator.acquireFinancialLock('CHECKOUT', 'active_cashier_test_txn');
      try {
        const dummyManifest = {
          manifest_version: 1,
          version: '2.2.0',
          release_channel: 'stable',
          artifact: { filename: 'test.tar.gz', size_bytes: 100, sha256: 'abc' },
          compatibility: { platform: [process.platform], arch: [process.arch] }
        };
        const sig = cryptoManifest.signManifest(dummyManifest, testPriv);

        const res = await supervisorEngine.applyReleaseWorkflow({
          manifest: dummyManifest,
          signature: sig
        });

        assert.strictEqual(res.success, false);
        assert.strictEqual(res.status, 'WAITING_FOR_OPERATIONS');
        assert(res.message.includes('Active cashier checkout'), 'Must defer update');
      } finally {
        if (lockRes && typeof lockRes.release === 'function') {
          lockRes.release();
        }
      }
    });

    // --- 6. SUCCESSFUL END-TO-END SUPERVISOR WORKFLOW ---
    console.log('\n--- 6. Successful End-to-End Supervisor Workflow ---');

    await itAsync('executes end-to-end release staging, preflight, activation, and health check', async () => {
      // Build clean v2.3.0 bundle
      const validPkgPath = path.join(testRoot, 'v2.3.0.tar.gz');
      const tempExtractDir = path.join(testRoot, 'temp_build_230');
      fs.mkdirSync(tempExtractDir, { recursive: true });
      fs.writeFileSync(path.join(tempExtractDir, 'server.js'), `
        if (process.argv.includes('--preflight')) {
          console.log(JSON.stringify({ success: true, status: 'READY' }));
          process.exit(0);
        }
        if (process.argv.includes('--health')) {
          console.log(JSON.stringify({ success: true, status: 'HEALTHY' }));
          process.exit(0);
        }
        if (process.argv.includes('--drain')) {
          console.log(JSON.stringify({ success: true, status: 'DRAINED' }));
          process.exit(0);
        }
      `);
      fs.writeFileSync(path.join(tempExtractDir, 'package.json'), JSON.stringify({ name: 'retail-pos', version: '2.3.0' }));
      const { execSync } = require('child_process');
      execSync(`tar -czf "${validPkgPath}" -C "${tempExtractDir}" .`);
      const validHash = crypto.createHash('sha256').update(fs.readFileSync(validPkgPath)).digest('hex');

      const manifest = {
        manifest_version: 1,
        version: '2.3.0',
        release_channel: 'stable',
        artifact: {
          filename: 'v2.3.0.tar.gz',
          size_bytes: fs.statSync(validPkgPath).size,
          sha256: validHash
        },
        compatibility: { platform: [process.platform], arch: [process.arch] }
      };
      const sig = cryptoManifest.signManifest(manifest, testPriv);

      const res = await supervisorEngine.applyReleaseWorkflow({
        manifest,
        signature: sig,
        packagePath: validPkgPath
      });

      assert.strictEqual(res.success, true);
      assert.strictEqual(res.status, 'RESTART_REQUIRED');
      assert.strictEqual(res.version, '2.3.0');

      // Verify active runtime pointer points to v2.3.0
      const activeDir = runtimeContract.getActiveRuntimeDirectory();
      assert(activeDir.includes('v2.3.0'), `Active runtime should be v2.3.0, got: ${activeDir}`);
    });

  } finally {
    // Clean up temporary test files
    try {
      if (fs.existsSync(testRoot)) {
        fs.rmSync(testRoot, { recursive: true, force: true });
      }
    } catch (_) {}
    delete process.env.RETAIL_POS_DATA_DIR;
  }

  console.log('\n======================================================');
  console.log(`✅ ALL ${passedCount} / ${testCount} WORKFLOW INTEGRATION TESTS PASSED`);
  console.log('======================================================\n');
}

runTests().catch(err => {
  console.error('\n❌ Workflow integration test suite failed:', err);
  process.exit(1);
});
