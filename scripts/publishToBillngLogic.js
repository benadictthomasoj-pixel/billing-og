#!/usr/bin/env node
/**
 * ==============================================================================
 * Publish ONAM v1.0.10 Windows Release to benadictthomasoj-pixel/billng-logic
 * File: scripts/publishToBillngLogic.js
 * ==============================================================================
 */

const fs = require('fs');
const path = require('path');
const https = require('https');
const crypto = require('crypto');
const { execSync } = require('child_process');

const PROJECT_ROOT = path.resolve(__dirname, '..');
const DIST_WIN_DIR = path.join(PROJECT_ROOT, 'dist', 'windows');
const TARGET_REPO = 'benadictthomasoj-pixel/billng-logic';
const TAG = 'v1.0.10';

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

function githubApi(endpoint, method = 'GET', postData = null) {
  const token = getGitHubToken();
  if (!token) throw new Error('GitHub token not found.');

  return new Promise((resolve, reject) => {
    const fullPath = endpoint.startsWith('http')
      ? new URL(endpoint).pathname + new URL(endpoint).search
      : `/repos/${TARGET_REPO}${endpoint}`;

    const req = https.request({
      hostname: 'api.github.com',
      path: fullPath,
      method: method,
      headers: {
        'User-Agent': 'ONAM-Supervisor/1.0',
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
  if (!token) throw new Error('GitHub token not found.');

  return new Promise((resolve, reject) => {
    const cleanUrl = uploadUrlTemplate.replace(/\{.*?\}$/, '') + `?name=${encodeURIComponent(fileName)}`;
    const u = new URL(cleanUrl);
    const fileBuf = fs.readFileSync(filePath);
    console.log(`[Upload] Uploading ${fileName} (${(fileBuf.length / 1024 / 1024).toFixed(2)} MB)...`);

    const req = https.request({
      hostname: u.hostname,
      path: u.pathname + u.search,
      method: 'POST',
      headers: {
        'User-Agent': 'ONAM-Supervisor/1.0',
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
    req.write(fileBuf);
    req.end();
  });
}

async function main() {
  console.log('================================================================');
  console.log(` Publishing ONAM Windows v1.0.10 to ${TARGET_REPO}`);
  console.log('================================================================\n');

  // Verify local release files exist
  const winZipPath = path.join(DIST_WIN_DIR, 'ONAM-1.0.10-win.zip');
  const manifestPath = path.join(DIST_WIN_DIR, 'manifest.json');
  const sigPath = path.join(DIST_WIN_DIR, 'manifest.sig');
  const sigJsonPath = path.join(DIST_WIN_DIR, 'manifest.json.sig');
  const checksumsPath = path.join(DIST_WIN_DIR, 'checksums.txt');

  if (!fs.existsSync(winZipPath)) throw new Error(`Missing ${winZipPath}`);
  if (!fs.existsSync(manifestPath)) throw new Error(`Missing ${manifestPath}`);
  if (!fs.existsSync(sigPath)) throw new Error(`Missing ${sigPath}`);
  if (!fs.existsSync(checksumsPath)) throw new Error(`Missing ${checksumsPath}`);

  const zipBytes = fs.readFileSync(winZipPath);
  const zipSha = crypto.createHash('sha256').update(zipBytes).digest('hex');
  console.log(`[Preflight] Local Windows package: ONAM-1.0.10-win.zip`);
  console.log(`  Size:   ${(zipBytes.length / 1024 / 1024).toFixed(2)} MB`);
  console.log(`  SHA256: ${zipSha}\n`);

  // Check if release exists
  const existingRelRes = await githubApi(`/releases/tags/${TAG}`);
  let targetRelease = null;

  if (existingRelRes.status === 200 && existingRelRes.data && existingRelRes.data.id) {
    console.log(`[Release] Found existing release for tag ${TAG} (ID: ${existingRelRes.data.id})`);
    targetRelease = existingRelRes.data;
  } else {
    console.log(`[Release] Creating new release for tag ${TAG}...`);
    const createRes = await githubApi('/releases', 'POST', JSON.stringify({
      tag_name: TAG,
      target_commitish: 'main',
      name: `ONAM v1.0.10 Windows Release`,
      body: `## ONAM Retail POS & Billing System - Windows v1.0.10 Release\n\nFull Windows desktop application package for ONAM Billing.\n\n### Included Artifacts\n- **ONAM-1.0.10-win.zip**: Standalone Windows x64 application package (SHA-256: \`${zipSha}\`)\n- **manifest.json**: Cryptographic update manifest\n- **manifest.sig**: Detached Ed25519 signature\n- **checksums.txt**: SHA-256 verification checksums`,
      draft: false,
      prerelease: false
    }));

    if (createRes.status !== 201) {
      throw new Error(`Failed to create release: HTTP ${createRes.status} ${JSON.stringify(createRes.data)}`);
    }
    targetRelease = createRes.data;
    console.log(`[Release] ✓ Created release ID: ${targetRelease.id}`);
  }

  // Upload assets in strict order: binary first, then checksums, then signatures, then manifest
  const orderedUploads = [
    { name: 'ONAM-1.0.10-win.zip', path: winZipPath },
    { name: 'checksums.txt', path: checksumsPath },
    { name: 'manifest.sig', path: sigPath },
    { name: 'manifest.json.sig', path: fs.existsSync(sigJsonPath) ? sigJsonPath : sigPath },
    { name: 'manifest.json', path: manifestPath }
  ];

  const currentReleaseRes = await githubApi(`/releases/${targetRelease.id}`);
  const existingAssets = (currentReleaseRes.data && currentReleaseRes.data.assets) ? currentReleaseRes.data.assets : [];

  for (const asset of orderedUploads) {
    const prev = existingAssets.find(a => a.name === asset.name);
    if (prev) {
      if (asset.name.endsWith('.zip') && prev.size === fs.statSync(asset.path).size && prev.state === 'uploaded') {
        console.log(`[Upload] Asset ${asset.name} already uploaded and complete (${(prev.size / 1024 / 1024).toFixed(2)} MB), retaining.`);
        continue;
      }
      console.log(`[Upload] Deleting prior asset ${asset.name} (ID: ${prev.id})...`);
      await githubApi(`/releases/assets/${prev.id}`, 'DELETE');
    }

    const uploadRes = await uploadAsset(targetRelease.upload_url, asset.path, asset.name);
    if (uploadRes.status === 201) {
      console.log(`[Upload] ✓ ${asset.name} uploaded successfully.`);
    } else {
      throw new Error(`Failed to upload ${asset.name}: HTTP ${uploadRes.status} ${JSON.stringify(uploadRes.data)}`);
    }
  }

  // Final verification
  console.log('\n--- Final Verification ---');
  const verifyRes = await githubApi(`/releases/${targetRelease.id}`);
  const finalAssets = verifyRes.data.assets || [];
  console.log(`Published Assets count: ${finalAssets.length}`);
  for (const a of finalAssets) {
    console.log(`  * ${a.name.padEnd(25)}: ${(a.size / 1024 / 1024).toFixed(2)} MB | State: ${a.state}`);
  }

  console.log('\n================================================================');
  console.log(`✅ Release Published Successfully:`);
  console.log(`   Release URL: ${verifyRes.data.html_url}`);
  console.log(`   Tag:         ${TAG}`);
  console.log('================================================================\n');
}

main().catch(err => {
  console.error('\n[FATAL ERROR]', err.message);
  process.exit(1);
});

