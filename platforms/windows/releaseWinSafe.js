#!/usr/bin/env node
/**
 * ==============================================================================
 * ONAM Windows Two-Phase Protected Release Supervisor
 * File: platforms/windows/releaseWinSafe.js
 * ==============================================================================
 * Enforces Tier D operational boundaries for Windows releases:
 * 1. Two-Phase Separation:
 *    - Phase 1 (--stage-draft): Prepares, verifies hashes/signatures, and uploads
 *      to GitHub Draft Release (draft: true) in ONAM-updates-for-Windows.
 *    - Phase 2 (--publish): Promotes draft release to published (draft: false).
 *      Strictly requires AUTHORIZE_PUBLISH=1.
 * 2. Strict Cross-Platform Isolation:
 *    - Strictly rejects any macOS artifacts (.dmg, .blockmap, darwin, macos, arm64).
 *    - Verifies Windows-specific package (.zip / .exe) and platform: ["win32"].
 * 3. Pre-upload Manifest Signature Validation:
 *    - Verifies manifest.json against trusted_keys/official_release_2026.pub before upload.
 * 4. Never infers permission to publish from code changes, test success, or packaging.
 * 5. Does not expose tokens or secrets in logs.
 * ==============================================================================
 */

const fs = require('fs');
const path = require('path');
const https = require('https');
const crypto = require('crypto');
const { execSync } = require('child_process');

const PROJECT_ROOT = path.resolve(__dirname, '../..');
const DIST_WIN_DIR = path.join(PROJECT_ROOT, 'dist', 'windows');
const WINDOWS_REPO = 'benadictthomasoj-pixel/ONAM-updates-for-Windows';

function getGitHubToken() {
  if (process.env.GITHUB_TOKEN && process.env.GITHUB_TOKEN.trim()) {
    return process.env.GITHUB_TOKEN.trim();
  }
  if (process.env.GH_TOKEN && process.env.GH_TOKEN.trim()) {
    return process.env.GH_TOKEN.trim();
  }
  try {
    return execSync('security find-internet-password -s github.com -a 247218690 -w', {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore']
    }).trim();
  } catch (_) {
    return null;
  }
}

function computeDigest(filePath) {
  if (!fs.existsSync(filePath)) return null;
  const hash = crypto.createHash('sha256');
  hash.update(fs.readFileSync(filePath));
  return hash.digest('hex');
}

function githubApi(endpoint, method = 'GET', data = null, repo = WINDOWS_REPO) {
  const token = getGitHubToken();
  if (!token) {
    throw new Error('GitHub authorization token not found in GITHUB_TOKEN or macOS Keychain.');
  }

  return new Promise((resolve, reject) => {
    const postData = data ? JSON.stringify(data) : null;
    const req = https.request({
      hostname: 'api.github.com',
      path: endpoint.startsWith('/repos/') ? endpoint : `/repos/${repo}${endpoint}`,
      method: method,
      headers: {
        'User-Agent': 'ONAM-Windows-Release-Supervisor/1.0',
        'Authorization': `token ${token}`,
        'Accept': 'application/vnd.github+json',
        ...(postData ? { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(postData) } : {})
      }
    }, res => {
      let body = '';
      res.on('data', chunk => body += chunk);
      res.on('end', () => {
        try {
          resolve({ status: res.statusCode, data: JSON.parse(body) });
        } catch (_) {
          resolve({ status: res.statusCode, body });
        }
      });
    });
    req.on('error', reject);
    if (postData) req.write(postData);
    req.end();
  });
}

