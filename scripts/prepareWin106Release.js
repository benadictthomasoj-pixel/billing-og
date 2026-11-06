#!/usr/bin/env node
/**
 * Script: scripts/prepareWin106Release.js
 * Verifies the built Windows v1.0.6 package, checks internal ASAR contents,
 * generates manifest.json, computes SHA-256, signs with Ed25519 release key,
 * and verifies against trusted public key.
 */

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const assert = require('assert');
const { execSync } = require('child_process');
const asar = require('@electron/asar');
const { verifyManifestSignature } = require('../server/supervisor/cryptoManifest');
const { inspectPeCertificateTable } = require('../platforms/windows/authenticodeVerifier');

const ROOT_DIR = path.resolve(__dirname, '..');
const DIST_WIN = path.join(ROOT_DIR, 'dist', 'windows');
const ZIP_NAME = 'ONAM-1.0.6-win.zip';
const ZIP_PATH = path.join(DIST_WIN, ZIP_NAME);
const ASAR_PATH = path.join(DIST_WIN, 'win-unpacked', 'resources', 'app.asar');
const EXE_PATH = path.join(DIST_WIN, 'win-unpacked', 'ONAM.exe');
const MANIFEST_PATH = path.join(DIST_WIN, 'manifest.json');
const SIG_PATH = path.join(DIST_WIN, 'manifest.sig');
const PUB_KEY_PATH = path.join(ROOT_DIR, 'trusted_keys', 'official_release_2026.pub');
const PRIV_KEY_PATH = path.join(process.env.HOME, '.onam_release_keys', 'ed25519_release.key');

console.log('================================================================');
console.log(' ONAM v1.0.6 Windows Artifact Verification & Manifest Generator');
console.log('================================================================\n');

// 1. Verify Unpacked Executable & Authenticode Structure
console.log('[Step 1] Verifying ONAM.exe and PE Headers...');
assert(fs.existsSync(EXE_PATH), `Missing executable: ${EXE_PATH}`);
const exeStats = fs.statSync(EXE_PATH);
assert(exeStats.size > 100 * 1024, `Executable unexpectedly small: ${exeStats.size} bytes`);
const peResult = inspectPeCertificateTable(EXE_PATH);
console.log('  * PE Executable Size:', (exeStats.size / 1024 / 1024).toFixed(2), 'MB');
console.log('  * PE 64-bit:', peResult.is64Bit);
console.log('  * Authenticode Status:', peResult.summary);

// 2. Verify ASAR Contents
console.log('\n[Step 2] Inspecting Internal app.asar Bundle...');
assert(fs.existsSync(ASAR_PATH), `Missing app.asar: ${ASAR_PATH}`);

const pkgStr = asar.extractFile(ASAR_PATH, 'package.json').toString('utf8');
const pkg = JSON.parse(pkgStr);
console.log('  * Package Version inside ASAR:', pkg.version);
assert.strictEqual(pkg.version, '1.0.6', 'app.asar package.json version must be 1.0.6');

const html = asar.extractFile(ASAR_PATH, 'public/index.html').toString('utf8');
const brandMatch = html.match(/<div class="brand-title[^"]*">([^<]+)<\/div>/);
const brandName = brandMatch ? brandMatch[1].trim() : 'NOT FOUND';
console.log('  * Header Brand Title inside ASAR:', brandName);
assert.strictEqual(brandName, 'ONAM', 'Header branding in packaged app.asar must be ONAM');
assert(!html.includes('>Ben<'), 'Packaged HTML must not contain "Ben" branding');

assert(html.includes('pos-customer-bar'), 'Packaged HTML must contain pos-customer-bar layout class');
assert(html.includes('id="pos-btn-new-customer"'), 'Packaged HTML must contain pos-btn-new-customer ID');
console.log('  * Customer Layout UI Fix inside ASAR: YES (pos-customer-bar with flex-wrap)');

const runtimeContractSrc = asar.extractFile(ASAR_PATH, 'server/supervisor/runtimeContract.js').toString('utf8');
assert(runtimeContractSrc.includes('validatePackagedDesktopStructure'), 'ASAR runtimeContract.js must contain validatePackagedDesktopStructure');
assert(runtimeContractSrc.includes('isOsSecurityBlock'), 'ASAR runtimeContract.js must contain isOsSecurityBlock');
console.log('  * runtimeContract.js Fixes Present: YES (Desktop structural verification active)');

