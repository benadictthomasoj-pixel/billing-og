#!/usr/bin/env node
/**
 * Script: scripts/prepareWin1014Release.js
 * Verifies the built Windows v1.0.14 package, checks internal ASAR contents,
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
const VERSION = '1.0.14';
const TAG = `v${VERSION}`;

let EXE_INSTALLER_NAME = `ONAM-Setup-${VERSION}.exe`;
let EXE_INSTALLER_PATH = path.join(DIST_WIN, EXE_INSTALLER_NAME);
if (!fs.existsSync(EXE_INSTALLER_PATH)) {
  const altName = `ONAM Setup ${VERSION}.exe`;
  const altPath = path.join(DIST_WIN, altName);
  if (fs.existsSync(altPath)) {
    EXE_INSTALLER_NAME = altName;
    EXE_INSTALLER_PATH = altPath;
  }
}

const ZIP_NAME = `ONAM-${VERSION}-win.zip`;
const ZIP_PATH = path.join(DIST_WIN, ZIP_NAME);
const ASAR_PATH = path.join(DIST_WIN, 'win-unpacked', 'resources', 'app.asar');
const EXE_PATH = path.join(DIST_WIN, 'win-unpacked', 'ONAM.exe');
const MANIFEST_PATH = path.join(DIST_WIN, 'manifest.json');
const SIG_PATH = path.join(DIST_WIN, 'manifest.sig');
const PUB_KEY_PATH = path.join(ROOT_DIR, 'trusted_keys', 'official_release_2026.pub');
const PRIV_KEY_PATH = path.join(process.env.HOME, '.onam_release_keys', 'ed25519_release.key');

console.log('================================================================');
console.log(` ONAM ${TAG} Windows Artifact Verification & Manifest Generator`);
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
assert.strictEqual(pkg.version, VERSION, `app.asar package.json version must be ${VERSION}`);

const html = asar.extractFile(ASAR_PATH, 'public/index.html').toString('utf8');
const brandMatch = html.match(/<div class="brand-title[^"]*">([^<]+)<\/div>/);
const brandName = brandMatch ? brandMatch[1].trim() : 'NOT FOUND';
console.log('  * Header Brand Title inside ASAR:', brandName);
assert.strictEqual(brandName, 'ONAM', 'Header branding in packaged app.asar must be ONAM');
assert(!html.includes('>Ben<'), 'Packaged HTML must not contain "Ben" branding');

const mainJsSrc = asar.extractFile(ASAR_PATH, 'electron/main.js').toString('utf8');
assert(mainJsSrc.includes("ELECTRON_RUN_AS_NODE: '1'"), "app.asar electron/main.js must set ELECTRON_RUN_AS_NODE: '1'");
console.log('  * ELECTRON_RUN_AS_NODE Configuration in ASAR: VERIFIED');

// 3. Verify Artifacts
console.log('\n[Step 3] Verifying Release Artifacts & Checksums...');
const checksumLines = [];

if (fs.existsSync(EXE_INSTALLER_PATH)) {
  const exeBytes = fs.readFileSync(EXE_INSTALLER_PATH);
  const exeSha = crypto.createHash('sha256').update(exeBytes).digest('hex');
  console.log(`  * Windows Installer: ${EXE_INSTALLER_NAME} (${(exeBytes.length / 1024 / 1024).toFixed(2)} MB)`);
  console.log(`  * Installer SHA-256: ${exeSha}`);
  checksumLines.push(`${exeSha} *${EXE_INSTALLER_NAME}`);
} else {
  console.warn(`  * Notice: Windows installer executable not found at ${EXE_INSTALLER_PATH}`);
}

let primaryArtifact = null;
if (fs.existsSync(ZIP_PATH)) {
  const zipBytes = fs.readFileSync(ZIP_PATH);
  const zipSha = crypto.createHash('sha256').update(zipBytes).digest('hex');
  console.log(`  * Portable ZIP:      ${ZIP_NAME} (${(zipBytes.length / 1024 / 1024).toFixed(2)} MB)`);
  console.log(`  * ZIP SHA-256:       ${zipSha}`);
  checksumLines.push(`${zipSha} *${ZIP_NAME}`);

  primaryArtifact = {
    filename: ZIP_NAME,
    size_bytes: zipBytes.length,
    sha256: zipSha,
    download_url: `https://github.com/benadictthomasoj-pixel/ONAM-updates-for-Windows/releases/download/${TAG}/${ZIP_NAME}`
  };
} else if (fs.existsSync(EXE_INSTALLER_PATH)) {
  const exeBytes = fs.readFileSync(EXE_INSTALLER_PATH);
  const exeSha = crypto.createHash('sha256').update(exeBytes).digest('hex');
  primaryArtifact = {
    filename: EXE_INSTALLER_NAME,
    size_bytes: exeBytes.length,
    sha256: exeSha,
    download_url: `https://github.com/benadictthomasoj-pixel/ONAM-updates-for-Windows/releases/download/${TAG}/${EXE_INSTALLER_NAME}`
  };
}

assert(primaryArtifact, 'At least one distribution artifact (.exe or .zip) must exist in dist/windows');

// 4. Generate manifest.json
console.log('\n[Step 4] Generating manifest.json...');
const manifest = {
  manifest_version: '1.0.0',
  version: VERSION,
  release_channel: 'stable',
  release_date: new Date().toISOString(),
  artifact: primaryArtifact,
  compatibility: {
    platform: ['win32'],
    arch: ['x64']
  },
  release_notes: `ONAM ${TAG} Official Stable V1 Windows Desktop Release: Fixes Windows local database startup and schema auto-provisioning. Upon connecting to local PostgreSQL (onam_pos), ONAM automatically verifies and provisions all 12 core tables (users, products, invoices, invoice_items, invoice_payments, commissions, payouts, staff_users, expenses, cash_closings, stock_movements, accounting_adjustments) and schema migration tracker (_schema_migrations) with on-demand self-healing table recovery. Resolves 'Failed to load inventory' and product creation errors permanently. Preserves complete financial POS features: Admin & Common Staff Portals, digital 18-column cash-book accounting ledger, GST-compliant billing, customer khata credit management, expense tracking, daily cash drawer closing with overnight take-out and next-day opening float, and encrypted full-data backup/restore system.`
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
const checksumContent = checksumLines.join('\n') + '\n';
fs.writeFileSync(path.join(DIST_WIN, 'checksums.txt'), checksumContent, 'utf8');
console.log('  * Wrote checksums.txt:\n' + checksumContent.trim());

// 7. Verify Signature against Public Key
console.log('\n[Step 7] Cryptographic Verification against official_release_2026.pub...');
const sig = fs.readFileSync(SIG_PATH, 'utf8').trim();
const pubKey = fs.readFileSync(PUB_KEY_PATH, 'utf8').trim();
const isValid = verifyManifestSignature(manifest, sig, pubKey);
console.log('  * Manifest Signature Valid:', isValid);
assert.strictEqual(isValid, true, 'Cryptographic signature MUST be valid against official_release_2026.pub');

console.log('\n================================================================');
console.log(`✅ ALL ONAM ${TAG} ARTIFACT & CRYPTO CHECKS PASSED`);
console.log('================================================================');