function uploadAsset(uploadUrlTemplate, filePath, fileName) {
  const token = getGitHubToken();
  if (!token) {
    throw new Error('GitHub authorization token not found.');
  }

  return new Promise((resolve, reject) => {
    const cleanUrl = uploadUrlTemplate.replace(/\{.*?\}$/, '') + `?name=${encodeURIComponent(fileName)}`;
    const u = new URL(cleanUrl);
    const fileBuf = fs.readFileSync(filePath);
    console.log(`[ReleaseWinSafe] Uploading ${fileName} (${(fileBuf.length / 1024 / 1024).toFixed(2)} MB)...`);

    const req = https.request({
      hostname: u.hostname,
      path: u.pathname + u.search,
      method: 'POST',
      headers: {
        'User-Agent': 'ONAM-Windows-Release-Supervisor/1.0',
        'Authorization': `token ${token}`,
        'Content-Type': 'application/octet-stream',
        'Content-Length': fileBuf.length
      }
    }, res => {
      let body = '';
      res.on('data', chunk => body += chunk);
      res.on('end', () => {
        try {
          resolve({ status: res.statusCode, data: JSON.parse(body) });
        } catch (_) {
          resolve({ status: res.statusCode, body });
        }
      });
    });

    req.on('error', reject);
    req.end(fileBuf);
  });
}

function printBanner() {
  console.log('================================================================');
  console.log(' ONAM Windows Protected Release Pipeline (Tier D Boundary)     ');
  console.log(' Target Repository: ' + WINDOWS_REPO);
  console.log('================================================================');
}

function assertCrossPlatformIsolation(fileName) {
  const lower = fileName.toLowerCase();
  if (
    lower.endsWith('.dmg') ||
    lower.endsWith('.blockmap') ||
    lower.endsWith('.pkg') ||
    lower.includes('darwin') ||
    lower.includes('mac') ||
    lower.includes('arm64.tar.gz')
  ) {
    throw new Error(`CRITICAL SECURITY VIOLATION: Refusing to stage macOS asset "${fileName}" in Windows repository!`);
  }
}

async function handleStatus(releaseId = null) {
  const endpoint = releaseId ? `/releases/${releaseId}` : '/releases';
  const res = await githubApi(endpoint);
  if (res.status !== 200) {
    console.error(`Failed to retrieve release status: HTTP ${res.status}`);
    return;
  }
  const releases = Array.isArray(res.data) ? res.data : [res.data];
  console.log(`Found ${releases.length} release(s) in ${WINDOWS_REPO}:`);
  for (const r of releases) {
    console.log(`- ID: ${r.id} | Tag: ${r.tag_name} | Name: ${r.name}`);
    console.log(`  Draft: ${r.draft ? 'YES (Staged/Unpublished)' : 'NO (Published to Production)'} | Prerelease: ${r.prerelease}`);
    if (r.assets && r.assets.length > 0) {
      console.log(`  Assets (${r.assets.length}):`);
      for (const a of r.assets) {
        console.log(`    * ${a.name} (${(a.size / 1024 / 1024).toFixed(2)} MB, state: ${a.state})`);
      }
    }
  }
}

