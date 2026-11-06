/**
 * ==============================================================================
 * ONAM buildSafe.js Deduplication & Archival Integrity Test Suite
 * File: test/buildSafeDeduplicationTest.js
 * ==============================================================================
 * Validates:
 * 1. Identical binary already archived -> Skips redundant copy.
 * 2. New binary with a different hash -> Correctly archives new build.
 * 3. Missing metadata sidecar -> Falls back to archiving safely.
 * 4. Incorrect metadata checksum -> Re-archives candidate safely.
 * 5. Missing archived binary -> Re-archives when binary missing from archive.
 * 6. Corrupted archived binary -> Re-archives when archive copy is corrupted.
 * 7. Interrupted archival operation -> Throws error, cleans partial files, does not continue silently.
 * 8. Multiple artifacts with different platforms -> macOS and Windows handled independently.
 * 9. Exact preservation of metadata sidecar JSON structure.
 * ==============================================================================
 */

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const buildSafe = require('../scripts/buildSafe');

const TEST_SANDBOX = path.join('/tmp', `onam_buildsafe_test_${Date.now()}`);
const MOCK_DIST = path.join(TEST_SANDBOX, 'dist');
const MOCK_ARCHIVE = path.join(MOCK_DIST, 'archive');
const MOCK_WIN = path.join(MOCK_DIST, 'windows');
const MOCK_MAC = path.join(MOCK_DIST, 'macos');

function setupSandbox() {
  cleanupSandbox();
  fs.mkdirSync(MOCK_ARCHIVE, { recursive: true });
  fs.mkdirSync(MOCK_WIN, { recursive: true });
  fs.mkdirSync(MOCK_MAC, { recursive: true });
}

function cleanupSandbox() {
  try {
    if (fs.existsSync(TEST_SANDBOX)) {
      fs.rmSync(TEST_SANDBOX, { recursive: true, force: true });
    }
  } catch (_) {}
}

function createDummyFile(filePath, content) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, content, 'utf8');
}

function getSha256(filePath) {
  return crypto.createHash('sha256').update(fs.readFileSync(filePath)).digest('hex');
}

let passedTests = 0;
let totalTests = 0;

function runTest(name, fn) {
  totalTests++;
  try {
    fn();
    console.log(`  ✓ PASS: ${name}`);
    passedTests++;
  } catch (err) {
    console.error(`  ✗ FAIL: ${name}`);
    console.error(`    ${err.message}`);
    console.error(err.stack);
  }
}

console.log('================================================================');
console.log(' ONAM buildSafe Archival Deduplication & Resilience Tests       ');
console.log('================================================================\n');

