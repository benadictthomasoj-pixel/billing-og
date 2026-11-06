#!/usr/bin/env node
/**
 * ==============================================================================
 * ONAM Safe Build Workflow Supervisor (Multi-Platform: macOS & Windows)
 * File: scripts/buildSafe.js
 * ==============================================================================
 * Enforces Tier C build boundaries:
 * 1. Requires explicit build confirmation (CONFIRM_BUILD=1, AUTHORIZE_BUILD=1, or --confirm).
 * 2. Archives existing production installers into dist/archive/ before building,
 *    with SHA-256 deduplication to prevent quadratic storage growth.
 * 3. Never touches or replaces installed desktop applications (/Applications/ONAM.app or %LOCALAPPDATA%\Programs\ONAM).
 * 4. Segregates platform configuration (platforms/macos vs platforms/windows).
 * 5. Verifies output artifact digests upon build completion.
 * ==============================================================================
 */

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { spawnSync } = require('child_process');

const PROJECT_ROOT = path.resolve(__dirname, '..');
const DIST_DIR = path.join(PROJECT_ROOT, 'dist');
const ARCHIVE_DIR = path.join(DIST_DIR, 'archive');

// Platform-specific installation paths
const MAC_INSTALLED_APP_PATH = '/Applications/ONAM.app';
const WIN_INSTALLED_APP_PATH = process.env.LOCALAPPDATA
  ? path.join(process.env.LOCALAPPDATA, 'Programs', 'ONAM', 'ONAM.exe')
  : null;

function computeDigest(filePath) {
  if (!fs.existsSync(filePath)) return null;
  const hash = crypto.createHash('sha256');
  hash.update(fs.readFileSync(filePath));
  return hash.digest('hex');
}

function printBanner(targetPlatform) {
  console.log('================================================================');
  console.log(` ONAM Protected Build Pipeline [Platform: ${targetPlatform.toUpperCase()}]`);
  console.log(' (Tier C Operational Boundary Enforced)                         ');
  console.log('================================================================');
}

function detectTargetPlatform(args) {
  if (args.includes('--win') || args.includes('-w') || args.includes('--windows')) {
    return 'windows';
  }
  if (args.includes('--mac') || args.includes('-m') || args.includes('--macos')) {
    return 'macos';
  }
  return process.platform === 'win32' ? 'windows' : 'macos';
}

function collectExistingInstallers(targetPlatform, distDir = DIST_DIR) {
  const dirs = [distDir, path.join(distDir, targetPlatform)];
  const files = [];

  for (const d of dirs) {
    if (fs.existsSync(d)) {
      const entries = fs.readdirSync(d);
      for (const f of entries) {
        const fullPath = path.join(d, f);
        if (!fs.statSync(fullPath).isFile()) continue;

        if (targetPlatform === 'macos' && f.endsWith('.dmg') && f.startsWith('ONAM')) {
          files.push({ filename: f, fullPath, dir: d });
        } else if (targetPlatform === 'windows' && (f.endsWith('.exe') || f.endsWith('.msi') || f.endsWith('.zip')) && f.startsWith('ONAM')) {
          files.push({ filename: f, fullPath, dir: d });
        }
      }
    }
  }
  return files;
}

/**
 * Searches existing archive metadata sidecars and verifies whether an identical
 * binary already exists on disk in the archive with a matching SHA-256 digest.
 *
 * Requirements enforced:
 * - Reads each metadata sidecar (.json) in the archive.
 * - Safely handles missing, unparseable, or mismatched metadata without throwing.
 * - Confirms that the actual corresponding binary exists on disk.
 * - Re-computes and verifies the actual archived binary's SHA-256 matches candidateDigest.
 * - Only returns a verified match if both the metadata and the physical binary are identical.
 *
 * @param {Object} item - { filename, fullPath, dir }
 * @param {string} candidateDigest - SHA-256 hex digest of the candidate installer
 * @param {string} [archiveDir=ARCHIVE_DIR] - Path to archive directory
 * @returns {Object|null} Verification details if verified binary exists, or null
 */