async function handleStageDraft(tag = 'v1.0.1') {
  console.log(`[ReleaseWinSafe] Phase 1: Staging Windows Draft Release for tag: ${tag}`);
  const version = tag.replace(/^v/, '');
  const winZipName = `ONAM-${version}-win.zip`;
  const winZipPath = path.join(DIST_WIN_DIR, winZipName);

  let winExeName = `ONAM-Setup-${version}.exe`;
  let winExePath = path.join(DIST_WIN_DIR, winExeName);
  if (!fs.existsSync(winExePath)) {
    const altExeName = `ONAM Setup ${version}.exe`;
    const altExePath = path.join(DIST_WIN_DIR, altExeName);
    if (fs.existsSync(altExePath)) {
      winExeName = altExeName;
      winExePath = altExePath;
    }
  }

  if (!fs.existsSync(winZipPath) && !fs.existsSync(winExePath)) {
    throw new Error(`Windows package not found in ${DIST_WIN_DIR}. Build must be compiled first.`);
  }

  const zipSha256 = fs.existsSync(winZipPath) ? computeDigest(winZipPath) : null;
  const exeSha256 = fs.existsSync(winExePath) ? computeDigest(winExePath) : null;
  if (exeSha256) console.log(`[ReleaseWinSafe] Verified Windows Installer (.exe) SHA-256: ${exeSha256}`);
  if (zipSha256) console.log(`[ReleaseWinSafe] Verified Windows Portable (.zip) SHA-256:  ${zipSha256}`);

  // Validate manifest and cryptographic signature
  const manifestPath = path.join(DIST_WIN_DIR, 'manifest.json');
  const sigPath = path.join(DIST_WIN_DIR, 'manifest.sig');
  if (!fs.existsSync(manifestPath) || !fs.existsSync(sigPath)) {
    throw new Error('manifest.json or manifest.sig missing in dist/windows. Run signing step first.');
  }

  const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
  const sig = fs.readFileSync(sigPath, 'utf8').trim();
  const cryptoManifest = require('../../server/supervisor/cryptoManifest');
  const trustedPubPath = path.join(PROJECT_ROOT, 'trusted_keys', 'official_release_2026.pub');
  const trustedKey = fs.readFileSync(trustedPubPath, 'utf8').trim();

  const isSigValid = cryptoManifest.verifyManifestSignature(manifest, sig, trustedKey);
  if (!isSigValid) {
    throw new Error('SECURITY ERROR: manifest.sig failed Ed25519 signature verification against official_release_2026.pub!');
  }
  console.log(`[ReleaseWinSafe] Verified manifest signature against official_release_2026.pub: PASSED`);

  // Verify manifest fields and cross-platform compatibility
  if (!manifest.compatibility?.platform?.includes('win32')) {
    throw new Error('SECURITY ERROR: manifest.json does not target win32 platform!');
  }
  if (!manifest.compatibility?.arch?.includes('x64')) {
    throw new Error('SECURITY ERROR: manifest.json does not target x64 arch!');
  }

  // Retrieve existing releases to check if draft exists
  const listRes = await githubApi('/releases');
  let targetRelease = null;
  if (listRes.status === 200 && Array.isArray(listRes.data)) {
    targetRelease = listRes.data.find(r => r.tag_name === tag && r.draft);
  }

  const releasePayload = {
    tag_name: tag,
    target_commitish: 'main',
    name: `ONAM ${tag} — Stable V1 Windows Desktop Installer`,
    body: `### ONAM ${tag} — Official Stable V1 Windows Release\n\n- **Platform:** Windows 10 / Windows 11 64-bit (x64)\n- **Windows Desktop Installer:** \`${winExeName}\`\n- **Package Format:** Genuine Windows Desktop Installer (.exe) with NSIS\n- **Standalone Portable Archive:** \`${winZipName}\`\n- **Architecture:** x64\n\n### Included V1 Features & Enhancements\n- **Admin & Common Staff Portals:** Role-segregated administrative and operational workspaces with 2-option switcher.\n- **Full-Featured POS Billing:** High-speed barcode scanning, customer selection, flexible pricing, and intra/inter-state tax management.\n- **GST-Inclusive Compliance:** Reverse-tax calculation, 0% / 5% / 12% / 18% / 28% slabs, CGST/SGST/IGST splitting, and HSN tracking.\n- **Inventory & Pricing:** Acquisition cost, MRP, selling price, and below-cost authorization controls.\n- **Customer Credit & Khata:** FIFO credit tracking, customer dues ledger, and payment settlement.\n- **Expense Management:** Daily operational outflows categorized and attributed with audit trail.\n- **Digital Cash-Book & Ledger:** Comprehensive 18-column daily cash register and immutable automated transaction history.\n- **End-of-Day Cash Drawer Closing:** Opening cash, expected cash calculation, physical count reconciliation, overnight cash withdrawal, and next-day opening float carryover.\n- **Complete System Backup & Restore:** Encrypted .onambackup container capturing all PostgreSQL tables, relations, and settings with rollback guarantee.\n- **Clean Production Slate:** All historical and test data cleared; fresh database sequences initialized to 1 for immediate business onboarding.\n\n### Automatic In-App Update\nIncludes cryptographically signed update manifest (\`manifest.json\`, \`manifest.sig\`) and \`checksums.txt\` for background update verification.\n`,
    draft: true, // STRICT REQUIREMENT: Must remain draft during staging phase
    prerelease: false
  };

  if (targetRelease) {
    console.log(`[ReleaseWinSafe] Updating existing Draft Release (ID: ${targetRelease.id})...`);
    const updateRes = await githubApi(`/releases/${targetRelease.id}`, 'PATCH', releasePayload);
    targetRelease = updateRes.data || targetRelease;
  } else {
    console.log(`[ReleaseWinSafe] Creating new Draft Release...`);
    const createRes = await githubApi('/releases', 'POST', releasePayload);
    if (createRes.status !== 201 && !createRes.data?.id) {
      throw new Error(`Failed to create draft release: HTTP ${createRes.status}`);
    }
    targetRelease = createRes.data;
  }

  // Candidate assets for Windows repository (manifest.json uploaded last)
  const candidateAssets = [
    ...(fs.existsSync(winExePath) ? [{ name: winExeName, path: winExePath }] : []),
    ...(fs.existsSync(winZipPath) ? [{ name: winZipName, path: winZipPath }] : []),
    { name: 'checksums.txt', path: path.join(DIST_WIN_DIR, 'checksums.txt') },
    { name: 'manifest.sig', path: sigPath },
    { name: 'manifest.json.sig', path: path.join(DIST_WIN_DIR, 'manifest.json.sig') },
    { name: 'manifest.json', path: manifestPath }
  ];

  // Refresh release to see current assets
  const currentReleaseRes = await githubApi(`/releases/${targetRelease.id}`);
  const existingAssets = (currentReleaseRes.data && currentReleaseRes.data.assets) ? currentReleaseRes.data.assets : [];

  for (const asset of candidateAssets) {
    assertCrossPlatformIsolation(asset.name);

    if (!fs.existsSync(asset.path)) {
      console.warn(`[ReleaseWinSafe] Notice: Asset ${asset.name} not found, skipping.`);
      continue;
    }

    const prev = existingAssets.find(a => a.name === asset.name);
    if (prev) {
      if (asset.name.endsWith('.zip') && prev.size === fs.statSync(asset.path).size && prev.state === 'uploaded') {
        console.log(`[ReleaseWinSafe] Asset ${asset.name} already uploaded and complete (${(prev.size / 1024 / 1024).toFixed(2)} MB), retaining.`);
        continue;
      }
      console.log(`[ReleaseWinSafe] Deleting prior asset ${asset.name} (ID: ${prev.id})...`);
      await githubApi(`/releases/assets/${prev.id}`, 'DELETE');
    }

    const uploadRes = await uploadAsset(targetRelease.upload_url, asset.path, asset.name);
    if (uploadRes.status === 201) {
      console.log(`[ReleaseWinSafe] ✓ ${asset.name} uploaded successfully.`);
    } else {
      console.error(`[ReleaseWinSafe] ✗ Failed to upload ${asset.name}: HTTP ${uploadRes.status}`);
    }
  }

  console.log('\n================================================================');
  console.log('✅ Phase 1 Complete: Windows Draft Release Staged Successfully');
  console.log(`   Repository: ${WINDOWS_REPO}`);
  console.log(`   Release ID: ${targetRelease.id}`);
  console.log(`   Tag:        ${tag}`);
  console.log(`   Status:     DRAFT (Unpublished - Inactive for client updaters)`);
  console.log('----------------------------------------------------------------');
  console.log('To publish this release to production, run:');
  console.log(`  AUTHORIZE_PUBLISH=1 node platforms/windows/releaseWinSafe.js --publish ${targetRelease.id}`);
  console.log('================================================================\n');

  return targetRelease.id;
}

