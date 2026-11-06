/**
 * ==============================================================================
 * ONAM Archive Safe Cleanup Supervisor - Stage B (Plan A: Standard Safe Cleanup)
 * File: scripts/cleanupArchivePlanA.js
 * ==============================================================================
 * Strictly deletes verified redundant duplicate binaries and their matching JSON
 * sidecars in dist/archive/ while preserving at least one copy of every unique build.
 * ==============================================================================
 */

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const PROJECT_ROOT = path.resolve(__dirname, '..');
const ARCHIVE_DIR = path.join(PROJECT_ROOT, 'dist', 'archive');

function getSha256(filePath) {
  const hash = crypto.createHash('sha256');
  hash.update(fs.readFileSync(filePath));
  return hash.digest('hex');
}

function runStageBCleanup() {
  console.log('================================================================');
  console.log(' ONAM Storage Cleanup: Stage B – Plan A (Standard Safe Cleanup)');
  console.log('================================================================\n');

  if (!fs.existsSync(ARCHIVE_DIR)) {
    throw new Error(`Archive directory does not exist: ${ARCHIVE_DIR}`);
  }

  const allFiles = fs.readdirSync(ARCHIVE_DIR);
  const binaries = [];
  const jsons = [];

  for (const f of allFiles) {
    const fullPath = path.join(ARCHIVE_DIR, f);
    const stat = fs.statSync(fullPath);
    if (f.endsWith('.zip') || f.endsWith('.dmg')) {
      binaries.push({ file: f, fullPath, size: stat.size, mtime: stat.mtime });
    } else if (f.endsWith('.json')) {
      jsons.push({ file: f, fullPath, size: stat.size, mtime: stat.mtime });
    }
  }

  console.log(`[Scan] Found ${binaries.length} binary packages and ${jsons.length} JSON sidecars in dist/archive/`);

  // Group binaries by SHA-256
  const groups = {};
  for (const b of binaries) {
    const sha = getSha256(b.fullPath);
    b.sha256 = sha;
    if (!groups[sha]) groups[sha] = [];
    groups[sha].push(b);
  }

  const uniqueShas = Object.keys(groups);
  console.log(`[Analysis] Found ${uniqueShas.length} unique build SHA-256 fingerprints across ${binaries.length} binaries.`);

  const retainList = [];
  const deleteList = [];

  for (const [sha, group] of Object.entries(groups)) {
    // Sort descending by mtime: keep the newest copy
    group.sort((a, b) => b.mtime.getTime() - a.mtime.getTime());

    const retained = group[0];
    const retainedJson = jsons.find(j => j.file === retained.file.replace(/\.(zip|dmg)$/, '.json'));
    retainList.push({ binary: retained, json: retainedJson, sha });

    // Mark remaining identical copies for deletion
    for (let i = 1; i < group.length; i++) {
      const dupBinary = group[i];
      const dupJsonName = dupBinary.file.replace(/\.(zip|dmg)$/, '.json');
      const dupJson = jsons.find(j => j.file === dupJsonName);
      deleteList.push({
        binary: dupBinary,
        json: dupJson,
        sha
      });
    }
  }

  console.log(`[Plan A Target] Retain: ${retainList.length} unique builds | Delete: ${deleteList.length} duplicate binaries + sidecars\n`);

  if (retainList.length !== 15) {
    throw new Error(`Safety Check Failed: Expected 15 unique builds to retain, found ${retainList.length}`);
  }
  if (deleteList.length !== 48) {
    throw new Error(`Safety Check Failed: Expected 48 duplicate binaries to delete, found ${deleteList.length}`);
  }

  // Pre-deletion verification for each target
  console.log('--- Pre-Deletion Verification ---');
  for (const item of deleteList) {
    // Verify file exists
    if (!fs.existsSync(item.binary.fullPath)) {
      throw new Error(`Target binary missing before deletion: ${item.binary.fullPath}`);
    }
    // Verify SHA-256 matches
    const currentSha = getSha256(item.binary.fullPath);
    if (currentSha !== item.sha) {
      throw new Error(`SHA mismatch for target: ${item.binary.fullPath}`);
    }
    // Verify sidecar exists and matches
    if (!item.json || !fs.existsSync(item.json.fullPath)) {
      throw new Error(`Target JSON sidecar missing: ${item.binary.file}`);
    }
    const sidecarMeta = JSON.parse(fs.readFileSync(item.json.fullPath, 'utf8'));
    if (sidecarMeta.sha256 !== item.sha) {
      throw new Error(`Sidecar SHA mismatch for target: ${item.json.fullPath}`);
    }
  }
  console.log('✓ All 48 proposed deletion pairs successfully verified (SHA-256 & metadata valid).\n');

  // Execute Deletions
  console.log('--- Executing Deletions ---');
  let deletedBytes = 0;
  const deletedFilesLog = [];

  for (let i = 0; i < deleteList.length; i++) {
    const item = deleteList[i];
    
    // Strict boundary check: path must be inside ARCHIVE_DIR
    if (!item.binary.fullPath.startsWith(ARCHIVE_DIR + path.sep)) {
      throw new Error(`Safety Violation: Attempting to delete file outside archive dir: ${item.binary.fullPath}`);
    }
    if (!item.json.fullPath.startsWith(ARCHIVE_DIR + path.sep)) {
      throw new Error(`Safety Violation: Attempting to delete file outside archive dir: ${item.json.fullPath}`);
    }

    const bSize = item.binary.size;
    const jSize = item.json.size;

    fs.unlinkSync(item.binary.fullPath);
    fs.unlinkSync(item.json.fullPath);

    deletedBytes += (bSize + jSize);
    deletedFilesLog.push({
      binary: item.binary.file,
      binarySize: bSize,
      json: item.json.file,
      jsonSize: jSize,
      sha256: item.sha
    });

    console.log(`[${i + 1}/48] Deleted: ${item.binary.file} (${(bSize / (1024*1024)).toFixed(2)} MB) + sidecar`);
  }

  console.log('\n--- Post-Deletion Integrity Verification ---');
  const remainingFiles = fs.readdirSync(ARCHIVE_DIR);
  console.log(`Remaining files in dist/archive/: ${remainingFiles.length}`);

  if (remainingFiles.length !== 30) {
    throw new Error(`Post-deletion validation failed: Expected 30 files in archive, found ${remainingFiles.length}`);
  }

  // Verify all 15 retained binaries remain intact with valid SHA-256
  for (const item of retainList) {
    if (!fs.existsSync(item.binary.fullPath)) {
      throw new Error(`Retained file missing: ${item.binary.fullPath}`);
    }
    const currentSha = getSha256(item.binary.fullPath);
    if (currentSha !== item.sha) {
      throw new Error(`Retained file corrupted: ${item.binary.fullPath}`);
    }
    if (!fs.existsSync(item.json.fullPath)) {
      throw new Error(`Retained sidecar missing: ${item.json.fullPath}`);
    }
  }
  console.log('✓ All 15 retained unique builds verified intact with matching SHA-256.');

  const recoveredGiB = (deletedBytes / (1024 * 1024 * 1024)).toFixed(3);
  const recoveredGB = (deletedBytes / 1e9).toFixed(3);
  const remainingBytes = remainingFiles.reduce((sum, f) => sum + fs.statSync(path.join(ARCHIVE_DIR, f)).size, 0);
  const remainingGiB = (remainingBytes / (1024 * 1024 * 1024)).toFixed(3);
  const remainingGB = (remainingBytes / 1e9).toFixed(3);

  console.log('\n================================================================');
  console.log(' CLEANUP COMPLETED SUCCESSFULLY');
  console.log('================================================================');
  console.log(` Total Files Deleted:    96 (48 binaries + 48 JSON sidecars)`);
  console.log(` Total Files Retained:   30 (15 binaries + 15 JSON sidecars)`);
  console.log(` Storage Recovered:      ${recoveredGiB} GiB (${recoveredGB} GB / ${deletedBytes} bytes)`);
  console.log(` Remaining Archive Size: ${remainingGiB} GiB (${remainingGB} GB / ${remainingBytes} bytes)`);
  console.log('================================================================\n');

  return {
    deletedCount: deletedFilesLog.length * 2,
    deletedBinaries: deletedFilesLog.length,
    deletedBytes,
    recoveredGiB,
    recoveredGB,
    remainingBytes,
    remainingGiB,
    remainingGB,
    deletedFilesLog,
    retainList
  };
}

if (require.main === module) {
  const result = runStageBCleanup();
  fs.writeFileSync(
    path.join(PROJECT_ROOT, 'dist', 'archive_cleanup_log.json'),
    JSON.stringify(result, null, 2),
    'utf8'
  );
}

module.exports = { runStageBCleanup };

