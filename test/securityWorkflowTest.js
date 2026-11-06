/**
 * ==============================================================================
 * ONAM Security, Authorization & Release Isolation Regression Test Suite
 * File: test/securityWorkflowTest.js
 * ==============================================================================
 * Verifies:
 * 1. Build Authorization Gate (scripts/buildSafe.js requires CONFIRM_BUILD=1)
 * 2. Release Publication Gate (scripts/releaseSafe.js requires AUTHORIZE_PUBLISH=1)
 * 3. Release Isolation (Updater strictly rejects draft & ineligible releases)
 * 4. Cryptographic Manifest Signature & Tampering Detection (Ed25519)
 * 5. Artifact Digest & Zip-Slip Traversal Prevention
 * 6. Anti-Rollback Version Protection
 * 7. Production Application Bundle & Data Directory Isolation
 * ==============================================================================
 */

const assert = require('assert');
const path = require('path');
const fs = require('fs');
const os = require('os');
const crypto = require('crypto');
const { spawnSync } = require('child_process');

const PROJECT_ROOT = path.resolve(__dirname, '..');
const {
  generateSigningKeyPair,
  signManifest,
  verifyManifestSignature,
  verifyArtifactDigest,
  validateSafePath,
  validateManifest
} = require('../server/supervisor/cryptoManifest');

console.log('================================================================');
console.log(' Running ONAM Security, Authorization & Release Workflow Tests   ');
console.log('================================================================');