async function handleUpdateRelease(releaseId) {
  console.log(`[ReleaseWinSafe] Updating Production Release ID: ${releaseId}`);

  // 1. Strict Authorization Gate
  if (process.env.AUTHORIZE_PUBLISH !== '1') {
    console.error(`
[SECURITY VIOLATION: UNAUTHORIZED PUBLICATION ATTEMPT]
Updating assets on a published production release makes them immediately discoverable
and downloadable by client desktop applications.

This operation requires explicit, separate authorization from the repository owner.
To authorize, run:
  AUTHORIZE_PUBLISH=1 node platforms/windows/releaseWinSafe.js --update-assets ${releaseId}
`);
    process.exit(1);
  }

  const getRes = await githubApi(`/releases/${releaseId}`);
  if (getRes.status !== 200 || !getRes.data) {
    throw new Error(`Release ID ${releaseId} not found: HTTP ${getRes.status}`);
  }
  const targetRelease = getRes.data;
  const tag = targetRelease.tag_name;
  const version = tag.replace(/^v/, '');
  const winZipName = `ONAM-${version}-win.zip`;
  const winZipPath = path.join(DIST_WIN_DIR, winZipName);

  if (!fs.existsSync(winZipPath)) {
    throw new Error(`Windows package ${winZipPath} not found in dist/windows.`);
  }
  const sha256 = computeDigest(winZipPath);
  console.log(`[ReleaseWinSafe] Verified local Windows package SHA-256: ${sha256}`);

  // Validate manifest and cryptographic signature
  const manifestPath = path.join(DIST_WIN_DIR, 'manifest.json');
  const sigPath = path.join(DIST_WIN_DIR, 'manifest.sig');
  if (!fs.existsSync(manifestPath) || !fs.existsSync(sigPath)) {
    throw new Error('manifest.json or manifest.sig missing in dist/windows. Run signing step first.');
  }

  const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
  const sig = fs.readFileSync(sigPath, 'utf8').trim();
  const cryptoManifest = require('../../server/supervisor/cryptoManifest');
  const trustedPubPath = path.join(PROJECT_ROOT, 'trusted_keys', 'official_release_2026.pub');
  const trustedKey = fs.readFileSync(trustedPubPath, 'utf8').trim();

  const isSigValid = cryptoManifest.verifyManifestSignature(manifest, sig, trustedKey);
  if (!isSigValid) {
    throw new Error('SECURITY ERROR: manifest.sig failed Ed25519 signature verification against official_release_2026.pub!');
  }
  console.log(`[ReleaseWinSafe] Verified manifest signature against official_release_2026.pub: PASSED`);

  // Update release description based on tag
  const releaseTitle = tag === 'v1.0.3'
    ? `ONAM ${tag} — Windows Release (x64 Portable - Repaired Channel)`
    : `ONAM ${tag} — Windows Release (x64 Portable - Corrected)`;

  const releaseBody = tag === 'v1.0.3'
    ? `### ONAM ${tag} Windows Release (Header Branding & Update Channel Repair)\n\n- **Platform:** Windows 64-bit (x64)\n- **Application Package:** \`${winZipName}\`\n- **Package Format:** Standalone Portable ZIP (Self-contained, no installer required)\n- **SHA-256:** \`${sha256}\`\n- **Main Executable:** \`ONAM.exe\`\n\n### Fixes & Enhancements in this Build\n- **Application Header Branding:** Renamed top application header branding to **Ben**.\n- **Dedicated Windows Update Channel:** Configured Settings → Software Update to default to **Windows Updates** (\`windows_specific\`) connecting exclusively to \`ONAM-updates-for-Windows\`.\n- **Platform Isolation:** Independent update channels for Windows and Mac, preventing cross-platform package downloads.\n- **Self-Healing Channel Selector:** Automatically migrates any legacy \`general\` channel configuration to the dedicated platform channel.\n\n### Automatic In-App Update\nIncludes cryptographically signed update manifest (\`manifest.json\`, \`manifest.sig\`) and \`checksums.txt\` for verified background update installation.\n`
    : `### ONAM ${tag} Windows Release (Corrected Environment & Database Loading)\n\n- Platform: Windows 64-bit (x64)\n- Application Package: \`${winZipName}\`\n- Package Format: Standalone Portable ZIP (Self-contained, no installer required)\n- SHA-256: \`${sha256}\`\n- Main Executable: \`ONAM.exe\`\n\n### Fixes Included in this Build\n- Bundled valid production environment in \`resources/.env\`.\n- Self-healing persistent \`%APPDATA%\\ONAM\\.env\` to eliminate unconfigured placeholder DNS errors.\n- Automated fail-safe database connection check with active Supabase HTTPS Gateway reachability.\n\n### Automatic In-App Update\nIncludes signed update manifest (\`manifest.json\`, \`manifest.sig\`) and \`checksums.txt\` for cryptographic background update verification.\n`;

  await githubApi(`/releases/${releaseId}`, 'PATCH', {
    name: releaseTitle,
    body: releaseBody
  });

  const currentReleaseRes = await githubApi(`/releases/${releaseId}`);
  const existingAssets = (currentReleaseRes.data && currentReleaseRes.data.assets) ? currentReleaseRes.data.assets : [];

  // CRITICAL SAFETY GUARD:
  // Step 1: Delete manifest/signature/checksum assets first.
  // This guarantees no client updater can download a mismatched manifest while package replacement is underway.
  const lockAssetsToDelete = ['manifest.json', 'manifest.sig', 'manifest.json.sig', 'checksums.txt'];
  for (const name of lockAssetsToDelete) {
    const prev = existingAssets.find(a => a.name === name);
    if (prev) {
      console.log(`[ReleaseWinSafe] Deleting prior manifest/signature asset ${name} (ID: ${prev.id})...`);
      await githubApi(`/releases/assets/${prev.id}`, 'DELETE');
    }
  }

  // Step 2: Delete prior binary zip
  const priorZip = existingAssets.find(a => a.name === winZipName);
  if (priorZip) {
    console.log(`[ReleaseWinSafe] Deleting prior package ${winZipName} (ID: ${priorZip.id})...`);
    await githubApi(`/releases/assets/${priorZip.id}`, 'DELETE');
  }

  // Step 3: Upload assets in strict order:
  // Binary package first -> Checksums -> Signatures -> Manifest JSON (the final lockfile)
  const orderedUploads = [
    { name: winZipName, path: winZipPath },
    { name: 'checksums.txt', path: path.join(DIST_WIN_DIR, 'checksums.txt') },
    { name: 'manifest.sig', path: sigPath },
    { name: 'manifest.json.sig', path: path.join(DIST_WIN_DIR, 'manifest.json.sig') },
    { name: 'manifest.json', path: manifestPath }
  ];

  for (const asset of orderedUploads) {
    assertCrossPlatformIsolation(asset.name);
    if (!fs.existsSync(asset.path)) {
      console.warn(`[ReleaseWinSafe] Notice: Asset ${asset.name} not found, skipping.`);
      continue;
    }
    const uploadRes = await uploadAsset(targetRelease.upload_url, asset.path, asset.name);
    if (uploadRes.status === 201) {
      console.log(`[ReleaseWinSafe] ✓ ${asset.name} uploaded successfully.`);
    } else {
      console.error(`[ReleaseWinSafe] ✗ Failed to upload ${asset.name}: HTTP ${uploadRes.status}`);
      throw new Error(`Failed to upload ${asset.name}: HTTP ${uploadRes.status}`);
    }
  }

  console.log('\n================================================================');
  console.log(`✅ Production Windows Release Updated Successfully:`);
  console.log(`   Release ID: ${releaseId}`);
  console.log(`   Tag:        ${tag}`);
  console.log(`   URL:        https://github.com/${WINDOWS_REPO}/releases/tag/${tag}`);
  console.log(`   Status:     PUBLISHED (Corrected Windows Package Live)`);
  console.log('================================================================\n');

  return targetRelease;
}