function findVerifiedArchive(item, candidateDigest, archiveDir = ARCHIVE_DIR) {
  if (!fs.existsSync(archiveDir) || !candidateDigest) {
    return null;
  }

  let entries = [];
  try {
    entries = fs.readdirSync(archiveDir);
  } catch (err) {
    console.warn(`[SafeBuild] Warning: Failed to inspect archive directory ${archiveDir}: ${err.message}`);
    return null;
  }

  const jsonFiles = entries.filter(f => f.endsWith('.json'));

  for (const jsonFile of jsonFiles) {
    const jsonPath = path.join(archiveDir, jsonFile);
    let meta = null;
    try {
      const raw = fs.readFileSync(jsonPath, 'utf8');
      meta = JSON.parse(raw);
    } catch (_) {
      // Corrupted or invalid JSON sidecar: ignore and continue searching
      continue;
    }

    if (!meta || typeof meta !== 'object' || meta.sha256 !== candidateDigest) {
      continue;
    }

    // Determine the corresponding archived binary filename
    const ext = path.extname(meta.filename || item.filename);
    const expectedBinaryName = jsonFile.replace(/\.json$/, ext);
    const candidateBinaryPath = path.join(archiveDir, expectedBinaryName);

    if (!fs.existsSync(candidateBinaryPath)) {
      // Sidecar claims matching SHA-256, but physical binary is missing from archive
      continue;
    }

    // Verify the actual physical binary's SHA-256 on disk
    let actualBinaryDigest = null;
    try {
      actualBinaryDigest = computeDigest(candidateBinaryPath);
    } catch (_) {
      continue;
    }

    if (actualBinaryDigest === candidateDigest) {
      return {
        alreadyArchived: true,
        archivedBinary: candidateBinaryPath,
        archivedJson: jsonPath,
        digest: candidateDigest,
        metadata: meta
      };
    }
    // If actual binary digest differs, the archive copy is corrupted/mismatched; continue searching
  }

  return null;
}

/**
 * Safely archives an existing installer package to the archive directory.
 * If an identical verified binary is already archived, it skips archival.
 * If archival is performed, it verifies the copied binary digest before writing metadata.
 * Never deletes unique historical archives automatically.
 * If archival fails, reports the exact error and aborts.
 *
 * @param {Object} item - { filename, fullPath, dir }
 * @param {string} targetPlatform - Target platform ('windows' or 'macos')
 * @param {string} [archiveDir=ARCHIVE_DIR] - Path to archive directory
 * @returns {Object} Result { status: 'archived' | 'skipped', ... }
 */