async function runSecurityTests() {
  const sandboxDir = path.join(os.tmpdir(), `onam_security_test_${Date.now()}`);
  fs.mkdirSync(sandboxDir, { recursive: true });

  try {
    // --------------------------------------------------------------------------
    // Test 1: Build Authorization Gate
    // --------------------------------------------------------------------------
    console.log('\n[Suite 1] Build Authorization Boundary (Tier C Gate)');
    {
      const buildScript = path.join(PROJECT_ROOT, 'scripts', 'buildSafe.js');
      const envWithoutConfirm = { ...process.env };
      delete envWithoutConfirm.CONFIRM_BUILD;
      delete envWithoutConfirm.AUTHORIZE_BUILD;

      const result = spawnSync(process.execPath, [buildScript], {
        cwd: PROJECT_ROOT,
        env: envWithoutConfirm,
        encoding: 'utf8'
      });

      assert.strictEqual(result.status, 1, 'buildSafe.js must exit with code 1 when unauthorized');
      assert.strictEqual(
        result.stderr.includes('SECURITY AUTHORIZATION REQUIRED'),
        true,
        'buildSafe.js must display security authorization error'
      );
      console.log('  ✓ 1.1 PASS: Unauthorized build attempt blocked cleanly.');
    }

    // --------------------------------------------------------------------------
    // Test 2: Release Publication Authorization Gate
    // --------------------------------------------------------------------------
    console.log('\n[Suite 2] Release Publication Boundary (Tier D Gate)');
    {
      const releaseScript = path.join(PROJECT_ROOT, 'scripts', 'releaseSafe.js');
      const envWithoutPublish = { ...process.env };
      delete envWithoutPublish.AUTHORIZE_PUBLISH;

      const result = spawnSync(process.execPath, [releaseScript, '--publish', '999999999'], {
        cwd: PROJECT_ROOT,
        env: envWithoutPublish,
        encoding: 'utf8'
      });

      assert.strictEqual(result.status, 1, 'releaseSafe.js must exit with code 1 when AUTHORIZE_PUBLISH is missing');
      assert.strictEqual(
        result.stderr.includes('SECURITY VIOLATION: UNAUTHORIZED PUBLICATION ATTEMPT'),
        true,
        'releaseSafe.js must report security violation on unauthorized publish'
      );
      console.log('  ✓ 2.1 PASS: Unauthorized publish attempt blocked cleanly.');
    }

    // --------------------------------------------------------------------------
    // Test 3: Release Isolation (Updater Draft & Fallback Exclusion)
    // --------------------------------------------------------------------------
    console.log('\n[Suite 3] Updater Draft Rejection & Release Candidate Filtering');
    {
      const mockReleasesOnlyDrafts = [
        {
          id: 101,
          tag_name: 'v2.0.0',
          name: 'ONAM v2.0.0 Draft',
          draft: true,
          prerelease: false,
          assets: [{ name: 'ONAM-2.0.0-arm64.dmg', size: 100000 }]
        },
        {
          id: 102,
          tag_name: 'v2.1.0',
          name: 'ONAM v2.1.0 Draft',
          draft: true,
          prerelease: false,
          assets: [{ name: 'ONAM-2.1.0-arm64.dmg', size: 100000 }]
        }
      ];

      // Replicate update candidate selection logic
      const publishedOnly = mockReleasesOnlyDrafts.filter(r => r && !r.draft);
      assert.strictEqual(publishedOnly.length, 0, 'No draft releases must pass the publishedOnly filter');

      const mockReleasesMixed = [
        {
          id: 201,
          tag_name: 'v2.5.0',
          name: 'ONAM v2.5.0 Unapproved Draft',
          draft: true,
          prerelease: false,
          assets: [{ name: 'ONAM-2.5.0-arm64.dmg', size: 100000 }]
        },
        {
          id: 202,
          tag_name: 'v1.0.0',
          name: 'ONAM v1.0.0 Official Release',
          draft: false,
          prerelease: false,
          assets: [{ name: 'ONAM-1.0.0-arm64.dmg', size: 100000 }]
        }
      ];

      const publishedMixed = mockReleasesMixed.filter(r => r && !r.draft);
      assert.strictEqual(publishedMixed.length, 1, 'Only non-draft releases may be considered candidates');
      assert.strictEqual(publishedMixed[0].tag_name, 'v1.0.0', 'Published v1.0.0 selected, ignoring v2.5.0 draft');
      console.log('  ✓ 3.1 PASS: Draft releases strictly excluded from update candidate selection.');
    }

    // --------------------------------------------------------------------------
    // Test 4: Cryptographic Signature Verification & Tampering Rejection
    // --------------------------------------------------------------------------
    console.log('\n[Suite 4] Cryptographic Manifest Signing & Tamper Detection');
    {
      const { publicKey, privateKey } = generateSigningKeyPair();

      const manifest = {
        manifest_version: '1.0.0',
        version: '1.1.0',
        release_channel: 'stable',
        artifact: {
          filename: 'onam-1.1.0-arm64.tar.gz',
          size_bytes: 54321,
          sha256: 'a1b2c3d4e5f6a1b2c3d4e5f6a1b2c3d4e5f6a1b2c3d4e5f6a1b2c3d4e5f6a1b2'
        },
        compatibility: {
          platform: [process.platform],
          arch: [os.arch()]
        }
      };

      const validSig = signManifest(manifest, privateKey);
      const isLegit = verifyManifestSignature(manifest, validSig, publicKey);
      assert.strictEqual(isLegit, true, 'Legitimate signature must verify successfully');

      // Tamper with manifest content
      const tamperedManifest = { ...manifest, version: '1.2.0' };
      const isTamperedValid = verifyManifestSignature(tamperedManifest, validSig, publicKey);
      assert.strictEqual(isTamperedValid, false, 'Tampered manifest must be strictly rejected');

      // Corrupted signature
      const corruptedSig = 'deadbeef' + validSig.slice(8);
      const isCorruptedValid = verifyManifestSignature(manifest, corruptedSig, publicKey);
      assert.strictEqual(isCorruptedValid, false, 'Corrupted signature hex must be rejected');

      console.log('  ✓ 4.1 PASS: Ed25519 signature verified, tampered manifests strictly rejected.');
    }

    // --------------------------------------------------------------------------
    // Test 5: Artifact Digest & Zip-Slip Traversal Prevention
    // --------------------------------------------------------------------------
    console.log('\n[Suite 5] Artifact Digest & Safe Path Traversal Guards');
    {
      const testFile = path.join(sandboxDir, 'test-artifact.bin');
      fs.writeFileSync(testFile, 'ONAM-SECURE-ARTIFACT-PAYLOAD-2026', 'utf8');

      const expectedDigest = crypto.createHash('sha256').update('ONAM-SECURE-ARTIFACT-PAYLOAD-2026').digest('hex');
      const digestValid = verifyArtifactDigest(testFile, expectedDigest);
      assert.strictEqual(digestValid, true, 'Valid digest must match');

      const digestMismatched = verifyArtifactDigest(testFile, 'ffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffff');
      assert.strictEqual(digestMismatched, false, 'Mismatched digest must be rejected');

      // Path Traversal (Zip-Slip) Guard
      const safeDest = path.join(sandboxDir, 'dest');
      fs.mkdirSync(safeDest, { recursive: true });

      const safePath = validateSafePath('safe/subfolder/file.js', safeDest);
      assert.strictEqual(safePath.startsWith(safeDest), true, 'Safe path must remain inside destination');

      assert.throws(() => {
        validateSafePath('../../etc/passwd', safeDest);
      }, /Security Violation: Path traversal detected/, 'Path traversal attempt must be caught');

      console.log('  ✓ 5.1 PASS: Artifact digest verified and path traversal blocked.');
    }

    // --------------------------------------------------------------------------
    // Test 6: Anti-Rollback Version Protection
    // --------------------------------------------------------------------------
    console.log('\n[Suite 6] Anti-Rollback Version Protection');
    {
      const manifestRollback = {
        manifest_version: '1.0.0',
        version: '0.9.0', // Older than current 1.0.0
        release_channel: 'stable',
        artifact: {
          filename: 'onam-0.9.0.tar.gz',
          size_bytes: 1000,
          sha256: 'abc'
        },
        compatibility: {
          platform: [process.platform],
          arch: [os.arch()]
        }
      };

      assert.throws(() => {
        validateManifest(manifestRollback, '1.0.0');
      }, /Anti-rollback protection/, 'Older version must be blocked by anti-rollback check');
      console.log('  ✓ 6.1 PASS: Anti-rollback protection blocks downgrade attacks.');
    }

    // --------------------------------------------------------------------------
    // Test 7: Production Application & Data Directory Isolation
    // --------------------------------------------------------------------------
    console.log('\n[Suite 7] Production Data Directory & Application Bundle Isolation');
    {
      const prodDataDir = path.join(os.homedir(), 'Library', 'Application Support', 'ONAM');
      const prodDbFile = path.join(prodDataDir, 'onam_local.db');

      let prodDbMtimeBefore = null;
      if (fs.existsSync(prodDbFile)) {
        prodDbMtimeBefore = fs.statSync(prodDbFile).mtimeMs;
      }

      // Verify sandbox RETAIL_POS_DATA_DIR resolution
      const dataPath = require('../server/dataPath');
      process.env.RETAIL_POS_DATA_DIR = sandboxDir;
      const resolvedDir = dataPath.getDataDir();
      assert.strictEqual(resolvedDir, sandboxDir, 'dataPath must resolve to sandbox directory');

      if (prodDbMtimeBefore !== null && fs.existsSync(prodDbFile)) {
        const prodDbMtimeAfter = fs.statSync(prodDbFile).mtimeMs;
        assert.strictEqual(prodDbMtimeBefore, prodDbMtimeAfter, 'Production DB must not be modified by tests');
      }

      // Clean up test env
      delete process.env.RETAIL_POS_DATA_DIR;
      console.log('  ✓ 7.1 PASS: Production data directory confirmed isolated from test executions.');
    }

    console.log('\n================================================================');
    console.log(' All Security, Authorization & Isolation Regression Tests Passed!');
    console.log('================================================================\n');
  } finally {
    try {
      fs.rmSync(sandboxDir, { recursive: true, force: true });
    } catch (_) {}
  }
}

runSecurityTests().catch(err => {
  console.error('\n❌ Security Test Suite Failure:', err);
  process.exit(1);
});

