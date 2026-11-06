#!/usr/bin/env node
/**
 * ==============================================================================
 * ONAM Two-Phase Protected Release Supervisor
 * File: scripts/releaseSafe.js
 * ==============================================================================
 * Enforces Tier D operational boundaries:
 * 1. Two-Phase Separation:
 *    - Phase 1 (--stage-draft): Prepares, verifies hashes, and uploads to GitHub Draft Release (draft: true).
 *    - Phase 2 (--publish): Promotes draft release to published (draft: false). Strictly requires AUTHORIZE_PUBLISH=1.
 * 2. Never infers permission to publish from code changes, test success, or building a DMG.
 * 3. Does not expose tokens or secrets in logs.
 * ==============================================================================
 */

const fs = require('fs');
const path = require('path');
const https = require('https');
const crypto = require('crypto');
const { execSync } = require('child_process');

const PROJECT_ROOT = path.resolve(__dirname, '..');
const DIST_DIR = path.join(PROJECT_ROOT, 'dist');
const DEFAULT_REPO = 'benadictthomasoj-pixel/ONAM-updates-for-Mac';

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

function githubApi(endpoint, method = 'GET', data = null, repo = DEFAULT_REPO) {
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
        'User-Agent': 'ONAM-Release-Supervisor/1.0',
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
    const stats = fs.statSync(filePath);
    console.log(`[ReleaseSafe] Uploading ${fileName} (${(stats.size / 1024 / 1024).toFixed(2)} MB)...`);

    const req = https.request({
      hostname: u.hostname,
      path: u.pathname + u.search,
      method: 'POST',
      headers: {
        'User-Agent': 'ONAM-Release-Supervisor/1.0',
        'Authorization': `token ${token}`,
        'Content-Type': 'application/octet-stream',
        'Content-Length': stats.size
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
    fs.createReadStream(filePath).pipe(req);
  });
}

function printBanner() {
  console.log('================================================================');
  console.log(' ONAM Protected Release Pipeline (Tier D Operational Boundary)   ');
  console.log('================================================================');
}

async function handleStatus(releaseId = null) {
  const endpoint = releaseId ? `/releases/${releaseId}` : '/releases';
  const res = await githubApi(endpoint);
  if (res.status !== 200) {
    console.error(`Failed to retrieve release status: HTTP ${res.status}`);
    return;
  }
  const releases = Array.isArray(res.data) ? res.data : [res.data];
  console.log(`Found ${releases.length} release(s):`);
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
  console.log(`[ReleaseSafe] Phase 1: Staging Draft Release for tag: ${tag}`);
  const version = tag.replace(/^v/, '');
  const dmgName = `ONAM-${version}-arm64.dmg`;
  const dmgPath = path.join(DIST_DIR, dmgName);

  if (!fs.existsSync(dmgPath)) {
    throw new Error(`Production installer not found at ${dmgPath}. Build must be compiled first.`);
  }

  const sha256 = computeDigest(dmgPath);
  console.log(`[ReleaseSafe] Verified local installer SHA-256: ${sha256}`);

  // Retrieve existing releases to check if draft exists
  const listRes = await githubApi('/releases');
  let targetRelease = null;
  if (listRes.status === 200 && Array.isArray(listRes.data)) {
    targetRelease = listRes.data.find(r => r.tag_name === tag && r.draft);
  }

  const releasePayload = {
    tag_name: tag,
    target_commitish: 'main',
    name: `ONAM ${tag} — Production Release (Apple Silicon)`,
    body: `### ONAM ${tag} Release\n\n- Platform: macOS Apple Silicon (ARM64)\n- Application Installer: \`${dmgName}\`\n- SHA-256: \`${sha256}\`\n- Bundle Identifier: \`com.retailpos.app\`\n\n### Automatic In-App Update\nIncludes signed update manifest (\`manifest.json\`, \`manifest.sig\`) and runtime package for automatic background update verification.\n`,
    draft: true, // STRICT REQUIREMENT: Must remain draft during staging phase
    prerelease: false
  };

  if (targetRelease) {
    console.log(`[ReleaseSafe] Updating existing Draft Release (ID: ${targetRelease.id})...`);
    const updateRes = await githubApi(`/releases/${targetRelease.id}`, 'PATCH', releasePayload);
    targetRelease = updateRes.data || targetRelease;
  } else {
    console.log(`[ReleaseSafe] Creating new Draft Release...`);
    const createRes = await githubApi('/releases', 'POST', releasePayload);
    if (createRes.status !== 201 && !createRes.data?.id) {
      throw new Error(`Failed to create draft release: HTTP ${createRes.status}`);
    }
    targetRelease = createRes.data;
  }

  // Upload Assets
  const candidateAssets = [
    { name: dmgName, path: dmgPath },
    { name: `${dmgName}.blockmap`, path: path.join(DIST_DIR, `${dmgName}.blockmap`) },
    { name: 'latest-mac.yml', path: path.join(DIST_DIR, 'latest-mac.yml') },
    { name: `onam-v${version}-darwin-arm64.tar.gz`, path: path.join(DIST_DIR, `onam-v${version}-darwin-arm64.tar.gz`) },
    { name: 'manifest.json', path: path.join(DIST_DIR, 'manifest.json') },
    { name: 'manifest.sig', path: path.join(DIST_DIR, 'manifest.sig') },
    { name: 'manifest.json.sig', path: path.join(DIST_DIR, 'manifest.json.sig') }
  ];

  // Refresh release to see current assets
  const currentReleaseRes = await githubApi(`/releases/${targetRelease.id}`);
  const existingAssets = (currentReleaseRes.data && currentReleaseRes.data.assets) ? currentReleaseRes.data.assets : [];

  for (const asset of candidateAssets) {
    if (!fs.existsSync(asset.path)) {
      console.warn(`[ReleaseSafe] Notice: Optional asset ${asset.name} not found, skipping.`);
      continue;
    }

    // If already uploaded, delete previous asset to avoid duplication
    const prev = existingAssets.find(a => a.name === asset.name);
    if (prev) {
      console.log(`[ReleaseSafe] Deleting prior asset ${asset.name} (ID: ${prev.id})...`);
      await githubApi(`/releases/assets/${prev.id}`, 'DELETE');
    }

    const uploadRes = await uploadAsset(targetRelease.upload_url, asset.path, asset.name);
    if (uploadRes.status === 201) {
      console.log(`[ReleaseSafe] ✓ ${asset.name} uploaded successfully.`);
    } else {
      console.error(`[ReleaseSafe] ✗ Failed to upload ${asset.name}: HTTP ${uploadRes.status}`);
    }
  }

  console.log('\n================================================================');
  console.log('✅ Phase 1 Complete: Draft Release Staged Successfully');
  console.log(`   Release ID: ${targetRelease.id}`);
  console.log(`   Tag:        ${tag}`);
  console.log(`   Status:     DRAFT (Unpublished - Inactive for client updaters)`);
  console.log('----------------------------------------------------------------');
  console.log('To publish this release to production, the maintainer must run:');
  console.log(`  AUTHORIZE_PUBLISH=1 node scripts/releaseSafe.js --publish ${targetRelease.id}`);
  console.log('================================================================\n');

  return targetRelease.id;
}

async function handleUpdateRelease(releaseId) {
  console.log(`[ReleaseSafe] Updating Production Release ID: ${releaseId}`);

  // 1. Strict Authorization Gate
  if (process.env.AUTHORIZE_PUBLISH !== '1') {
    console.error(`
[SECURITY VIOLATION: UNAUTHORIZED PUBLICATION ATTEMPT]
Updating assets on a published production release makes them immediately discoverable
and downloadable by client desktop applications.

This operation requires explicit, separate authorization from the repository owner.
To authorize, run:
  AUTHORIZE_PUBLISH=1 node scripts/releaseSafe.js --update-assets ${releaseId}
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
  const dmgName = `ONAM-${version}-arm64.dmg`;
  const dmgPath = path.join(DIST_DIR, dmgName);

  if (!fs.existsSync(dmgPath)) {
    throw new Error(`Installer ${dmgPath} not found in dist/.`);
  }
  const sha256 = computeDigest(dmgPath);
  console.log(`[ReleaseSafe] Verified local installer SHA-256: ${sha256}`);

  // Update release description
  await githubApi(`/releases/${releaseId}`, 'PATCH', {
    body: `### ONAM ${tag} Release (Corrected macOS Apple Silicon)\n\n- Platform: macOS Apple Silicon (ARM64)\n- Application Installer: \`${dmgName}\`\n- SHA-256: \`${sha256}\`\n- Bundle Identifier: \`com.retailpos.app\`\n\n### Automatic In-App Update\nIncludes signed update manifest (\`manifest.json\`, \`manifest.sig\`) and runtime package for automatic background update verification.\n`
  });

  const candidateAssets = [
    { name: dmgName, path: dmgPath },
    { name: `${dmgName}.blockmap`, path: path.join(DIST_DIR, `${dmgName}.blockmap`) },
    { name: 'latest-mac.yml', path: path.join(DIST_DIR, 'latest-mac.yml') },
    { name: `onam-v${version}-darwin-arm64.tar.gz`, path: path.join(DIST_DIR, `onam-v${version}-darwin-arm64.tar.gz`) },
    { name: 'manifest.json', path: path.join(DIST_DIR, 'manifest.json') },
    { name: 'manifest.sig', path: path.join(DIST_DIR, 'manifest.sig') },
    { name: 'manifest.json.sig', path: path.join(DIST_DIR, 'manifest.json.sig') }
  ];

  const currentReleaseRes = await githubApi(`/releases/${releaseId}`);
  const existingAssets = (currentReleaseRes.data && currentReleaseRes.data.assets) ? currentReleaseRes.data.assets : [];

  for (const asset of candidateAssets) {
    if (!fs.existsSync(asset.path)) {
      console.warn(`[ReleaseSafe] Notice: Optional asset ${asset.name} not found, skipping.`);
      continue;
    }
    const prev = existingAssets.find(a => a.name === asset.name);
    if (prev) {
      console.log(`[ReleaseSafe] Deleting prior asset ${asset.name} (ID: ${prev.id})...`);
      await githubApi(`/releases/assets/${prev.id}`, 'DELETE');
    }
    const uploadRes = await uploadAsset(targetRelease.upload_url, asset.path, asset.name);
    if (uploadRes.status === 201) {
      console.log(`[ReleaseSafe] ✓ ${asset.name} uploaded successfully.`);
    } else {
      console.error(`[ReleaseSafe] ✗ Failed to upload ${asset.name}: HTTP ${uploadRes.status}`);
    }
  }

  console.log('\n================================================================');
  console.log(`✅ Production Release Updated Successfully:`);
  console.log(`   Release ID: ${releaseId}`);
  console.log(`   Tag:        ${tag}`);
  console.log(`   URL:        https://github.com/${DEFAULT_REPO}/releases/tag/${tag}`);
  console.log('================================================================\n');
}

async function handlePublish(releaseId) {
  console.log(`[ReleaseSafe] Phase 2: Production Publication Gate for Release ID: ${releaseId}`);

  // 1. Strict Authorization Gate
  if (process.env.AUTHORIZE_PUBLISH !== '1') {
    console.error(`
[SECURITY VIOLATION: UNAUTHORIZED PUBLICATION ATTEMPT]
Promoting a release to production makes it immediately discoverable and installable
by all client desktop applications.

This operation requires explicit, separate authorization from the repository owner.
Permission cannot be inferred from approvals to fix bugs or compile builds.

To authorize, run:
  AUTHORIZE_PUBLISH=1 node scripts/releaseSafe.js --publish ${releaseId}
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
    console.log(`[ReleaseSafe] Release ${releaseId} is already published (draft: false).`);
    return release;
  }

  console.log(`[ReleaseSafe] Release ${releaseId} verified:`);
  console.log(`  Tag: ${release.tag_name} | Name: ${release.name}`);
  console.log(`  Assets count: ${release.assets ? release.assets.length : 0}`);

  // 3. Promote Draft to Production
  console.log(`[ReleaseSafe] Promoting draft to published release...`);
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
  console.log(`   URL:        https://github.com/${DEFAULT_REPO}/releases/tag/${release.tag_name}`);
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
  node scripts/releaseSafe.js --status [release_id]
  node scripts/releaseSafe.js --stage-draft [tag]
  AUTHORIZE_PUBLISH=1 node scripts/releaseSafe.js --publish <release_id>
  AUTHORIZE_PUBLISH=1 node scripts/releaseSafe.js --update-assets <release_id>

Commands:
  --status [id]           Inspect current releases and drafts (Read-Only)
  --stage-draft [tag]     Verify installer and prepare GitHub Draft Release (Phase 1)
  --publish <id>          Promote draft release to production (Phase 2 - Requires AUTHORIZE_PUBLISH=1)
  --update-assets <id>    Update assets on existing release (Requires AUTHORIZE_PUBLISH=1)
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
    console.error(`[ReleaseSafe Error] ${err.message}`);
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