function archiveInstaller(item, targetPlatform, archiveDir = ARCHIVE_DIR) {
  if (!fs.existsSync(item.fullPath)) {
    throw new Error(`[SafeBuild] Installer file not found: ${item.fullPath}`);
  }

  const existingDigest = computeDigest(item.fullPath);
  if (!existingDigest) {
    throw new Error(`[SafeBuild] Failed to compute SHA-256 for installer: ${item.fullPath}`);
  }

  // Ensure archive directory exists
  if (!fs.existsSync(archiveDir)) {
    try {
      fs.mkdirSync(archiveDir, { recursive: true });
    } catch (mkdirErr) {
      throw new Error(`[SafeBuild] Failed to create archive directory ${archiveDir}: ${mkdirErr.message}`);
    }
  }

  // Deduplication check: verify if identical binary already exists
  const existingArchive = findVerifiedArchive(item, existingDigest, archiveDir);
  if (existingArchive) {
    console.log(`[SafeBuild] Installer ${item.filename} (SHA-256: ${existingDigest.substring(0, 16)}...) already verified in archive.`);
    console.log(`  Matching archive binary: ${existingArchive.archivedBinary}`);
    console.log(`  Skipping redundant archival.`);
    return {
      status: 'skipped',
      filename: item.filename,
      sha256: existingDigest,
      archivedBinary: existingArchive.archivedBinary,
      archivedJson: existingArchive.archivedJson
    };
  }

  // Perform archival with timestamp
  const timestamp = new Date().toISOString().replace(/[:.]/g, '-');
  const ext = path.extname(item.filename);
  const baseName = path.basename(item.filename, ext);
  const archiveTarget = path.join(archiveDir, `${baseName}-known-good-${timestamp}${ext}`);
  const archiveInfoTarget = path.join(archiveDir, `${baseName}-known-good-${timestamp}.json`);

  console.log(`[SafeBuild] Existing ${targetPlatform} installer detected: ${item.filename}`);
  console.log(`  Archiving to: ${archiveTarget}`);

  try {
    fs.copyFileSync(item.fullPath, archiveTarget);
  } catch (copyErr) {
    throw new Error(`[SafeBuild] Failed to copy installer to archive target ${archiveTarget}: ${copyErr.message}`);
  }

  // Post-copy verification: ensure copied binary matches expected digest
  const copiedDigest = computeDigest(archiveTarget);
  if (copiedDigest !== existingDigest) {
    try {
      if (fs.existsSync(archiveTarget)) fs.unlinkSync(archiveTarget);
    } catch (_) {}
    throw new Error(`[SafeBuild] Archival copy verification failed! Expected SHA-256 ${existingDigest}, got ${copiedDigest}. Aborting build.`);
  }

  // Write metadata sidecar preserving exact format
  const metadata = {
    source: item.fullPath,
    filename: item.filename,
    platform: targetPlatform,
    archived_at: new Date().toISOString(),
    sha256: existingDigest,
    size_bytes: fs.statSync(item.fullPath).size
  };

  try {
    fs.writeFileSync(archiveInfoTarget, JSON.stringify(metadata, null, 2), 'utf8');
  } catch (writeErr) {
    // If metadata write fails, clean up the copied binary to avoid orphaned unverified archive
    try {
      if (fs.existsSync(archiveTarget)) fs.unlinkSync(archiveTarget);
    } catch (_) {}
    throw new Error(`[SafeBuild] Failed to write archive metadata ${archiveInfoTarget}: ${writeErr.message}`);
  }

  console.log(`  Archived installer SHA-256: ${existingDigest}`);
  return {
    status: 'archived',
    filename: item.filename,
    sha256: existingDigest,
    archiveTarget,
    archiveInfoTarget
  };
}