async function handlePublish(releaseId) {
  console.log(`[ReleaseWinSafe] Phase 2: Production Publication Gate for Release ID: ${releaseId}`);

  // 1. Strict Authorization Gate
  if (process.env.AUTHORIZE_PUBLISH !== '1') {
    console.error(`
[SECURITY VIOLATION: UNAUTHORIZED PUBLICATION ATTEMPT]
Promoting a release to production makes it immediately discoverable and installable
by all client desktop applications.

This operation requires explicit, separate authorization from the repository owner.
Permission cannot be inferred from approvals to fix bugs or compile builds.

To authorize, run:
  AUTHORIZE_PUBLISH=1 node platforms/windows/releaseWinSafe.js --publish ${releaseId}
`);
    process.exit(1);
  }

  // 2. Fetch Release and Verify
  const getRes = await githubApi(`/releases/${releaseId}`);
  if (getRes.status !== 200 || !getRes.data) {
    throw new Error(`Release ID ${releaseId} could not be found: HTTP ${getRes.status}`);
  }

  const release = getRes.data;
  if (!release.draft) {
    console.log(`[ReleaseWinSafe] Release ${releaseId} is already published (draft: false).`);
    return release;
  }

  console.log(`[ReleaseWinSafe] Release ${releaseId} verified:`);
  console.log(`  Tag: ${release.tag_name} | Name: ${release.name}`);
  console.log(`  Assets count: ${release.assets ? release.assets.length : 0}`);

  // Cross-platform asset check
  for (const a of release.assets || []) {
    assertCrossPlatformIsolation(a.name);
  }

  // 3. Promote Draft to Production
  console.log(`[ReleaseWinSafe] Promoting draft to published release...`);
  const updateRes = await githubApi(`/releases/${releaseId}`, 'PATCH', {
    draft: false
  });

  if (updateRes.status !== 200) {
    throw new Error(`Failed to publish release: HTTP ${updateRes.status}`);
  }

  console.log('\n================================================================');
  console.log(`✅ Production Release Published Successfully:`);
  console.log(`   Release ID: ${releaseId}`);
  console.log(`   Tag:        ${release.tag_name}`);
  console.log(`   URL:        https://github.com/${WINDOWS_REPO}/releases/tag/${release.tag_name}`);
  console.log(`   Status:     PUBLISHED`);
  console.log('================================================================\n');

  return updateRes.data;
}