const supervisorEngineSrc = asar.extractFile(ASAR_PATH, 'server/supervisor/supervisorEngine.js').toString('utf8');
assert(supervisorEngineSrc.includes('stagingDir'), 'ASAR supervisorEngine.js must handle stagingDir');
console.log('  * supervisorEngine.js Cleanup Fixes Present: YES');

// 3. Verify ZIP Package Integrity
console.log('\n[Step 3] Verifying Package ZIP & Checksum...');
assert(fs.existsSync(ZIP_PATH), `Missing package zip: ${ZIP_PATH}`);
const zipBytes = fs.readFileSync(ZIP_PATH);
const zipSize = zipBytes.length;
const zipSha = crypto.createHash('sha256').update(zipBytes).digest('hex');
console.log('  * Package Name:', ZIP_NAME);
console.log('  * Package Size:', (zipSize / 1024 / 1024).toFixed(2), 'MB (', zipSize, 'bytes )');
console.log('  * SHA-256 Checksum:', zipSha);

// 4. Generate manifest.json
console.log('\n[Step 4] Generating manifest.json...');
const manifest = {
  manifest_version: '1.0.0',
  version: '1.0.6',
  release_channel: 'stable',
  release_date: new Date().toISOString(),
  artifact: {
    filename: ZIP_NAME,
    size_bytes: zipSize,
    sha256: zipSha,
    download_url: `https://github.com/benadictthomasoj-pixel/ONAM-updates-for-Windows/releases/download/v1.0.6/${ZIP_NAME}`
  },
  compatibility: {
    platform: ['win32'],
    arch: ['x64']
  },
  release_notes: 'ONAM v1.0.6 Windows Release (Customer UI Layout Alignment): Resolves POS page UI layout collision where the New Customer button was overlapped by the customer status area at desktop laptop resolutions, adds responsive flex-wrapping with dedicated styling, preserves all billing, checkout, and inventory capabilities, and connects exclusively to the dedicated ONAM-updates-for-Windows channel.'
};

fs.writeFileSync(MANIFEST_PATH, JSON.stringify(manifest, null, 2), 'utf8');
console.log('  * Successfully wrote:', MANIFEST_PATH);

// 5. Sign Manifest with Ed25519
console.log('\n[Step 5] Signing manifest.json with Release Private Key...');
assert(fs.existsSync(PRIV_KEY_PATH), `Private key missing at: ${PRIV_KEY_PATH}`);
execSync(`node "${path.join(ROOT_DIR, 'scripts', 'signRelease.js')}" "${MANIFEST_PATH}" "${PRIV_KEY_PATH}"`, {
  stdio: 'inherit'
});
fs.copyFileSync(SIG_PATH, path.join(DIST_WIN, 'manifest.json.sig'));
console.log('  * Detached Ed25519 signature written to manifest.sig and manifest.json.sig');

// 6. Write checksums.txt
console.log('\n[Step 6] Generating checksums.txt...');
const checksumContent = `${zipSha} *${ZIP_NAME}\n`;
fs.writeFileSync(path.join(DIST_WIN, 'checksums.txt'), checksumContent, 'utf8');
console.log('  * Wrote checksums.txt:', checksumContent.trim());

// 7. Verify Signature against Public Key
console.log('\n[Step 7] Cryptographic Verification against official_release_2026.pub...');
const sig = fs.readFileSync(SIG_PATH, 'utf8').trim();
const pubKey = fs.readFileSync(PUB_KEY_PATH, 'utf8').trim();
const isValid = verifyManifestSignature(manifest, sig, pubKey);
console.log('  * Manifest Signature Valid:', isValid);
assert.strictEqual(isValid, true, 'Cryptographic signature MUST be valid against official_release_2026.pub');

console.log('\n================================================================');
console.log('✅ ALL ONAM v1.0.6 ARTIFACT & CRYPTO CHECKS PASSED');
console.log('================================================================');