function main() {
  const rawArgs = process.argv.slice(2);
  const isHelp = rawArgs.includes('-h') || rawArgs.includes('--help');

  if (isHelp) {
    console.log(`
Usage:
  CONFIRM_BUILD=1 npm run build:mac
  CONFIRM_BUILD=1 npm run build:win
  node scripts/buildSafe.js --confirm [--mac|--win] [options]

Flags:
  --confirm              Explicitly authorize compilation of installer.
  --mac --arm64          Standard macOS Apple Silicon target.
  --win --x64            Standard Windows 64-bit target.
  --config=<path>        Custom electron-builder configuration.
    `);
    process.exit(0);
  }

  const targetPlatform = detectTargetPlatform(rawArgs);
  printBanner(targetPlatform);

  // 1. Authorization Gate Check
  const hasConfirmFlag = rawArgs.includes('--confirm');
  const hasEnvAuthorization = process.env.CONFIRM_BUILD === '1' || process.env.AUTHORIZE_BUILD === '1';

  if (!hasConfirmFlag && !hasEnvAuthorization) {
    console.error(`
[SECURITY AUTHORIZATION REQUIRED]
Compilation of the ONAM desktop application requires explicit authorization.
An automated script, AI agent, or development command must not silently rebuild
or overwrite application packages.

To proceed with an authorized build, run:
  For macOS:   CONFIRM_BUILD=1 npm run build:mac
  For Windows: CONFIRM_BUILD=1 npm run build:win
or:
  node scripts/buildSafe.js --confirm --${targetPlatform === 'macos' ? 'mac --arm64' : 'win --x64'}
`);
    process.exit(1);
  }

  // 2. Filter out supervisor-specific args
  const forwardedArgs = rawArgs.filter(a => a !== '--confirm');
  if (forwardedArgs.length === 0) {
    if (targetPlatform === 'windows') {
      forwardedArgs.push('--win', '--x64');
    } else {
      forwardedArgs.push('--mac', '--arm64');
    }
  }

  // 3. Installed Application Safeguard
  let installedAppPath = null;
  let initialInstalledMtime = null;

  if (targetPlatform === 'macos' && fs.existsSync(MAC_INSTALLED_APP_PATH)) {
    installedAppPath = MAC_INSTALLED_APP_PATH;
    initialInstalledMtime = fs.statSync(MAC_INSTALLED_APP_PATH).mtimeMs;
    console.log(`[SafeBuild] Verified production installation at ${installedAppPath} (Protected).`);
  } else if (targetPlatform === 'windows' && WIN_INSTALLED_APP_PATH && fs.existsSync(WIN_INSTALLED_APP_PATH)) {
    installedAppPath = WIN_INSTALLED_APP_PATH;
    initialInstalledMtime = fs.statSync(WIN_INSTALLED_APP_PATH).mtimeMs;
    console.log(`[SafeBuild] Verified production installation at ${installedAppPath} (Protected).`);
  }

  // 4. Preserve Existing Known-Good Installers (with SHA-256 Deduplication)
  if (!fs.existsSync(ARCHIVE_DIR)) {
    fs.mkdirSync(ARCHIVE_DIR, { recursive: true });
  }

  const existingInstallers = collectExistingInstallers(targetPlatform);

  for (const item of existingInstallers) {
    try {
      archiveInstaller(item, targetPlatform, ARCHIVE_DIR);
    } catch (archiveErr) {
      console.error(`\n[CRITICAL ERROR] Archival failed: ${archiveErr.message}`);
      console.error('SafeBuild will not proceed without verifying known-good backups.');
      process.exit(1);
    }
  }

  // 5. Execute Builder with Forwarded Arguments
  console.log(`[SafeBuild] Invoking electron-builder with arguments: ${forwardedArgs.join(' ')}`);
  const builderBin = path.join(PROJECT_ROOT, 'node_modules', '.bin', 'electron-builder');

  const buildResult = spawnSync(builderBin, forwardedArgs, {
    cwd: PROJECT_ROOT,
    stdio: 'inherit',
    env: { ...process.env }
  });

  if (buildResult.status !== 0) {
    console.error(`\n[SafeBuild] Build failed with exit code ${buildResult.status}`);
    if (targetPlatform === 'windows' && process.platform === 'darwin' && process.arch === 'arm64') {
      console.error(`
[PLATFORM NOTICE] Windows NSIS installer compilation on Apple Silicon:
If this failure was caused by makensis (Error -86: Bad CPU type in executable),
it is because electron-builder bundles an x86_64 makensis binary. On Apple Silicon,
makensis requires Rosetta 2 ('softwareupdate --install-rosetta --agree-to-license')
or a native ARM64 makensis binary ('brew install makensis').
Alternatively, build Windows installers in a native Windows environment (VM or CI/CD).
`);
    }
    process.exit(buildResult.status || 1);
  }

  // 6. Verify Post-Build Safeguards
  if (installedAppPath && fs.existsSync(installedAppPath)) {
    const postInstalledMtime = fs.statSync(installedAppPath).mtimeMs;
    if (postInstalledMtime !== initialInstalledMtime) {
      console.error(`[SECURITY ALERT] ${installedAppPath} was modified during the build!`);
      process.exit(1);
    }
  }

  // 7. Verify and Report Output Artifacts
  const currentInstallers = collectExistingInstallers(targetPlatform);
  console.log('\n================================================================');
  console.log(`✅ ${targetPlatform.toUpperCase()} Build Completed Successfully:`);
  for (const item of currentInstallers) {
    const digest = computeDigest(item.fullPath);
    const sizeMb = (fs.statSync(item.fullPath).size / 1024 / 1024).toFixed(2);
    console.log(`   Installer: ${item.fullPath} (${sizeMb} MB)`);
    console.log(`   SHA-256:   ${digest}`);
  }
  console.log('================================================================\n');

  process.exit(0);
}

if (require.main === module) {
  main();
}

module.exports = {
  main,
  computeDigest,
  detectTargetPlatform,
  collectExistingInstallers,
  findVerifiedArchive,
  archiveInstaller,
  ARCHIVE_DIR,
  DIST_DIR
};