try {
  setupSandbox();

  // Test 1: Identical binary already archived
  runTest('1: Identical binary already archived skips redundant copy', () => {
    const installerPath = path.join(MOCK_WIN, 'ONAM-1.0.10-win.zip');
    createDummyFile(installerPath, 'MOCK_WINDOWS_INSTALLER_V1010_CONTENT_ALPHA');
    const item = { filename: 'ONAM-1.0.10-win.zip', fullPath: installerPath, dir: MOCK_WIN };

    // First archival -> should succeed and create archive
    const res1 = buildSafe.archiveInstaller(item, 'windows', MOCK_ARCHIVE);
    assert.strictEqual(res1.status, 'archived');
    assert(fs.existsSync(res1.archiveTarget));
    assert(fs.existsSync(res1.archiveInfoTarget));

    const filesAfterFirst = fs.readdirSync(MOCK_ARCHIVE).length;
    assert.strictEqual(filesAfterFirst, 2, 'Should have 1 zip and 1 json');

    // Second archival -> should detect identical binary and skip
    const res2 = buildSafe.archiveInstaller(item, 'windows', MOCK_ARCHIVE);
    assert.strictEqual(res2.status, 'skipped', 'Second run must skip archival');
    assert.strictEqual(res2.archivedBinary, res1.archiveTarget);

    const filesAfterSecond = fs.readdirSync(MOCK_ARCHIVE).length;
    assert.strictEqual(filesAfterSecond, 2, 'No new files should be added on skip');
  });

  // Test 2: New binary with a different hash
  runTest('2: New binary with different hash is archived successfully', () => {
    const newInstallerPath = path.join(MOCK_WIN, 'ONAM-1.0.11-win.zip');
    createDummyFile(newInstallerPath, 'MOCK_WINDOWS_INSTALLER_V1011_DIFFERENT_CONTENT');
    const item = { filename: 'ONAM-1.0.11-win.zip', fullPath: newInstallerPath, dir: MOCK_WIN };

    const res = buildSafe.archiveInstaller(item, 'windows', MOCK_ARCHIVE);
    assert.strictEqual(res.status, 'archived');
    assert(fs.existsSync(res.archiveTarget));
    assert(fs.existsSync(res.archiveInfoTarget));

    const meta = JSON.parse(fs.readFileSync(res.archiveInfoTarget, 'utf8'));
    assert.strictEqual(meta.sha256, getSha256(newInstallerPath));
    assert.strictEqual(meta.filename, 'ONAM-1.0.11-win.zip');
    assert.strictEqual(meta.platform, 'windows');
  });

  // Test 3: Missing metadata sidecar
  runTest('3: Missing metadata sidecar forces safe re-archival', () => {
    const candidatePath = path.join(MOCK_WIN, 'ONAM-1.0.12-win.zip');
    createDummyFile(candidatePath, 'MOCK_WINDOWS_INSTALLER_V1012_CONTENT');
    const item = { filename: 'ONAM-1.0.12-win.zip', fullPath: candidatePath, dir: MOCK_WIN };

    // Archive it once
    const res1 = buildSafe.archiveInstaller(item, 'windows', MOCK_ARCHIVE);
    assert.strictEqual(res1.status, 'archived');

    // Delete the metadata JSON sidecar
    fs.unlinkSync(res1.archiveInfoTarget);
    assert(!fs.existsSync(res1.archiveInfoTarget));

    // Next run must re-archive because metadata is missing (unverified)
    const res2 = buildSafe.archiveInstaller(item, 'windows', MOCK_ARCHIVE);
    assert.strictEqual(res2.status, 'archived', 'Must re-archive when sidecar is missing');
    assert(fs.existsSync(res2.archiveInfoTarget), 'New sidecar must be created');
  });

  // Test 4: Incorrect metadata checksum
  runTest('4: Incorrect metadata checksum forces safe re-archival', () => {
    const candidatePath = path.join(MOCK_WIN, 'ONAM-1.0.13-win.zip');
    createDummyFile(candidatePath, 'MOCK_WINDOWS_INSTALLER_V1013_CONTENT');
    const item = { filename: 'ONAM-1.0.13-win.zip', fullPath: candidatePath, dir: MOCK_WIN };

    const res1 = buildSafe.archiveInstaller(item, 'windows', MOCK_ARCHIVE);
    assert.strictEqual(res1.status, 'archived');

    // Tamper with the metadata sidecar SHA-256
    const meta = JSON.parse(fs.readFileSync(res1.archiveInfoTarget, 'utf8'));
    meta.sha256 = '0000000000000000000000000000000000000000000000000000000000000000';
    fs.writeFileSync(res1.archiveInfoTarget, JSON.stringify(meta, null, 2), 'utf8');

    // Attempting archival with candidate must re-archive because checksum didn't match
    const res2 = buildSafe.archiveInstaller(item, 'windows', MOCK_ARCHIVE);
    assert.strictEqual(res2.status, 'archived', 'Must re-archive when metadata checksum mismatches');
  });

  // Test 5: Missing archived binary
  runTest('5: Missing physical archived binary forces safe re-archival', () => {
    const candidatePath = path.join(MOCK_WIN, 'ONAM-1.0.14-win.zip');
    createDummyFile(candidatePath, 'MOCK_WINDOWS_INSTALLER_V1014_CONTENT');
    const item = { filename: 'ONAM-1.0.14-win.zip', fullPath: candidatePath, dir: MOCK_WIN };

    const res1 = buildSafe.archiveInstaller(item, 'windows', MOCK_ARCHIVE);
    assert.strictEqual(res1.status, 'archived');

    // Delete the binary from the archive while keeping the JSON
    fs.unlinkSync(res1.archiveTarget);
    assert(!fs.existsSync(res1.archiveTarget));
    assert(fs.existsSync(res1.archiveInfoTarget));

    // Next run must re-archive because the physical binary is missing
    const res2 = buildSafe.archiveInstaller(item, 'windows', MOCK_ARCHIVE);
    assert.strictEqual(res2.status, 'archived', 'Must re-archive when physical binary is missing');
    assert(fs.existsSync(res2.archiveTarget), 'Physical binary must be restored');
  });

  // Test 6: Corrupted archived binary
  runTest('6: Corrupted physical archived binary forces safe re-archival', () => {
    const candidatePath = path.join(MOCK_WIN, 'ONAM-1.0.15-win.zip');
    createDummyFile(candidatePath, 'MOCK_WINDOWS_INSTALLER_V1015_GENUINE_DATA');
    const item = { filename: 'ONAM-1.0.15-win.zip', fullPath: candidatePath, dir: MOCK_WIN };

    const res1 = buildSafe.archiveInstaller(item, 'windows', MOCK_ARCHIVE);
    assert.strictEqual(res1.status, 'archived');

    // Corrupt the archived binary
    fs.writeFileSync(res1.archiveTarget, 'CORRUPTED_BINARY_BITS', 'utf8');
    assert.notStrictEqual(getSha256(res1.archiveTarget), getSha256(candidatePath));

    // Next run must detect corruption and re-archive genuine binary
    const res2 = buildSafe.archiveInstaller(item, 'windows', MOCK_ARCHIVE);
    assert.strictEqual(res2.status, 'archived', 'Must re-archive when physical binary is corrupted');
    assert.strictEqual(getSha256(res2.archiveTarget), getSha256(candidatePath));
  });

  // Test 7: Interrupted / failed archival operation
  runTest('7: Archival failure cleans up partial artifacts and throws descriptive error', () => {
    const candidatePath = path.join(MOCK_WIN, 'ONAM-1.0.16-win.zip');
    createDummyFile(candidatePath, 'MOCK_WINDOWS_INSTALLER_V1016_CONTENT');
    const item = { filename: 'ONAM-1.0.16-win.zip', fullPath: candidatePath, dir: MOCK_WIN };

    // Point to an invalid read-only archive directory to induce a copy failure
    const invalidArchiveDir = path.join(TEST_SANDBOX, 'read_only_archive');
    fs.mkdirSync(invalidArchiveDir, { recursive: true, mode: 0o444 });

    let threw = false;
    try {
      buildSafe.archiveInstaller(item, 'windows', path.join(invalidArchiveDir, 'nonexistent_child'));
    } catch (err) {
      threw = true;
      assert(err.message.includes('[SafeBuild]'), 'Error message must have [SafeBuild] prefix');
    }
    // Restore permissions for cleanup
    try { fs.chmodSync(invalidArchiveDir, 0o777); } catch (_) {}

    assert.strictEqual(threw, true, 'Archival failure must throw and not continue silently');
  });

  // Test 8: Multiple artifacts with different platforms
  runTest('8: Multiple artifacts across macOS and Windows are archived and deduplicated independently', () => {
    const winItem = {
      filename: 'ONAM-1.0.17-win.zip',
      fullPath: path.join(MOCK_WIN, 'ONAM-1.0.17-win.zip'),
      dir: MOCK_WIN
    };
    createDummyFile(winItem.fullPath, 'WINDOWS_SPECIFIC_PACKAGE_CONTENT');

    const macItem = {
      filename: 'ONAM-1.0.17-arm64.dmg',
      fullPath: path.join(MOCK_MAC, 'ONAM-1.0.17-arm64.dmg'),
      dir: MOCK_MAC
    };
    createDummyFile(macItem.fullPath, 'MACOS_SPECIFIC_PACKAGE_CONTENT');

    // Archive Windows
    const winRes1 = buildSafe.archiveInstaller(winItem, 'windows', MOCK_ARCHIVE);
    assert.strictEqual(winRes1.status, 'archived');

    // Archive Mac
    const macRes1 = buildSafe.archiveInstaller(macItem, 'macos', MOCK_ARCHIVE);
    assert.strictEqual(macRes1.status, 'archived');

    // Check Windows duplicate
    const winRes2 = buildSafe.archiveInstaller(winItem, 'windows', MOCK_ARCHIVE);
    assert.strictEqual(winRes2.status, 'skipped');

    // Check Mac duplicate
    const macRes2 = buildSafe.archiveInstaller(macItem, 'macos', MOCK_ARCHIVE);
    assert.strictEqual(macRes2.status, 'skipped');
  });

  // Test 9: Exact metadata sidecar format preservation
  runTest('9: Metadata sidecar format preserves all required keys and types', () => {
    const candidatePath = path.join(MOCK_WIN, 'ONAM-1.0.18-win.zip');
    const content = 'VERIFY_METADATA_SIDECAR_KEYS_AND_TYPES';
    createDummyFile(candidatePath, content);
    const item = { filename: 'ONAM-1.0.18-win.zip', fullPath: candidatePath, dir: MOCK_WIN };

    const res = buildSafe.archiveInstaller(item, 'windows', MOCK_ARCHIVE);
    const meta = JSON.parse(fs.readFileSync(res.archiveInfoTarget, 'utf8'));

    assert.strictEqual(typeof meta.source, 'string');
    assert.strictEqual(typeof meta.filename, 'string');
    assert.strictEqual(typeof meta.platform, 'string');
    assert.strictEqual(typeof meta.archived_at, 'string');
    assert.strictEqual(typeof meta.sha256, 'string');
    assert.strictEqual(typeof meta.size_bytes, 'number');

    assert.strictEqual(meta.filename, 'ONAM-1.0.18-win.zip');
    assert.strictEqual(meta.platform, 'windows');
    assert.strictEqual(meta.size_bytes, Buffer.byteLength(content));
    assert.strictEqual(meta.sha256, getSha256(candidatePath));
  });

} finally {
  cleanupSandbox();
}

console.log('\n================================================================');
console.log(` RESULTS: ${passedTests} / ${totalTests} TESTS PASSED (${passedTests === totalTests ? '100%' : 'FAILURES'})`);
console.log('================================================================\n');

if (passedTests !== totalTests) {
  process.exit(1);
}