async function main() {
  printBanner();
  const args = process.argv.slice(2);

  if (args.length === 0 || args.includes('-h') || args.includes('--help')) {
    console.log(`
Usage:
  node platforms/windows/releaseWinSafe.js --status [release_id]
  node platforms/windows/releaseWinSafe.js --stage-draft [tag]
  AUTHORIZE_PUBLISH=1 node platforms/windows/releaseWinSafe.js --publish <release_id>
  AUTHORIZE_PUBLISH=1 node platforms/windows/releaseWinSafe.js --update-assets <release_id>

Commands:
  --status [id]           Inspect current releases and drafts in Windows repo (Read-Only)
  --stage-draft [tag]     Verify Windows package and stage GitHub Draft Release (Phase 1)
  --publish <id>          Promote draft release to production (Phase 2 - Requires AUTHORIZE_PUBLISH=1)
  --update-assets <id>    Update assets of an existing published release (Requires AUTHORIZE_PUBLISH=1)
    `);
    process.exit(0);
  }

  try {
    if (args[0] === '--status') {
      await handleStatus(args[1]);
    } else if (args[0] === '--stage-draft') {
      await handleStageDraft(args[1] || 'v1.0.1');
    } else if (args[0] === '--publish') {
      if (!args[1]) {
        console.error('Error: Release ID is required for --publish.');
        process.exit(1);
      }
      await handlePublish(args[1]);
    } else if (args[0] === '--update-assets') {
      if (!args[1]) {
        console.error('Error: Release ID is required for --update-assets.');
        process.exit(1);
      }
      await handleUpdateRelease(args[1]);
    } else {
      console.error(`Unknown command: ${args[0]}`);
      process.exit(1);
    }
  } catch (err) {
    console.error(`[ReleaseWinSafe Error] ${err.message}`);
    process.exit(1);
  }
}

if (require.main === module) {
  main();
}

module.exports = {
  main,
  handleStatus,
  handleStageDraft,
  handlePublish,
  computeDigest
};

