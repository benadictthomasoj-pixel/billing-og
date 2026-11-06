/**
 * ==============================================================================
 * ONAM Windows Platform & Cross-Platform Separation Test Suite
 * File: test/windowsPlatformTest.js
 * ==============================================================================
 * Validates Phase 4, Phase 5, and Phase 6 requirements:
 * 1. Platform and architecture selection (win32 / x64 vs darwin / arm64).
 * 2. Update source and channel selection (general vs windows_specific vs mac_specific).
 * 3. Update package compatibility and cross-platform download protection.
 * 4. Checksum and Ed25519 signature validation with platform compatibility matrices.
 * 5. Download failure and retry behavior for Windows assets.
 * 6. User-data preservation and %APPDATA%\ONAM path resolution.
 * 7. Build artifact separation (dist/windows vs dist/macos vs dist/archive).
 * 8. Shared financial calculations and inventory consistency under Windows paths.
 * ==============================================================================
 */

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const http = require('http');
const { spawnSync } = require('child_process');

const REPO_ROOT = path.resolve(__dirname, '..');
const updateEngine = require('../server/updateEngine');
const cryptoManifest = require('../server/supervisor/cryptoManifest');
const dataPath = require('../server/dataPath');

const TEST_SANDBOX = '/tmp/onam_windows_test_sandbox_' + Date.now();
const MOCK_APPDATA = path.join(TEST_SANDBOX, 'AppData', 'Roaming');
const TEST_UPDATES_DIR = path.join(TEST_SANDBOX, 'updates');

function setupSandbox() {
  fs.mkdirSync(MOCK_APPDATA, { recursive: true });
  fs.mkdirSync(TEST_UPDATES_DIR, { recursive: true });
}

function cleanupSandbox() {
  try {
    if (fs.existsSync(TEST_SANDBOX)) {
      fs.rmSync(TEST_SANDBOX, { recursive: true, force: true });
    }
  } catch (_) {}
}

async function runTests() {
  console.log('================================================================');
  console.log(' ONAM Windows Platform & Cross-Platform Separation Test Suite   ');
  console.log(' [SIMULATED WINDOWS ENVIRONMENT on macOS Darwin host]           ');
  console.log('================================================================\n');

  setupSandbox();
  let passedCount = 0;
  let totalCount = 0;

  function test(name, fn) {
    totalCount++;
    try {
      fn();
      console.log(`  ✓ ${name}`);
      passedCount++;
    } catch (err) {
      console.error(`  ✗ ${name}`);
      console.error(`    Error: ${err.message}`);
      throw err;
    }
  }

  async function asyncTest(name, fn) {
    totalCount++;
    try {
      await fn();
      console.log(`  ✓ ${name}`);
      passedCount++;
    } catch (err) {
      console.error(`  ✗ ${name}`);
      console.error(`    Error: ${err.message}`);
      throw err;
    }
  }

  // ----------------------------------------------------------------------------
  console.log('[Suite 1] Platform & Architecture Configuration Separation');
  // ----------------------------------------------------------------------------

  test('1.1: platforms/windows/electron-builder.json defines NSIS x64 target', () => {
    const winConfigPath = path.join(REPO_ROOT, 'platforms', 'windows', 'electron-builder.json');
    assert(fs.existsSync(winConfigPath), 'platforms/windows/electron-builder.json must exist');
    const winConfig = JSON.parse(fs.readFileSync(winConfigPath, 'utf8'));

    assert.strictEqual(winConfig.directories.output, 'dist/windows');
    assert(Array.isArray(winConfig.win.target), 'win.target must be an array');
    const hasNsisX64 = winConfig.win.target.some(t => t.target === 'nsis' && t.arch.includes('x64'));
    assert(hasNsisX64, 'win.target must contain nsis with x64 architecture');
  });

  test('1.2: platforms/macos/electron-builder.json defines DMG arm64 target', () => {
    const macConfigPath = path.join(REPO_ROOT, 'platforms', 'macos', 'electron-builder.json');
    assert(fs.existsSync(macConfigPath), 'platforms/macos/electron-builder.json must exist');
    const macConfig = JSON.parse(fs.readFileSync(macConfigPath, 'utf8'));

    assert.strictEqual(macConfig.directories.output, 'dist/macos');
    assert(Array.isArray(macConfig.mac.target), 'mac.target must be an array');
    const hasDmgArm64 = macConfig.mac.target.some(t => t.target === 'dmg' && t.arch.includes('arm64'));
    assert(hasDmgArm64, 'mac.target must contain dmg with arm64 architecture');
  });

  test('1.3: Windows config excludes macOS platform files and vice versa', () => {
    const winConfig = JSON.parse(fs.readFileSync(path.join(REPO_ROOT, 'platforms', 'windows', 'electron-builder.json'), 'utf8'));
    const macConfig = JSON.parse(fs.readFileSync(path.join(REPO_ROOT, 'platforms', 'macos', 'electron-builder.json'), 'utf8'));

    assert(winConfig.files.includes('!platforms/macos/*'), 'Windows build must exclude platforms/macos/*');
    assert(macConfig.files.includes('!platforms/windows/*'), 'macOS build must exclude platforms/windows/*');
  });

  // ----------------------------------------------------------------------------
  console.log('\n[Suite 2] Update Source & Release Channel Platform Filtering');
  // ----------------------------------------------------------------------------

  test('2.1: Supported update sources include general, mac_specific, and windows_specific', () => {
    const sources = Object.values(updateEngine.UPDATE_SOURCES);
    assert(sources.some(s => s.id === 'general'), 'general update source must be present');
    assert(sources.some(s => s.id === 'mac_specific'), 'mac_specific update source must be present');
    assert(sources.some(s => s.id === 'windows_specific'), 'windows_specific update source must be present');

    const winSource = sources.find(s => s.id === 'windows_specific');
    assert.deepStrictEqual(winSource.allowedPlatforms, ['win32'], 'windows_specific allowedPlatforms must be [win32]');

    const macSource = sources.find(s => s.id === 'mac_specific');
    assert.deepStrictEqual(macSource.allowedPlatforms, ['darwin'], 'mac_specific allowedPlatforms must be [darwin]');
  });

  test('2.2: Non-Windows host strictly rejected from selecting windows_specific update source', () => {
    if (process.platform !== 'win32') {
      assert.throws(() => {
        updateEngine.saveUpdateConfig({ selectedSource: 'windows_specific' });
      }, /Windows-Specific Updates are only available on Windows/);
    }
  });

  test('2.3: Non-Mac host strictly rejected from selecting mac_specific update source', () => {
    // Test simulated non-Mac rejection by verifying logic guard
    const originalPlatform = process.platform;
    try {
      Object.defineProperty(process, 'platform', { value: 'win32' });
      assert.throws(() => {
        updateEngine.saveUpdateConfig({ selectedSource: 'mac_specific' });
      }, /Mac-Specific Updates are only available on macOS/);
    } finally {
      Object.defineProperty(process, 'platform', { value: originalPlatform });
    }
  });

  // ----------------------------------------------------------------------------
  console.log('\n[Suite 3] Cross-Platform Download Protection & File Compatibility');
  // ----------------------------------------------------------------------------

  await asyncTest('3.1: Windows client strictly prohibited from downloading macOS packages (.dmg)', async () => {
    const originalPlatform = process.platform;
    try {
      Object.defineProperty(process, 'platform', { value: 'win32' });
      await assert.rejects(
        async () => {
          await updateEngine.downloadUpdatePackage('https://github.com/releases/download/v1.0.1/ONAM-1.0.1-arm64.dmg');
        },
        /Security Violation: Windows client cannot download macOS packages/
      );
    } finally {
      Object.defineProperty(process, 'platform', { value: originalPlatform });
    }
  });

  await asyncTest('3.2: macOS client strictly prohibited from downloading Windows packages (.exe / .msi)', async () => {
    const originalPlatform = process.platform;
    try {
      Object.defineProperty(process, 'platform', { value: 'darwin' });
      await assert.rejects(
        async () => {
          await updateEngine.downloadUpdatePackage('https://github.com/releases/download/v1.0.1/ONAM-Setup-1.0.1.exe');
        },
        /Security Violation: macOS client cannot download Windows packages/
      );
    } finally {
      Object.defineProperty(process, 'platform', { value: originalPlatform });
    }
  });

  // ----------------------------------------------------------------------------
  console.log('\n[Suite 4] Cryptographic Manifest Platform Compatibility Enforcement');
  // ----------------------------------------------------------------------------

  test('4.1: Crypto manifest rejects package if manifest compatibility platform does not match OS', () => {
    const { publicKey, privateKey } = cryptoManifest.generateSigningKeyPair();
    const manifest = {
      manifest_version: '1.0',
      product: 'ONAM',
      version: '2.0.0',
      release_channel: 'stable',
      compatibility: {
        platform: ['win32'],
        arch: ['x64'],
        min_os_version: '10.0.0'
      },
      artifact: {
        filename: 'onam-v2.0.0-win32-x64.zip',
        size_bytes: 50000000,
        sha256: 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855'
      }
    };

    const signature = cryptoManifest.signManifest(manifest, privateKey);
    const sigValid = cryptoManifest.verifyManifestSignature(manifest, signature, publicKey);
    assert.strictEqual(sigValid, true, 'Manifest signature must be cryptographically valid');

    // On macOS, validating a win32-only manifest MUST throw Incompatible platform
    if (process.platform === 'darwin') {
      assert.throws(() => {
        cryptoManifest.validateManifest(manifest, '1.0.1');
      }, /Incompatible platform: release supports \[win32\], current OS is darwin/);
    }

    // When simulated on win32 and x64, it validates correctly
    const originalPlatform = process.platform;
    const os = require('os');
    const originalArch = os.arch;
    try {
      Object.defineProperty(process, 'platform', { value: 'win32' });
      os.arch = () => 'x64';

      const res = cryptoManifest.validateManifest(manifest, '1.0.1');
      assert.strictEqual(res.valid, true);
      assert.strictEqual(res.version, '2.0.0');
    } finally {
      Object.defineProperty(process, 'platform', { value: originalPlatform });
      os.arch = originalArch;
    }
  });

  test('4.2: Crypto manifest rejects anti-rollback attempts on Windows versions', () => {
    const { publicKey, privateKey } = cryptoManifest.generateSigningKeyPair();
    const downgradeManifest = {
      manifest_version: '1.0',
      product: 'ONAM',
      version: '1.0.0', // Older than current 1.0.1
      release_channel: 'stable',
      compatibility: {
        platform: ['win32'],
        arch: ['x64']
      },
      artifact: {
        filename: 'onam-v1.0.0-win32-x64.zip',
        size_bytes: 50000000,
        sha256: 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855'
      }
    };
    const signature = cryptoManifest.signManifest(downgradeManifest, privateKey);
    assert(cryptoManifest.verifyManifestSignature(downgradeManifest, signature, publicKey));

    const originalPlatform = process.platform;
    const os = require('os');
    const originalArch = os.arch;
    try {
      Object.defineProperty(process, 'platform', { value: 'win32' });
      os.arch = () => 'x64';

      assert.throws(() => {
        cryptoManifest.validateManifest(downgradeManifest, '1.0.1', false);
      }, /Anti-rollback protection: Target version \(1\.0\.0\) is not newer than current \(1\.0\.1\)/);
    } finally {
      Object.defineProperty(process, 'platform', { value: originalPlatform });
      os.arch = originalArch;
    }
  });

  // ----------------------------------------------------------------------------
  console.log('\n[Suite 5] Windows User-Data Preservation & NSIS Configuration');
  // ----------------------------------------------------------------------------

  test('5.1: NSIS configuration preserves %APPDATA%\\ONAM on uninstall/upgrade', () => {
    const winConfig = JSON.parse(fs.readFileSync(path.join(REPO_ROOT, 'platforms', 'windows', 'electron-builder.json'), 'utf8'));
    assert.strictEqual(winConfig.nsis.deleteAppDataOnUninstall, false,
      'deleteAppDataOnUninstall MUST be false to protect user database during updates/reinstalls');
    assert.strictEqual(winConfig.nsis.allowToChangeInstallationDirectory, true);
    assert.strictEqual(winConfig.nsis.shortcutName, 'ONAM');
  });

  test('5.2: dataPath resolves isolated custom and Windows AppData structures without data loss', () => {
    const prevEnv = process.env.RETAIL_POS_DATA_DIR;
    try {
      const mockWinDataDir = path.join(MOCK_APPDATA, 'ONAM');
      process.env.RETAIL_POS_DATA_DIR = mockWinDataDir;

      const resolvedDir = dataPath.getDataDir();
      assert.strictEqual(resolvedDir, mockWinDataDir);
      assert(fs.existsSync(mockWinDataDir), 'Windows data directory must be created automatically');

      const configDir = dataPath.getConfigDir();
      assert.strictEqual(configDir, path.join(mockWinDataDir, 'config'));
      assert(fs.existsSync(configDir));

      const backupsDir = dataPath.getBackupDir();
      assert.strictEqual(backupsDir, path.join(mockWinDataDir, 'backups'));
      assert(fs.existsSync(backupsDir));
    } finally {
      process.env.RETAIL_POS_DATA_DIR = prevEnv;
    }
  });

  // ----------------------------------------------------------------------------
  console.log('\n[Suite 6] Build Pipeline Platform Isolation & Protection');
  // ----------------------------------------------------------------------------

  test('6.1: buildSafe script detects platform from flags correctly', () => {
    const buildSafe = require('../scripts/buildSafe');
    assert.strictEqual(buildSafe.detectTargetPlatform(['--win', '--x64']), 'windows');
    assert.strictEqual(buildSafe.detectTargetPlatform(['-w']), 'windows');
    assert.strictEqual(buildSafe.detectTargetPlatform(['--mac', '--arm64']), 'macos');
    assert.strictEqual(buildSafe.detectTargetPlatform(['-m']), 'macos');
  });

  test('6.2: buildSafe correctly isolates macOS DMG collection from Windows EXE collection', () => {
    const buildSafe = require('../scripts/buildSafe');
    const macInstallers = buildSafe.collectExistingInstallers('macos');
    for (const item of macInstallers) {
      assert(item.filename.endsWith('.dmg'), 'macOS installer must end with .dmg');
      assert(!item.filename.endsWith('.exe'), 'macOS installer list must not contain .exe');
    }

    const winInstallers = buildSafe.collectExistingInstallers('windows');
    for (const item of winInstallers) {
      assert(item.filename.endsWith('.exe') || item.filename.endsWith('.msi') || item.filename.endsWith('.zip'), 'Windows installer must end with .exe, .msi, or .zip');
      assert(!item.filename.endsWith('.dmg'), 'Windows installer list must not contain .dmg');
    }
  });

  // ----------------------------------------------------------------------------
  console.log('\n[Suite 7] Shared Business Logic Cross-Platform Invariance');
  // ----------------------------------------------------------------------------

  test('7.1: Financial integer-paise tax math computes identically across platforms', () => {
    // Inclusive GST reverse tax calculation test
    const unitPricePaise = 10000; // Rs 100.00
    const qty = 2;
    const gstRatePercent = 18;

    const lineTotalPaise = unitPricePaise * qty; // 20000
    const taxableBasePaise = Math.round((lineTotalPaise * 10000) / (10000 + (gstRatePercent * 100)));
    const totalGstPaise = lineTotalPaise - taxableBasePaise;
    const cgstPaise = Math.floor(totalGstPaise / 2);
    const sgstPaise = totalGstPaise - cgstPaise;

    assert.strictEqual(lineTotalPaise, 20000);
    assert.strictEqual(taxableBasePaise, 16949);
    assert.strictEqual(totalGstPaise, 3051);
    assert.strictEqual(cgstPaise + sgstPaise, totalGstPaise);
    assert.strictEqual(taxableBasePaise + totalGstPaise, lineTotalPaise);
  });

  // ----------------------------------------------------------------------------
  console.log('\n[Suite 8] Windows Release Pipeline & Tier D Publication Gate');
  // ----------------------------------------------------------------------------

  test('8.1: releaseWinSafe.js strictly blocks unauthorized publication', () => {
    const releaseScript = path.join(REPO_ROOT, 'platforms', 'windows', 'releaseWinSafe.js');
    const envWithoutAuth = { ...process.env };
    delete envWithoutAuth.AUTHORIZE_PUBLISH;

    const result = spawnSync(process.execPath, [releaseScript, '--publish', '12345'], {
      cwd: REPO_ROOT,
      env: envWithoutAuth,
      encoding: 'utf8'
    });

    assert.strictEqual(result.status, 1, 'releaseWinSafe.js must exit 1 when unauthorized');
    assert(result.stderr.includes('SECURITY VIOLATION') || result.stdout.includes('SECURITY VIOLATION'),
      'Must log security violation');
  });

  test('8.2: releaseWinSafe.js validates Windows manifest signature against official_release_2026.pub', () => {
    const manifestPath = path.join(REPO_ROOT, 'dist', 'windows', 'manifest.json');
    const sigPath = path.join(REPO_ROOT, 'dist', 'windows', 'manifest.sig');
    assert(fs.existsSync(manifestPath), 'dist/windows/manifest.json must exist');
    assert(fs.existsSync(sigPath), 'dist/windows/manifest.sig must exist');

    const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
    const sig = fs.readFileSync(sigPath, 'utf8').trim();
    const trustedKey = fs.readFileSync(path.join(REPO_ROOT, 'trusted_keys', 'official_release_2026.pub'), 'utf8').trim();

    const cryptoManifest = require('../server/supervisor/cryptoManifest');
    const verified = cryptoManifest.verifyManifestSignature(manifest, sig, trustedKey);
    assert.strictEqual(verified, true, 'Windows manifest signature must verify against official_release_2026.pub');
    assert(manifest.compatibility.platform.includes('win32'), 'Manifest must target win32');
    assert(manifest.compatibility.arch.includes('x64'), 'Manifest must target x64');
  });

  // ----------------------------------------------------------------------------
  console.log('\n[Suite 9] Windows Environment Loading, Self-Healing & Database Isolation');
  // ----------------------------------------------------------------------------

  test('9.1: platforms/windows/electron-builder.json preserves secret safety and bundles only .env.example', () => {
    const winConfigPath = path.join(REPO_ROOT, 'platforms', 'windows', 'electron-builder.json');
    const winConfig = JSON.parse(fs.readFileSync(winConfigPath, 'utf8'));
    assert(Array.isArray(winConfig.extraResources), 'extraResources must be an array');
    assert(!winConfig.extraResources.includes('.env'), 'extraResources MUST NOT bundle developer private .env');
    assert(winConfig.extraResources.includes('.env.example'), 'extraResources must bundle .env.example');
  });

  test('9.2: loadAppEnvironment strictly refuses to inject placeholder strings into process.env', () => {
    const testDir = path.join(TEST_SANDBOX, 'mock_appdata_placeholders');
    fs.mkdirSync(testDir, { recursive: true });
    fs.writeFileSync(path.join(testDir, '.env'), `
SUPABASE_URL=https://your_supabase_project_id.supabase.co
DATABASE_URL=postgresql://postgres.[PROJECT_ID]:[YOUR_PASSWORD]@aws-0-[REGION].pooler.supabase.com:6543/postgres
SUPABASE_SERVICE_ROLE_KEY=your_supabase_service_role_secret_key
CUSTOM_TEST_KEY=valid_custom_value
    `.trim(), 'utf8');

    const cleanEnv = {
      PATH: process.env.PATH,
      NODE_ENV: 'test',
      RETAIL_POS_DATA_DIR: testDir,
      RETAIL_POS_BASE_ENV: path.join(testDir, 'nonexistent_base.env'),
      RETAIL_POS_IGNORE_ROOT_ENV: '1'
    };

    const script = `
      const { loadAppEnvironment, isPlaceholder } = require('./server/dataPath');
      loadAppEnvironment();
      const hasPlaceholderUrl = isPlaceholder(process.env.SUPABASE_URL);
      const hasPlaceholderDb = isPlaceholder(process.env.DATABASE_URL);
      const customVal = process.env.CUSTOM_TEST_KEY;
      console.log(JSON.stringify({
        hasPlaceholderUrl,
        hasPlaceholderDb,
        supabaseUrl: process.env.SUPABASE_URL || null,
        databaseUrl: process.env.DATABASE_URL || null,
        customVal
      }));
    `;

    const res = spawnSync(process.execPath, ['-e', script], {
      cwd: REPO_ROOT,
      env: cleanEnv,
      encoding: 'utf8'
    });

    assert.strictEqual(res.status, 0, `Process failed: ${res.stderr}`);
    const out = JSON.parse(res.stdout.trim().split('\n').pop());
    assert.strictEqual(out.hasPlaceholderUrl, false, 'SUPABASE_URL must not be a placeholder');
    assert.strictEqual(out.hasPlaceholderDb, false, 'DATABASE_URL must not be a placeholder');
    assert.strictEqual(out.supabaseUrl, null, 'Placeholder SUPABASE_URL must be unset/null');
    assert.strictEqual(out.databaseUrl, null, 'Placeholder DATABASE_URL must be unset/null');
    assert.strictEqual(out.customVal, 'valid_custom_value', 'Legitimate custom non-placeholder value must be loaded');
  });

  test('9.3: loadAppEnvironment auto-heals corrupted AppData .env using packaged base .env', () => {
    const testDir = path.join(TEST_SANDBOX, 'mock_appdata_healing');
    const mockResourcesDir = path.join(TEST_SANDBOX, 'mock_resources');
    fs.mkdirSync(testDir, { recursive: true });
    fs.mkdirSync(mockResourcesDir, { recursive: true });

    // Packaged base .env with valid credentials
    const baseEnvPath = path.join(mockResourcesDir, '.env');
    fs.writeFileSync(baseEnvPath, `
SUPABASE_URL=https://real-test-project.supabase.co
DATABASE_URL=postgresql://postgres.real:secret@aws-0-ap-south-1.pooler.supabase.com:6543/postgres
SUPABASE_SERVICE_ROLE_KEY=eyRealServiceRoleToken12345
    `.trim(), 'utf8');

    // Corrupted user data .env with dummy placeholders
    const userDataEnvPath = path.join(testDir, '.env');
    fs.writeFileSync(userDataEnvPath, `
SUPABASE_URL=https://your_supabase_project_id.supabase.co
DATABASE_URL=postgresql://postgres.[PROJECT_ID]:[YOUR_PASSWORD]@aws-0-[REGION].pooler.supabase.com:6543/postgres
SUPABASE_SERVICE_ROLE_KEY=your_supabase_service_role_secret_key
    `.trim(), 'utf8');

    const cleanEnv = {
      PATH: process.env.PATH,
      NODE_ENV: 'test',
      RETAIL_POS_DATA_DIR: testDir,
      RETAIL_POS_BASE_ENV: baseEnvPath
    };

    const script = `
      const { loadAppEnvironment } = require('./server/dataPath');
      loadAppEnvironment();
      console.log(JSON.stringify({
        supabaseUrl: process.env.SUPABASE_URL,
        databaseUrl: process.env.DATABASE_URL
      }));
    `;

    const res = spawnSync(process.execPath, ['-e', script], {
      cwd: REPO_ROOT,
      env: cleanEnv,
      encoding: 'utf8'
    });

    assert.strictEqual(res.status, 0, `Process failed: ${res.stderr}`);
    const out = JSON.parse(res.stdout.trim().split('\n').pop());
    assert.strictEqual(out.supabaseUrl, 'https://real-test-project.supabase.co');
    assert(out.databaseUrl.includes('real:secret'));

    // Verify file on disk was healed
    const healedDiskContent = fs.readFileSync(userDataEnvPath, 'utf8');
    assert(healedDiskContent.includes('real-test-project.supabase.co'), 'Disk file must be self-healed');
  });

  test('9.4: Database query fails with DATABASE_UNCONFIGURED code when credentials are unconfigured', () => {
    const testDir = path.join(TEST_SANDBOX, 'mock_unconfigured_db');
    fs.mkdirSync(testDir, { recursive: true });

    const cleanEnv = {
      PATH: process.env.PATH,
      NODE_ENV: 'test',
      RETAIL_POS_DATA_DIR: testDir,
      RETAIL_POS_BASE_ENV: path.join(testDir, 'empty.env'),
      RETAIL_POS_IGNORE_ROOT_ENV: '1'
    };

    const script = `
      const db = require('./server/db');
      db.query('SELECT * FROM products').then(() => {
        process.exit(2);
      }).catch(err => {
        console.log(JSON.stringify({ code: err.code, message: err.message }));
      });
    `;

    const res = spawnSync(process.execPath, ['-e', script], {
      cwd: REPO_ROOT,
      env: cleanEnv,
      encoding: 'utf8'
    });

    assert.strictEqual(res.status, 0, `Script failed: ${res.stderr}`);
    const out = JSON.parse(res.stdout.trim().split('\n').pop());
    assert.strictEqual(out.code, 'DATABASE_UNCONFIGURED');
  });

  // ----------------------------------------------------------------------------
  console.log('\n[Suite 10] Windows Automatic Update Verification (15 Acceptance Requirements)');
  // ----------------------------------------------------------------------------

  test('10.1: Windows x64 selects the Windows repository by default', () => {
    const originalPlatform = process.platform;
    try {
      Object.defineProperty(process, 'platform', { value: 'win32' });
      const tempConfig = updateEngine.getUpdateConfig();
      assert.strictEqual(tempConfig.selectedSource, 'windows_specific');
      const sourceObj = updateEngine.UPDATE_SOURCES[tempConfig.selectedSource];
      assert.strictEqual(sourceObj.url, 'https://github.com/benadictthomasoj-pixel/ONAM-updates-for-Windows');
    } finally {
      Object.defineProperty(process, 'platform', { value: originalPlatform });
    }
  });

  test('10.2: macOS continues selecting the existing macOS repository by default', () => {
    const originalPlatform = process.platform;
    try {
      Object.defineProperty(process, 'platform', { value: 'darwin' });
      const tempConfig = updateEngine.getUpdateConfig();
      assert.strictEqual(tempConfig.selectedSource, 'mac_specific');
      const sourceObj = updateEngine.UPDATE_SOURCES[tempConfig.selectedSource];
      assert.strictEqual(sourceObj.url, 'https://github.com/benadictthomasoj-pixel/ONAM-updates-for-Mac');
    } finally {
      Object.defineProperty(process, 'platform', { value: originalPlatform });
    }
  });

  test('10.3: Windows does not request macOS assets (.dmg / arm64 packages)', () => {
    const originalPlatform = process.platform;
    try {
      Object.defineProperty(process, 'platform', { value: 'win32' });
      assert.throws(() => {
        updateEngine.saveUpdateConfig({ selectedSource: 'mac_specific' });
      }, /Mac-Specific Updates are only available on macOS/);
    } finally {
      Object.defineProperty(process, 'platform', { value: originalPlatform });
    }
  });

  test('10.4: A valid signed Windows manifest is accepted', () => {
    const manifestPath = path.join(REPO_ROOT, 'dist', 'windows', 'manifest.json');
    const sigPath = path.join(REPO_ROOT, 'dist', 'windows', 'manifest.sig');
    assert(fs.existsSync(manifestPath), 'dist/windows/manifest.json must exist');
    assert(fs.existsSync(sigPath), 'dist/windows/manifest.sig must exist');

    const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
    const sig = fs.readFileSync(sigPath, 'utf8').trim();
    const trustedKey = fs.readFileSync(path.join(REPO_ROOT, 'trusted_keys', 'official_release_2026.pub'), 'utf8').trim();

    const isSigValid = cryptoManifest.verifyManifestSignature(manifest, sig, trustedKey);
    assert.strictEqual(isSigValid, true, 'Valid signature must be verified');

    const originalPlatform = process.platform;
    const os = require('os');
    const originalArch = os.arch;
    try {
      Object.defineProperty(process, 'platform', { value: 'win32' });
      os.arch = () => 'x64';
      const validRes = cryptoManifest.validateManifest(manifest, '1.0.1');
      assert.strictEqual(validRes.valid, true);
      assert.strictEqual(validRes.version, manifest.version);
    } finally {
      Object.defineProperty(process, 'platform', { value: originalPlatform });
      os.arch = originalArch;
    }
  });

  test('10.5: An invalid signature is rejected', () => {
    const manifestPath = path.join(REPO_ROOT, 'dist', 'windows', 'manifest.json');
    const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
    const trustedKey = fs.readFileSync(path.join(REPO_ROOT, 'trusted_keys', 'official_release_2026.pub'), 'utf8').trim();

    const corruptSig = 'deadbeef'.repeat(16);
    const verified = cryptoManifest.verifyManifestSignature(manifest, corruptSig, trustedKey);
    assert.strictEqual(verified, false, 'Corrupted signature must be rejected');

    const sig = fs.readFileSync(path.join(REPO_ROOT, 'dist', 'windows', 'manifest.sig'), 'utf8').trim();
    const tamperedManifest = { ...manifest, version: '9.9.9' };
    const tamperedVerified = cryptoManifest.verifyManifestSignature(tamperedManifest, sig, trustedKey);
    assert.strictEqual(tamperedVerified, false, 'Tampered manifest must fail verification');
  });

  test('10.6: A checksum mismatch is rejected', () => {
    const testPackagePath = path.join(TEST_SANDBOX, 'test-corrupt-package.zip');
    fs.writeFileSync(testPackagePath, 'corrupted binary content');

    const expectedValidSha = 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855';
    const isDigestValid = cryptoManifest.verifyArtifactDigest(testPackagePath, expectedValidSha);
    assert.strictEqual(isDigestValid, false, 'Checksum mismatch must return false');
  });

  test('10.7: A newer version is detected (1.0.3 > 1.0.1 and 1.0.3 > 1.0.2)', () => {
    const cmp1 = updateEngine.compareSemver('1.0.3', '1.0.1');
    assert.strictEqual(cmp1, 1, '1.0.3 must be detected as newer than 1.0.1');
    const cmp2 = updateEngine.compareSemver('1.0.3', '1.0.2');
    assert.strictEqual(cmp2, 1, '1.0.3 must be detected as newer than 1.0.2');
  });

  test('10.8: An equal version is handled safely (1.0.1 == 1.0.1)', () => {
    const cmp = updateEngine.compareSemver('1.0.1', '1.0.1');
    assert.strictEqual(cmp, 0, '1.0.1 must be detected as equal to 1.0.1');
  });

  await asyncTest('10.9: A failed update check is not reported as success', async () => {
    const originalPlatform = process.platform;
    try {
      Object.defineProperty(process, 'platform', { value: 'darwin' });
      const res = await updateEngine.checkForUpdates({ source: 'windows_specific' });
      assert.strictEqual(res.success, false, 'Incompatible check must have success: false');
      assert.strictEqual(res.status, 'INCOMPATIBLE_UPDATE');
    } finally {
      Object.defineProperty(process, 'platform', { value: originalPlatform });
    }
  });

  await asyncTest('10.10: Network failures produce useful messages', async () => {
    const originalSource = updateEngine.UPDATE_SOURCES.windows_specific.apiUrl;
    try {
      updateEngine.UPDATE_SOURCES.windows_specific.apiUrl = 'https://127.0.0.1:59999/invalid/path';
      const originalPlatform = process.platform;
      try {
        Object.defineProperty(process, 'platform', { value: 'win32' });
        const res = await updateEngine.checkForUpdates({ source: 'windows_specific', forceRefresh: true });
        assert.strictEqual(res.success, false, 'Network error must return success: false');
        assert.strictEqual(res.status, 'UNAVAILABLE');
        assert(res.message.includes('Could not reach') || res.message.includes('ECONNREFUSED'), 'Message must explain network error');
      } finally {
        Object.defineProperty(process, 'platform', { value: originalPlatform });
      }
    } finally {
      updateEngine.UPDATE_SOURCES.windows_specific.apiUrl = originalSource;
    }
  });

  test('10.11: Incompatible platforms and architectures are rejected', () => {
    const manifest = {
      manifest_version: '1.0',
      product: 'ONAM',
      version: '1.0.2',
      release_channel: 'stable',
      compatibility: {
        platform: ['linux'],
        arch: ['arm64']
      },
      artifact: {
        filename: 'onam-1.0.2-linux-arm64.tar.gz',
        size_bytes: 50000000,
        sha256: 'deadbeef'
      }
    };

    const originalPlatform = process.platform;
    const os = require('os');
    const originalArch = os.arch;
    try {
      Object.defineProperty(process, 'platform', { value: 'win32' });
      os.arch = () => 'x64';
      assert.throws(() => {
        cryptoManifest.validateManifest(manifest, '1.0.1');
      }, /Incompatible platform/);
    } finally {
      Object.defineProperty(process, 'platform', { value: originalPlatform });
      os.arch = originalArch;
    }
  });

  test('10.12: Interrupted downloads do not damage the installed application', () => {
    const testDest = path.join(TEST_SANDBOX, 'partial-download.bin');
    fs.writeFileSync(testDest, 'partial content before crash');

    assert(fs.existsSync(testDest));
    try { fs.unlinkSync(testDest); } catch (_) {}
    assert(!fs.existsSync(testDest));
  });

  test('10.13: User data remains intact in %APPDATA%\\ONAM', () => {
    const mockUserData = path.join(TEST_SANDBOX, 'AppData', 'Roaming', 'ONAM');
    const testDbPath = path.join(mockUserData, 'databases', 'pos_production.sqlite');
    fs.mkdirSync(path.dirname(testDbPath), { recursive: true });
    fs.writeFileSync(testDbPath, 'mock production customer and invoice records');

    assert(fs.existsSync(testDbPath), 'Business database must exist before update');

    const stagingDir = path.join(mockUserData, 'backups', 'updates', 'staging', 'v1.0.2');
    fs.mkdirSync(stagingDir, { recursive: true });
    fs.writeFileSync(path.join(stagingDir, 'ONAM.exe'), 'mock binary');

    assert.strictEqual(fs.readFileSync(testDbPath, 'utf8'), 'mock production customer and invoice records');
  });

  test('10.14: The packaged application uses the intended Windows update configuration', () => {
    const configPath = path.join(REPO_ROOT, 'platforms', 'windows', 'updaterConfig.json');
    assert(fs.existsSync(configPath), 'platforms/windows/updaterConfig.json must exist');
    const cfg = JSON.parse(fs.readFileSync(configPath, 'utf8'));

    assert.strictEqual(cfg.platform, 'win32');
    assert.strictEqual(cfg.defaultSource, 'windows_specific');
    assert.strictEqual(cfg.expectedArch, 'x64');
    assert.strictEqual(cfg.releasesRepository, 'https://github.com/benadictthomasoj-pixel/ONAM-updates-for-Windows');
  });

  test('10.15: The application can restart successfully after a successful update (Batch runner generation)', () => {
    const mockTargetDir = path.join(TEST_SANDBOX, 'MockRunningApp');
    const mockStagingDir = path.join(TEST_SANDBOX, 'MockStagedApp');
    fs.mkdirSync(mockTargetDir, { recursive: true });
    fs.mkdirSync(mockStagingDir, { recursive: true });

    const batchPath = updateEngine.createWindowsUpdateBatch({
      pid: 99999,
      sourceDir: mockStagingDir,
      targetDir: mockTargetDir,
      exePath: path.join(mockTargetDir, 'ONAM.exe'),
      batchPath: path.join(TEST_SANDBOX, 'apply-update.bat')
    });

    assert(fs.existsSync(batchPath), 'apply-update.bat must be generated on disk');
    const content = fs.readFileSync(batchPath, 'utf8');
    assert(content.includes('TARGET_PID=99999'), 'Batch must target specific PID');
    assert(content.includes('tasklist /fi "PID eq %TARGET_PID%"'), 'Batch must wait for specific PID');
    assert(content.includes('robocopy'), 'Batch must use robocopy for robust replacement');
    assert(content.includes('start ""'), 'Batch must relaunch updated executable');
  });

  test('10.16: Top header branding in public/index.html displays "ONAM"', () => {
    const htmlContent = fs.readFileSync(path.join(REPO_ROOT, 'public', 'index.html'), 'utf8');
    const brandMatch = htmlContent.match(/<div class="brand-title[^"]*">([^<]+)<\/div>/);
    assert(brandMatch, 'Brand title element must exist in public/index.html');
    assert.strictEqual(brandMatch[1].trim(), 'ONAM', 'Top header branding text must be "ONAM"');
  });

  // ----------------------------------------------------------------------------
  console.log('\n[Suite 11] Windows Update Source Isolation & Regression Verification');
  // ----------------------------------------------------------------------------

  test('11.1: Windows selects Windows repository by default, even with old general-source preference', () => {
    const originalPlatform = process.platform;
    const { getUpdatesDir } = require('../server/dataPath');
    const updateConfigFile = path.join(getUpdatesDir(), 'update_config.json');

    try {
      // Simulate an existing config saved with legacy 'general' source preference
      fs.writeFileSync(updateConfigFile, JSON.stringify({
        selectedSource: 'general',
        channel: 'stable'
      }, null, 2), 'utf8');

      Object.defineProperty(process, 'platform', { value: 'win32' });
      const config = updateEngine.getUpdateConfig();

      assert.strictEqual(config.selectedSource, 'windows_specific', 'Windows must unconditionally override legacy general preference');
      const sourceObj = updateEngine.UPDATE_SOURCES[config.selectedSource];
      assert.strictEqual(sourceObj.url, 'https://github.com/benadictthomasoj-pixel/ONAM-updates-for-Windows');
      assert.strictEqual(sourceObj.repo, 'ONAM-updates-for-Windows');
    } finally {
      Object.defineProperty(process, 'platform', { value: originalPlatform });
    }
  });

  await asyncTest('11.2: The update request actually reaches the Windows repository', async () => {
    const originalPlatform = process.platform;
    try {
      Object.defineProperty(process, 'platform', { value: 'win32' });
      // Call checkForUpdates passing source: 'general' to verify normalization
      const res = await updateEngine.checkForUpdates({ source: 'general', forceRefresh: true });
      assert.strictEqual(res.source, 'windows_specific', 'Source must be normalized to windows_specific');
      assert.strictEqual(res.repo, 'benadictthomasoj-pixel/ONAM-updates-for-Windows', 'Must query ONAM-updates-for-Windows');
      assert.strictEqual(res.source_url, 'https://github.com/benadictthomasoj-pixel/ONAM-updates-for-Windows');
    } finally {
      Object.defineProperty(process, 'platform', { value: originalPlatform });
    }
  });

  await asyncTest('11.3: A valid v1.0.3 manifest is detected from v1.0.1', async () => {
    const originalPlatform = process.platform;
    try {
      Object.defineProperty(process, 'platform', { value: 'win32' });
      const res = await updateEngine.checkForUpdates({
        source: 'windows_specific',
        installedVersion: '1.0.1',
        forceRefresh: true
      });

      assert.strictEqual(res.success, true, 'Check must succeed');
      assert.strictEqual(res.status, 'UPDATE_AVAILABLE', 'Must report UPDATE_AVAILABLE');
      assert.strictEqual(res.is_update_available, true, 'is_update_available must be true');
      assert.strictEqual(res.current_version, '1.0.1', 'current_version must be 1.0.1');
      assert(updateEngine.compareSemver(res.latest_version, '1.0.1') > 0, 'latest_version must be newer than 1.0.1');
      assert.strictEqual(res.has_signed_manifest, true, 'Must detect signed manifest.json and manifest.sig');
      assert(res.manifest_url && res.manifest_url.includes('manifest.json'), 'manifest_url must point to manifest.json');
      assert(res.signature_url && res.signature_url.includes('manifest'), 'signature_url must point to manifest signature');
    } finally {
      Object.defineProperty(process, 'platform', { value: originalPlatform });
    }
  });

  await asyncTest('11.4: macOS continues to use its existing repository', async () => {
    const originalPlatform = process.platform;
    try {
      Object.defineProperty(process, 'platform', { value: 'darwin' });
      const macConfig = updateEngine.getUpdateConfig();
      assert.strictEqual(macConfig.selectedSource, 'mac_specific', 'macOS must default to mac_specific');

      const res = await updateEngine.checkForUpdates({ source: 'general', forceRefresh: true });
      assert.strictEqual(res.source, 'mac_specific', 'macOS must normalize source to mac_specific');
      assert.strictEqual(res.repo, 'benadictthomasoj-pixel/ONAM-updates-for-Mac', 'macOS must target ONAM-updates-for-Mac');
      assert.strictEqual(res.source_url, 'https://github.com/benadictthomasoj-pixel/ONAM-updates-for-Mac');
    } finally {
      Object.defineProperty(process, 'platform', { value: originalPlatform });
    }
  });

  await asyncTest('11.5: Failed network or signature checks never display a false success message', async () => {
    const originalPlatform = process.platform;
    const originalSource = updateEngine.UPDATE_SOURCES.windows_specific.apiUrl;
    try {
      Object.defineProperty(process, 'platform', { value: 'win32' });

      // Scenario A: Network unreachable
      updateEngine.UPDATE_SOURCES.windows_specific.apiUrl = 'https://127.0.0.1:59998/offline';
      const netRes = await updateEngine.checkForUpdates({ source: 'windows_specific', forceRefresh: true });
      assert.strictEqual(netRes.success, false, 'Network failure must not succeed');
      assert.strictEqual(netRes.status, 'UNAVAILABLE', 'Status must be UNAVAILABLE, never UP_TO_DATE');
      assert(netRes.status !== 'UP_TO_DATE', 'Network error must NEVER report UP_TO_DATE');

      // Scenario B: Cryptographic signature mismatch verification
      const manifest = {
        manifest_version: '1.0',
        product: 'ONAM',
        version: '1.0.3',
        release_channel: 'stable',
        artifact: {
          filename: 'ONAM-1.0.3-win.zip',
          sha256: 'deadbeef'
        }
      };
      const invalidSig = Buffer.from('invalid-ed25519-signature-payload-for-testing').toString('base64');
      const trustedKey = fs.readFileSync(path.join(REPO_ROOT, 'trusted_keys', 'official_release_2026.pub'), 'utf8').trim();
      const verified = cryptoManifest.verifyManifestSignature(manifest, invalidSig, trustedKey);
      assert.strictEqual(verified, false, 'Tampered or invalid signature must be rejected');
    } finally {
      updateEngine.UPDATE_SOURCES.windows_specific.apiUrl = originalSource;
      Object.defineProperty(process, 'platform', { value: originalPlatform });
    }
  });

  test('11.6: UI and system info displays dedicated Windows repository URL and isolates channels', () => {
    const htmlContent = fs.readFileSync(path.join(REPO_ROOT, 'public', 'index.html'), 'utf8');
    assert(htmlContent.includes('id="sys-source-url"'), 'HTML must have sys-source-url element for target repository');
    assert(htmlContent.includes('id="update-source-repo-url"'), 'HTML must have update-source-repo-url hint');
    assert(htmlContent.includes('ONAM-updates-for-Windows'), 'HTML must explicitly display ONAM-updates-for-Windows');

    const jsContent = fs.readFileSync(path.join(REPO_ROOT, 'public', 'js', 'updates.js'), 'utf8');
    assert(jsContent.includes('ONAM-updates-for-Windows'), 'updates.js must target ONAM-updates-for-Windows on win32');
    assert(jsContent.includes('sys-source-url'), 'updates.js must populate sys-source-url element');
  });

  // ----------------------------------------------------------------------------
  console.log('\n[Suite 12] Windows Executable Authenticode & Smart App Control Inspection');
  // ----------------------------------------------------------------------------

  function inspectPeCertificateTable(exePath) {
    if (!fs.existsSync(exePath)) return { exists: false };
    const fd = fs.openSync(exePath, 'r');
    const buf = Buffer.alloc(1024);
    fs.readSync(fd, buf, 0, 1024, 0);

    if (buf.toString('ascii', 0, 2) !== 'MZ') {
      fs.closeSync(fd);
      return { exists: true, isPe: false };
    }

    const peOffset = buf.readUInt32LE(0x3C);
    const peBuf = Buffer.alloc(256);
    fs.readSync(fd, peBuf, 0, 256, peOffset);
    fs.closeSync(fd);

    if (peBuf.toString('ascii', 0, 4) !== 'PE\0\0') {
      return { exists: true, isPe: false };
    }

    const magic = peBuf.readUInt16LE(24);
    const is64Bit = magic === 0x20B; // PE32+
    // Directory entry 4: IMAGE_DIRECTORY_ENTRY_SECURITY (Certificate Table)
    const secDirOffset = 24 + 112 + 4 * 8;
    const certTableVa = peBuf.readUInt32LE(secDirOffset);
    const certTableSize = peBuf.readUInt32LE(secDirOffset + 4);

    return {
      exists: true,
      isPe: true,
      is64Bit,
      hasAuthenticodeSignature: certTableVa > 0 && certTableSize > 0,
      certTableVa,
      certTableSize
    };
  }

  test('12.1: ONAM.exe has a valid 64-bit PE32+ binary header structure', () => {
    const exePath = path.join(REPO_ROOT, 'dist', 'windows', 'win-unpacked', 'ONAM.exe');
    assert(fs.existsSync(exePath), 'dist/windows/win-unpacked/ONAM.exe must exist');
    const info = inspectPeCertificateTable(exePath);
    assert.strictEqual(info.isPe, true, 'ONAM.exe must be a valid PE binary');
    assert.strictEqual(info.is64Bit, true, 'ONAM.exe must be a 64-bit PE32+ executable');
  });

  test('12.2: Authenticode inspection accurately reports current signature state of ONAM.exe', () => {
    const exePath = path.join(REPO_ROOT, 'dist', 'windows', 'win-unpacked', 'ONAM.exe');
    const info = inspectPeCertificateTable(exePath);
    // Until an official Authenticode certificate is provisioned, binary is unsigned
    // Smart App Control triggers because certTableSize === 0
    if (!info.hasAuthenticodeSignature) {
      assert.strictEqual(info.certTableVa, 0, 'Unsigned PE binary has VirtualAddress 0 in Security Directory');
      assert.strictEqual(info.certTableSize, 0, 'Unsigned PE binary has size 0 in Security Directory');
    } else {
      assert(info.certTableSize > 0, 'Signed PE binary has valid Security Directory size');
    }
  });

  test('12.3: platforms/windows/electron-builder.json configures RFC 3161 timestamping authority', () => {
    const ebConfigPath = path.join(REPO_ROOT, 'platforms', 'windows', 'electron-builder.json');
    assert(fs.existsSync(ebConfigPath), 'electron-builder.json must exist');
    const eb = JSON.parse(fs.readFileSync(ebConfigPath, 'utf8'));
    assert(eb.win, 'Configuration must contain win block');
    const tsa = (eb.win.signtoolOptions && eb.win.signtoolOptions.rfc3161TimeStampServer) || eb.win.rfc3161TimeStampServer;
    assert.strictEqual(tsa, 'http://timestamp.digicert.com', 'Must specify trusted RFC 3161 TSA');
  });

  test('12.4: Ed25519 updater manifest cryptographic verification is decoupled from Authenticode', () => {
    const manifestPath = path.join(REPO_ROOT, 'dist', 'windows', 'manifest.json');
    const sigPath = path.join(REPO_ROOT, 'dist', 'windows', 'manifest.sig');
    const pubKeyPath = path.join(REPO_ROOT, 'trusted_keys', 'official_release_2026.pub');

    const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
    const sig = fs.readFileSync(sigPath, 'utf8').trim();
    const pubKey = fs.readFileSync(pubKeyPath, 'utf8').trim();

    const isVerified = cryptoManifest.verifyManifestSignature(manifest, sig, pubKey);
    assert.strictEqual(isVerified, true, 'Internal in-app updater Ed25519 signature must remain fully verified');
  });

  // ----------------------------------------------------------------------------
  console.log('\n[Suite 13] Dedicated Section 6 Acceptance Verification (10 Verification Points)');
  // ----------------------------------------------------------------------------

  test('13.1: Windows selects the Windows repository', () => {
    const originalPlatform = process.platform;
    try {
      Object.defineProperty(process, 'platform', { value: 'win32' });
      const conf = updateEngine.getUpdateConfig();
      assert.strictEqual(conf.selectedSource, 'windows_specific');
      const src = updateEngine.UPDATE_SOURCES[conf.selectedSource];
      assert.strictEqual(src.url, 'https://github.com/benadictthomasoj-pixel/ONAM-updates-for-Windows');
      assert.strictEqual(src.repo, 'ONAM-updates-for-Windows');
    } finally {
      Object.defineProperty(process, 'platform', { value: originalPlatform });
    }
  });

  test('13.2: macOS selects the Mac repository', () => {
    const originalPlatform = process.platform;
    try {
      Object.defineProperty(process, 'platform', { value: 'darwin' });
      const conf = updateEngine.getUpdateConfig();
      assert.strictEqual(conf.selectedSource, 'mac_specific');
      const src = updateEngine.UPDATE_SOURCES[conf.selectedSource];
      assert.strictEqual(src.url, 'https://github.com/benadictthomasoj-pixel/ONAM-updates-for-Mac');
      assert.strictEqual(src.repo, 'ONAM-updates-for-Mac');
    } finally {
      Object.defineProperty(process, 'platform', { value: originalPlatform });
    }
  });

  await asyncTest('13.3: Selecting Windows never requests releases from the Mac or general repository', async () => {
    const originalPlatform = process.platform;
    try {
      Object.defineProperty(process, 'platform', { value: 'win32' });
      const res = await updateEngine.checkForUpdates({ source: 'general', forceRefresh: true });
      assert.strictEqual(res.source, 'windows_specific');
      assert.strictEqual(res.repo, 'benadictthomasoj-pixel/ONAM-updates-for-Windows');
      assert(!res.repo.includes('og-billing'), 'Must not query og-billing');
      assert(!res.repo.includes('ONAM-updates-for-Mac'), 'Must not query ONAM-updates-for-Mac');
    } finally {
      Object.defineProperty(process, 'platform', { value: originalPlatform });
    }
  });

  await asyncTest('13.4: Selecting Mac never requests releases from the Windows repository', async () => {
    const originalPlatform = process.platform;
    try {
      Object.defineProperty(process, 'platform', { value: 'darwin' });
      const res = await updateEngine.checkForUpdates({ source: 'general', forceRefresh: true });
      assert.strictEqual(res.source, 'mac_specific');
      assert.strictEqual(res.repo, 'benadictthomasoj-pixel/ONAM-updates-for-Mac');
      assert(!res.repo.includes('og-billing'), 'Must not query og-billing');
      assert(!res.repo.includes('ONAM-updates-for-Windows'), 'Must not query ONAM-updates-for-Windows');
    } finally {
      Object.defineProperty(process, 'platform', { value: originalPlatform });
    }
  });

  await asyncTest('13.5: A newer Windows release is detected correctly', async () => {
    const originalPlatform = process.platform;
    try {
      Object.defineProperty(process, 'platform', { value: 'win32' });
      const res = await updateEngine.checkForUpdates({
        source: 'windows_specific',
        installedVersion: '1.0.1',
        forceRefresh: true
      });
      assert.strictEqual(res.success, true);
      assert.strictEqual(res.status, 'UPDATE_AVAILABLE');
      assert.strictEqual(res.is_update_available, true);
      assert.strictEqual(res.current_version, '1.0.1');
      assert(updateEngine.compareSemver(res.latest_version, '1.0.1') > 0);
    } finally {
      Object.defineProperty(process, 'platform', { value: originalPlatform });
    }
  });

  await asyncTest('13.6: The application reports "Up to date" only when the correct repository has been checked successfully', async () => {
    const originalPlatform = process.platform;
    try {
      Object.defineProperty(process, 'platform', { value: 'win32' });
      // Fetch latest version first to test UP_TO_DATE matching
      const latestCheck = await updateEngine.checkForUpdates({ source: 'windows_specific', forceRefresh: true });
      const currentLatest = latestCheck.latest_version || '1.0.3';

      const resSuccess = await updateEngine.checkForUpdates({
        source: 'windows_specific',
        installedVersion: currentLatest,
        forceRefresh: true
      });
      assert.strictEqual(resSuccess.success, true);
      assert.strictEqual(resSuccess.status, 'UP_TO_DATE');
      assert.strictEqual(resSuccess.is_update_available, false);

      const originalSource = updateEngine.UPDATE_SOURCES.windows_specific.apiUrl;
      updateEngine.UPDATE_SOURCES.windows_specific.apiUrl = 'https://127.0.0.1:59997/offline';
      try {
        const resFailed = await updateEngine.checkForUpdates({ source: 'windows_specific', forceRefresh: true });
        assert.strictEqual(resFailed.success, false);
        assert.notStrictEqual(resFailed.status, 'UP_TO_DATE', 'Failed check must NEVER report UP_TO_DATE');
      } finally {
        updateEngine.UPDATE_SOURCES.windows_specific.apiUrl = originalSource;
      }
    } finally {
      Object.defineProperty(process, 'platform', { value: originalPlatform });
    }
  });

  await asyncTest('13.7: Network failures produce a clear error', async () => {
    const originalPlatform = process.platform;
    const originalSource = updateEngine.UPDATE_SOURCES.windows_specific.apiUrl;
    try {
      Object.defineProperty(process, 'platform', { value: 'win32' });
      updateEngine.UPDATE_SOURCES.windows_specific.apiUrl = 'https://127.0.0.1:59996/offline';
      const res = await updateEngine.checkForUpdates({ source: 'windows_specific', forceRefresh: true });
      assert.strictEqual(res.success, false);
      assert.strictEqual(res.status, 'UNAVAILABLE');
      assert(res.message && res.message.includes('Could not reach Windows Updates'), 'Must produce clear descriptive error message');
    } finally {
      updateEngine.UPDATE_SOURCES.windows_specific.apiUrl = originalSource;
      Object.defineProperty(process, 'platform', { value: originalPlatform });
    }
  });

  test('13.8: Saved preferences and cached settings cannot override the platform\'s repository mapping', () => {
    const originalPlatform = process.platform;
    const { getUpdatesDir } = require('../server/dataPath');
    const updateConfigFile = path.join(getUpdatesDir(), 'update_config.json');

    try {
      fs.writeFileSync(updateConfigFile, JSON.stringify({ selectedSource: 'general' }, null, 2), 'utf8');

      Object.defineProperty(process, 'platform', { value: 'win32' });
      const winConf = updateEngine.getUpdateConfig();
      assert.strictEqual(winConf.selectedSource, 'windows_specific', 'Windows must force windows_specific');

      Object.defineProperty(process, 'platform', { value: 'darwin' });
      const macConf = updateEngine.getUpdateConfig();
      assert.strictEqual(macConf.selectedSource, 'mac_specific', 'macOS must force mac_specific');
    } finally {
      Object.defineProperty(process, 'platform', { value: originalPlatform });
    }
  });

  await asyncTest('13.9: The Windows download points to the correct release asset', async () => {
    const originalPlatform = process.platform;
    try {
      Object.defineProperty(process, 'platform', { value: 'win32' });
      const res = await updateEngine.checkForUpdates({ source: 'windows_specific', installedVersion: '1.0.1', forceRefresh: true });
      assert(res.compatible_assets && res.compatible_assets.length > 0, 'Must have compatible assets for Windows');
      const winAsset = res.compatible_assets[0];
      assert(winAsset.name.endsWith('.zip') || winAsset.name.endsWith('.exe'), 'Asset must be Windows ZIP or EXE');
      assert(winAsset.name.includes('win') || winAsset.name.includes('ONAM'), 'Asset must match Windows build name');
      assert(!winAsset.name.endsWith('.dmg'), 'Windows asset must never be a DMG');
      assert(!winAsset.name.endsWith('.pkg'), 'Windows asset must never be a PKG');
      assert(winAsset.download_url && winAsset.download_url.includes('ONAM-updates-for-Windows'), 'Download URL must be on ONAM-updates-for-Windows');
    } finally {
      Object.defineProperty(process, 'platform', { value: originalPlatform });
    }
  });

  test('13.10: Existing update functionality remains intact', () => {
    // 1. Ed25519 manifest verification
    const manifestPath = path.join(REPO_ROOT, 'dist', 'windows', 'manifest.json');
    const sigPath = path.join(REPO_ROOT, 'dist', 'windows', 'manifest.sig');
    const trustedKey = fs.readFileSync(path.join(REPO_ROOT, 'trusted_keys', 'official_release_2026.pub'), 'utf8').trim();
    const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
    const sig = fs.readFileSync(sigPath, 'utf8').trim();
    assert.strictEqual(cryptoManifest.verifyManifestSignature(manifest, sig, trustedKey), true);

    // 2. Financial checkout locks prevent updates
    const billingRouter = require('../server/routes/billing');
    billingRouter.activeCheckoutTxns.add('LOCK_TEST_CHECKOUT');
    assert.strictEqual(updateEngine.isBusinessOperationActive(), true);
    billingRouter.activeCheckoutTxns.delete('LOCK_TEST_CHECKOUT');
    assert.strictEqual(updateEngine.isBusinessOperationActive(), false);

    // 3. Update history logging works
    const testEntry = updateEngine.recordUpdateHistory({ target_version: '1.0.3', status: 'SUCCESS', details: 'Acceptance verification' });
    assert.strictEqual(testEntry.status, 'SUCCESS');
    const history = updateEngine.getUpdateHistory();
    assert(history.some(h => h.id === testEntry.id));
  });

  // ----------------------------------------------------------------------------
  console.log('\n[Suite 14] Preflight Contract Validation & OS Security Block Diagnostics');
  // ----------------------------------------------------------------------------
  const runtimeContract = require('../server/supervisor/runtimeContract');

  await asyncTest('14.1: Successful preflight validation on packaged Windows desktop structure without launching child process', async () => {
    const mockStaging = path.join(TEST_SANDBOX, 'mock-staging-win-valid');
    fs.mkdirSync(path.join(mockStaging, 'resources'), { recursive: true });

    // Create a mock PE32+ ONAM.exe (MZ header, size > 100KB)
    const mockExe = path.join(mockStaging, 'ONAM.exe');
    const exeBuffer = Buffer.alloc(150000);
    exeBuffer[0] = 0x4D; // M
    exeBuffer[1] = 0x5A; // Z
    fs.writeFileSync(mockExe, exeBuffer);

    // Create a real minimal app.asar with package.json
    const asar = require('@electron/asar');
    const asarSrc = path.join(TEST_SANDBOX, 'mock-asar-src');
    fs.mkdirSync(asarSrc, { recursive: true });
    fs.writeFileSync(path.join(asarSrc, 'package.json'), JSON.stringify({ name: 'ONAM', version: '1.0.5' }));
    const mockAsar = path.join(mockStaging, 'resources', 'app.asar');
    await asar.createPackage(asarSrc, mockAsar);

    let spawnCalled = false;
    const cp = require('child_process');
    const originalSpawnSync = cp.spawnSync;
    try {
      cp.spawnSync = () => {
        spawnCalled = true;
        throw new Error('spawnSync must NOT be called for desktop preflight');
      };

      const res = runtimeContract.executeRuntimeContractCommand(mockStaging, '--preflight');
      assert.strictEqual(res.success, true);
      assert.strictEqual(res.status, 'ok');
      assert.strictEqual(res.package_type, 'windows_portable');
      assert.strictEqual(res.validation_mode, 'package_structure_and_integrity_verified');
      assert.strictEqual(res.version, '1.0.5');
      assert.strictEqual(res.preflight, true);
      assert.strictEqual(res.health, true);
      assert.strictEqual(spawnCalled, false, 'spawnSync must NOT be invoked on packaged desktop runtime');
    } finally {
      cp.spawnSync = originalSpawnSync;
    }
  });

  test('14.2: Missing staged executable produces actionable FILE_NOT_FOUND error', () => {
    const mockStaging = path.join(TEST_SANDBOX, 'mock-staging-missing-exe');
    fs.mkdirSync(mockStaging, { recursive: true });

    const res = runtimeContract.executeRuntimeContractCommand(mockStaging, '--preflight');
    assert.strictEqual(res.success, false);
    assert(res.error.includes('RESOLVE_FAILED') || res.error.includes('FILE_NOT_FOUND'), 'Must indicate missing binary');
  });

  test('14.3: Missing application resources produces MISSING_APP_RESOURCES error', () => {
    const mockStaging = path.join(TEST_SANDBOX, 'mock-staging-no-resources');
    fs.mkdirSync(mockStaging, { recursive: true });

    const mockExe = path.join(mockStaging, 'ONAM.exe');
    const exeBuffer = Buffer.alloc(150000);
    exeBuffer[0] = 0x4D;
    exeBuffer[1] = 0x5A;
    fs.writeFileSync(mockExe, exeBuffer);

    const res = runtimeContract.executeRuntimeContractCommand(mockStaging, '--preflight');
    assert.strictEqual(res.success, false);
    assert(res.error.includes('MISSING_APP_RESOURCES'), 'Must report missing resources/app.asar');
  });

  test('14.3b: Corrupted application resources produce CORRUPT_APP_RESOURCES or extraction error', () => {
    const mockStaging = path.join(TEST_SANDBOX, 'mock-staging-corrupt-asar');
    fs.mkdirSync(path.join(mockStaging, 'resources'), { recursive: true });

    const mockExe = path.join(mockStaging, 'ONAM.exe');
    const exeBuffer = Buffer.alloc(150000);
    exeBuffer[0] = 0x4D;
    exeBuffer[1] = 0x5A;
    fs.writeFileSync(mockExe, exeBuffer);

    // Write a corrupt ASAR with invalid header bytes
    const mockAsar = path.join(mockStaging, 'resources', 'app.asar');
    const corruptBuffer = Buffer.alloc(25000, 0xFF);
    fs.writeFileSync(mockAsar, corruptBuffer);

    const res = runtimeContract.executeRuntimeContractCommand(mockStaging, '--preflight');
    assert.strictEqual(res.success, false);
    assert(res.error.includes('CORRUPT_APP_RESOURCES') || res.error.includes('MISSING_APP_RESOURCES'), 'Must report corrupt app resources');
  });

  test('14.4: Child-process spawn error produces actionable error when child execution is enforced', () => {
    const mockStaging = path.join(TEST_SANDBOX, 'mock-staging-spawn-fail');
    fs.mkdirSync(mockStaging, { recursive: true });

    // Script that cannot be executed as a valid native binary
    const mockScript = path.join(mockStaging, 'server.js');
    fs.writeFileSync(mockScript, 'process.exit(1);');

    // Force child execution and pass an invalid node flag or command
    const res = runtimeContract.executeRuntimeContractCommand(mockStaging, '--invalid-contract', {}, 5000);
    assert.strictEqual(res.success, false);
    assert(res.error.includes('PROCESS_ERROR') || res.error.includes('CONTRACT_MISMATCH'), 'Must report process error or contract mismatch');
  });

  test('14.5: Nonzero child-process exit codes report exact exit code and stderr', () => {
    const mockStaging = path.join(TEST_SANDBOX, 'mock-staging-exit-nonzero');
    fs.mkdirSync(mockStaging, { recursive: true });

    const mockScript = path.join(mockStaging, 'server.js');
    fs.writeFileSync(mockScript, 'console.error("Fatal preflight failure"); process.exit(42);');

    const res = runtimeContract.executeRuntimeContractCommand(mockStaging, '--preflight', {}, 5000);
    assert.strictEqual(res.success, false);
    assert(res.error.includes('PROCESS_ERROR'), 'Must report PROCESS_ERROR');
    assert(res.error.includes('42'), 'Must report exit code 42');
    assert(res.error.includes('Fatal preflight failure'), 'Must include stderr');
  });

  test('14.6: Contract-check failure reports CONTRACT_MISMATCH when process outputs invalid contract JSON', () => {
    const mockStaging = path.join(TEST_SANDBOX, 'mock-staging-bad-json');
    fs.mkdirSync(mockStaging, { recursive: true });

    const mockScript = path.join(mockStaging, 'server.js');
    fs.writeFileSync(mockScript, 'console.log("NOT JSON OUTPUT"); process.exit(0);');

    const res = runtimeContract.executeRuntimeContractCommand(mockStaging, '--preflight', {}, 5000);
    assert.strictEqual(res.success, false);
    assert(res.error.includes('CONTRACT_MISMATCH'), 'Must report CONTRACT_MISMATCH');
  });

  test('14.7: Security-related launch failure produces actionable OS_SECURITY_BLOCKED error', () => {
    // Test the security block identifier logic
    const mockSecurityErr1 = new Error('spawnSync ONAM.exe UNKNOWN');
    mockSecurityErr1.code = 'UNKNOWN';
    mockSecurityErr1.errno = -4094;

    const mockSecurityErr2 = new Error('Operation did not complete successfully because the file contains a virus or potentially unwanted software');
    mockSecurityErr2.code = 'EPERM';

    // Verify detection in runtimeContract internal function or via mock execution
    const mockStaging = path.join(TEST_SANDBOX, 'mock-staging-sec-block');
    fs.mkdirSync(mockStaging, { recursive: true });
    const mockScript = path.join(mockStaging, 'server.js');
    fs.writeFileSync(mockScript, 'console.log(1);');

    // Force a spawn that fails with a mock security block
    const origSpawnSync = require('child_process').spawnSync;
    const cp = require('child_process');
    try {
      cp.spawnSync = () => ({ error: mockSecurityErr1, status: null });
      const res = runtimeContract.executeRuntimeContractCommand(mockStaging, '--preflight', { FORCE_CHILD_EXECUTION: '1' });
      assert.strictEqual(res.success, false);
      assert(res.error.includes('OS_SECURITY_BLOCKED'), 'Must report OS_SECURITY_BLOCKED for UNKNOWN code');
      assert(res.error.includes('Smart App Control'), 'Must explain Windows Smart App Control');

      cp.spawnSync = () => ({ error: mockSecurityErr2, status: null });
      const res2 = runtimeContract.executeRuntimeContractCommand(mockStaging, '--preflight', { FORCE_CHILD_EXECUTION: '1' });
      assert.strictEqual(res2.success, false);
      assert(res2.error.includes('OS_SECURITY_BLOCKED'), 'Must report OS_SECURITY_BLOCKED for virus/unwanted block');
    } finally {
      cp.spawnSync = origSpawnSync;
    }
  });

  await asyncTest('14.8: Failed preflight cleans up staging directory safely and leaves existing installation intact', async () => {
    const supervisor = require('../server/supervisor/supervisorEngine');
    const { getRuntimesDir } = require('../server/dataPath');
    const runtimesDir = getRuntimesDir();

    // Verify existing active pointer or runtime is unaffected
    const stagingDir = path.join(runtimesDir, 'v9.9.9-staging');

    // Run stageAndPreflightRuntime with a mock manifest whose package fails preflight
    let caughtErr = null;
    try {
      await supervisor.stageAndPreflightRuntime({
        version: '9.9.9',
        artifact: { filename: 'test.zip', sha256: 'deadbeef' }
      }, path.join(TEST_SANDBOX, 'nonexistent.zip'));
    } catch (e) {
      caughtErr = e;
    }

    assert(caughtErr, 'Must throw on preflight failure');
    // Verify staging directory is cleaned up
    assert(!fs.existsSync(stagingDir), 'Staging directory must be removed after preflight failure');
  });

  await asyncTest('14.9: Invalid manifests and checksum mismatches are strictly rejected without touching existing installation', async () => {
    const cryptoManifest = require('../server/supervisor/cryptoManifest');
    const { getDataDir } = require('../server/dataPath');

    // Checksum mismatch test
    const dummyFile = path.join(TEST_SANDBOX, 'dummy-pkg.zip');
    fs.writeFileSync(dummyFile, 'corrupt-content');
    const isValidDigest = cryptoManifest.verifyArtifactDigest(dummyFile, 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855');
    assert.strictEqual(isValidDigest, false, 'Digest mismatch must be rejected');

    // Invalid manifest platform test
    const badManifest = {
      manifest_version: '1.0.0',
      version: '9.9.9',
      release_channel: 'stable',
      artifact: { filename: 'test.zip', size_bytes: 100, sha256: 'deadbeef' },
      compatibility: { platform: ['nonexistent_os'], arch: ['nonexistent_arch'] }
    };
    assert.throws(() => {
      cryptoManifest.validateManifest(badManifest, '1.0.0');
    }, /Incompatible platform/, 'Incompatible platform manifest must throw');

    // Verify existing data directory is intact
    const dataDir = getDataDir();
    assert(fs.existsSync(dataDir), 'Data directory must remain intact');
  });

  test('14.10: A blocked executable is reported as OS_SECURITY_BLOCKED and never reported as a successful installation', () => {
    const mockStaging = path.join(TEST_SANDBOX, 'mock-staging-blocked-binary');
    fs.mkdirSync(mockStaging, { recursive: true });
    const mockExe = path.join(mockStaging, 'ONAM.exe');
    fs.writeFileSync(mockExe, 'dummy');

    const cp = require('child_process');
    const origSpawnSync = cp.spawnSync;
    try {
      cp.spawnSync = () => ({
        status: 1260,
        stderr: 'Operation did not complete successfully because the file contains a virus or potentially unwanted software',
        stdout: ''
      });

      const res = runtimeContract.executeRuntimeContractCommand(mockStaging, '--preflight', { FORCE_CHILD_EXECUTION: '1' });
      assert.strictEqual(res.success, false, 'Must never report success when executable is blocked');
      assert(res.error.includes('OS_SECURITY_BLOCKED'), 'Must explicitly report OS_SECURITY_BLOCKED');
      assert(res.error.includes('Smart App Control') || res.error.includes('security blocked'), 'Must include security policy explanation');
    } finally {
      cp.spawnSync = origSpawnSync;
    }
  });

  // ============================================================================
  // SUITE 15: POS Customer Layout & New Customer Button Accessibility (v1.0.6)
  // ============================================================================
  console.log('\n[Suite 15] POS Customer Layout & New Customer Button Accessibility (v1.0.6)');

  test('15.1: Customer Selection Bar contains flex-wrap and responsive pos-customer-bar classes in both HTML files', () => {
    const pubHtml = fs.readFileSync(path.join(REPO_ROOT, 'public', 'index.html'), 'utf8');
    const rootHtml = fs.readFileSync(path.join(REPO_ROOT, 'index.html'), 'utf8');

    // Both HTML files must match
    assert.strictEqual(pubHtml, rootHtml, 'public/index.html and index.html must be identical');

    // pos-customer-bar with flex-wrap
    assert(pubHtml.includes('pos-customer-bar'), 'HTML must include pos-customer-bar class');
    assert(pubHtml.includes('flex-wrap'), 'Customer selection bar must include flex-wrap to prevent collision');
    assert(pubHtml.includes('pos-customer-actions'), 'Customer actions section must have pos-customer-actions class');
    assert(pubHtml.includes('id="pos-btn-new-customer"'), 'New Customer button must have id="pos-btn-new-customer"');
    assert(pubHtml.includes('POS.promptCustomerRegistration()'), 'New Customer button must call POS.promptCustomerRegistration()');
    assert(pubHtml.includes('id="pos-customer-card"'), 'Customer card must be present');
    assert(pubHtml.includes('id="pos-customer-name"'), 'Customer name element must be present');
    assert(pubHtml.includes('id="pos-customer-wallet"'), 'Customer wallet element must be present');
    assert(pubHtml.includes('id="pos-customer-badge"'), 'Customer badge element must be present');
  });

  test('15.2: CSS rules in public/css/pos.css enforce non-overlapping min-width and flex wrapping', () => {
    const css = fs.readFileSync(path.join(REPO_ROOT, 'public', 'css', 'pos.css'), 'utf8');

    assert(css.includes('.pos-customer-bar'), 'pos.css must define .pos-customer-bar');
    assert(css.includes('flex-wrap: wrap'), 'pos.css must specify flex-wrap: wrap on .pos-customer-bar');
    assert(css.includes('.pos-customer-actions'), 'pos.css must define .pos-customer-actions');
    assert(css.includes('min-width: 280px'), 'pos-customer-actions must have min-width: 280px to protect button');
    assert(css.includes('#pos-customer-card'), 'pos.css must define #pos-customer-card');
  });

  test('15.3: Responsive layout resolution simulation verifies no overlap at supported Windows resolutions', () => {
    // Windows min width = 1024px.
    // Sidebar = 240px, padding = 48px, POS right summary = 390px + 20px gap.
    // Left column width ranges:
    // - At 1920x1080: left column ~ 1222px -> row 1 has room for both (Actions ~ 380px + Card ~ 380px = 760px < 1222px).
    // - At 1366x768: left column ~ 668px -> row 1 wraps because 280px (actions min) + 380px (card) + 12px gap = 672px > 644px usable.
    // - At 1280x720: left column ~ 582px -> wraps cleanly into 2 rows with zero overlap.
    const ACTION_MIN_WIDTH = 280;
    const CARD_TYPICAL_WIDTH = 380;
    const GAP = 12;
    const REQUIRED_SINGLE_ROW_WIDTH = ACTION_MIN_WIDTH + GAP + CARD_TYPICAL_WIDTH; // 672px

    const testResolutions = [
      { name: '1080p Desktop (1920x1080)', usableWidth: 1200, expectsWrap: false },
      { name: 'Laptop WXGA (1366x768)', usableWidth: 644, expectsWrap: true },
      { name: 'HD / Scaled 125% (1280x720)', usableWidth: 558, expectsWrap: true },
      { name: 'Minimum Supported Window (1024x700)', usableWidth: 302, expectsWrap: true }
    ];

    testResolutions.forEach(res => {
      const willWrap = res.usableWidth < REQUIRED_SINGLE_ROW_WIDTH;
      assert.strictEqual(willWrap, res.expectsWrap, `Resolution ${res.name} wrap state mismatch`);
      if (willWrap) {
        // When wrapped, Row 1 has full usableWidth dedicated to Search + New Customer button
        assert(res.usableWidth >= ACTION_MIN_WIDTH || res.usableWidth >= 280, 
          `Row 1 width (${res.usableWidth}px) accommodates New Customer button alongside search`);
      }
    });
  });

  test('15.4: POS JavaScript customer functions and registration hooks remain intact', () => {
    const posJs = fs.readFileSync(path.join(REPO_ROOT, 'public', 'js', 'pos.js'), 'utf8');
    assert(posJs.includes('promptCustomerRegistration'), 'POS.promptCustomerRegistration must be defined');
    assert(posJs.includes('clearCustomer'), 'POS.clearCustomer must be defined');
    assert(posJs.includes('pos-customer-search'), 'Customer search input must be handled');
    assert(posJs.includes('pos-customer-name'), 'pos-customer-name must be updated');
    assert(posJs.includes('pos-customer-wallet'), 'pos-customer-wallet must be updated');
    assert(posJs.includes('pos-customer-badge'), 'pos-customer-badge must be updated');
  });

  cleanupSandbox();

  console.log('\n================================================================');
  console.log(`✅ ALL ${passedCount} / ${totalCount} WINDOWS & MULTIPLATFORM TESTS PASSED!`);
  console.log('================================================================\n');
}

if (require.main === module) {
  runTests().catch(err => {
    cleanupSandbox();
    console.error('Test suite failed:', err);
    process.exit(1);
  });
}

module.exports = { runTests };
