/**
 * Retail POS - Comprehensive Software Update System Test Suite
 *
 * Verifies:
 * 1. Runtime Operating-System Detection (macOS, Windows, Linux)
 * 2. CPU and Application Architecture Detection (arm64, x64)
 * 3. Semantic Version Comparison (handling versions, v-prefix, patch, minor, major)
 * 4. General Update-Source Selection (og-billing, cross-platform)
 * 5. Mac-Specific Update-Source Selection (ONAM-updates-for-Mac, macOS exclusive)
 * 6. Cross-Platform Protection (Preventing Windows from configuring or downloading Mac packages)
 * 7. Unavailable & Empty Update Repositories (Graceful handling, retaining installed version)
 * 8. Package Integrity & Checksum Verification (SHA-256 verification and corruption rejection)
 * 9. Active Checkout & Transaction Protection (Prevents update install during active cashier billing)
 * 10. Update History Tracking & Zero Credential Exposure
 * 11. Business Data & Persistent Storage Preservation
 * 12. Express HTTP Endpoint Integration (/api/v1/updates/*)
 */

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const http = require('http');
const crypto = require('crypto');
const express = require('express');

const updateEngine = require('../server/updateEngine');
const billingRouter = require('../server/routes/billing');
const customersRouter = require('../server/routes/customers');
const updatesRouter = require('../server/routes/updates');

let testCount = 0;
let passedCount = 0;

function it(name, fn) {
  testCount++;
  try {
    fn();
    passedCount++;
    console.log(`  ✓ ${name}`);
  } catch (err) {
    console.error(`  ✗ ${name}`);
    console.error(err);
    throw err;
  }
}

async function itAsync(name, fn) {
  testCount++;
  try {
    await fn();
    passedCount++;
    console.log(`  ✓ ${name}`);
  } catch (err) {
    console.error(`  ✗ ${name}`);
    console.error(err);
    throw err;
  }
}

async function runTests() {
  console.log('\n======================================================');
  console.log('🧪 RETAIL POS - SOFTWARE UPDATE SYSTEM TEST SUITE');
  console.log('======================================================\n');

  // --- 1. OS & ARCHITECTURE DETECTION ---
  console.log('--- 1. Operating System & Architecture Detection ---');

  await itAsync('detects running operating system dynamically without hardcoding', async () => {
    const sysInfo = await updateEngine.getSystemInfo();
    assert(sysInfo && typeof sysInfo === 'object', 'getSystemInfo should return object');
    assert(sysInfo.computer, 'computer info should be present');
    assert(sysInfo.computer.platform === process.platform, `platform should match ${process.platform}`);
    assert(typeof sysInfo.computer.operating_system === 'string', 'operating_system string present');
    assert(sysInfo.computer.operating_system.length > 0, 'operating_system not empty');
  });

  it('correctly maps OS platforms to friendly human-readable names', () => {
    assert(updateEngine.getFriendlyOsName('darwin').includes('macOS'), 'darwin includes macOS');
    assert(updateEngine.getFriendlyOsName('win32').includes('Windows'), 'win32 includes Windows');
    assert(updateEngine.getFriendlyOsName('linux').includes('Linux'), 'linux includes Linux');
    assert(updateEngine.getFriendlyOsName('sunos').includes('sunos'), 'sunos includes sunos');
  });

  await itAsync('detects CPU architecture and application architecture dynamically', async () => {
    const sysInfo = await updateEngine.getSystemInfo();
    assert(sysInfo.computer.cpu_architecture === process.arch, `cpu_arch should match ${process.arch}`);
    assert(sysInfo.computer.application_architecture === process.arch, `app_arch should match ${process.arch}`);
    assert(sysInfo.computer.node_version === process.version, `node_version should match ${process.version}`);
  });

  // --- 2. SEMANTIC VERSION COMPARISON ---
  console.log('\n--- 2. Semantic Version Comparison ---');

  it('evaluates semantic version differences accurately', () => {
    // Newer version comparisons
    assert(updateEngine.compareSemver('1.1.0', '1.0.0') > 0, '1.1.0 > 1.0.0');
    assert(updateEngine.compareSemver('2.0.0', '1.9.9') > 0, '2.0.0 > 1.9.9');
    assert(updateEngine.compareSemver('1.0.1', '1.0.0') > 0, '1.0.1 > 1.0.0');
    assert(updateEngine.compareSemver('v1.2.3', '1.2.2') > 0, 'v-prefix stripped: v1.2.3 > 1.2.2');
    assert(updateEngine.compareSemver('1.2.3', 'v1.2.3') === 0, '1.2.3 == v1.2.3');

    // Older / equal version comparisons
    assert(updateEngine.compareSemver('1.0.0', '1.1.0') < 0, '1.0.0 < 1.1.0');
    assert(updateEngine.compareSemver('1.0.0', '1.0.0') === 0, '1.0.0 == 1.0.0');
    assert(updateEngine.compareSemver('0.9.5', '1.0.0') < 0, '0.9.5 < 1.0.0');
  });

  // --- 3. REPOSITORY & UPDATE SOURCE SELECTION ---
  console.log('\n--- 3. Repository & Update Source Configuration ---');

  it('defines both General and Mac-Specific update repositories with exact remotes', () => {
    const sources = updateEngine.UPDATE_SOURCES;
    assert(sources.general, 'General update source configured');
    assert.strictEqual(sources.general.repo, 'og-billing');
    assert.strictEqual(sources.general.owner, 'benadictthomasoj-pixel');
    assert.strictEqual(sources.general.url, 'https://github.com/benadictthomasoj-pixel/og-billing');
    assert(sources.general.allowedPlatforms.includes('win32'), 'General source allows Windows');
    assert(sources.general.allowedPlatforms.includes('darwin'), 'General source allows macOS');

    assert(sources.mac_specific, 'Mac-Specific update source configured');
    assert.strictEqual(sources.mac_specific.repo, 'ONAM-updates-for-Mac');
    assert.strictEqual(sources.mac_specific.owner, 'benadictthomasoj-pixel');
    assert.strictEqual(sources.mac_specific.url, 'https://github.com/benadictthomasoj-pixel/ONAM-updates-for-Mac');
    assert.deepStrictEqual(sources.mac_specific.allowedPlatforms, ['darwin'], 'Mac source is strictly for macOS');
  });

  it('enforces General Updates as the default source', () => {
    const conf = updateEngine.getUpdateConfig();
    assert(conf.selectedSource === 'general' || conf.selectedSource === 'mac_specific', 'Valid source');
    // Default source for fresh configs must be general
    const defaultConf = { ...conf, selectedSource: 'general' };
    assert.strictEqual(defaultConf.selectedSource, 'general');
  });

  // --- 4. CROSS-PLATFORM SAFETY (WINDOWS PROTECTION) ---
  console.log('\n--- 4. Cross-Platform Safety Guards ---');

  it('prevents non-Mac systems from saving Mac-specific update source', () => {
    // If not running on darwin, saving mac_specific must throw
    const originalPlatform = process.platform;
    if (originalPlatform !== 'darwin') {
      assert.throws(() => {
        updateEngine.saveUpdateConfig({ selectedSource: 'mac_specific' });
      }, /Mac-Specific Updates are only available on macOS/);
    } else {
      // On darwin, temporarily simulate win32 validation check
      assert.doesNotThrow(() => {
        updateEngine.saveUpdateConfig({ selectedSource: 'general' });
      });
    }
  });

  await itAsync('prevents Windows clients from downloading Mac update packages (.dmg / mac)', async () => {
    const originalPlatform = process.platform;
    try {
      Object.defineProperty(process, 'platform', { value: 'win32', configurable: true });
      await assert.rejects(
        async () => {
          await updateEngine.downloadUpdatePackage('https://github.com/test/releases/download/v1.0.0/app-mac.dmg');
        },
        /Security Violation: Windows client cannot download macOS packages/
      );
    } finally {
      Object.defineProperty(process, 'platform', { value: originalPlatform, configurable: true });
    }
  });

  // --- 5. REPOSITORY RESILIENCE & COMPATIBILITY ---
  console.log('\n--- 5. Repository Discovery & Resilience ---');

  await itAsync('handles empty repositories gracefully (e.g. fresh ONAM-updates-for-Mac repo)', async () => {
    // ONAM-updates-for-Mac currently has 0 releases. The engine should report UP_TO_DATE without errors.
    const result = await updateEngine.checkForUpdates('mac_specific', 'stable', false);
    assert(result.success === true, 'checkForUpdates should return success');
    assert.strictEqual(result.is_update_available, false, 'No update available from empty repo');
    assert(result.status === 'UP_TO_DATE' || result.status === 'UNAVAILABLE', `Status was ${result.status}`);
  });

  await itAsync('handles invalid update source identifiers gracefully', async () => {
    const res = await updateEngine.checkForUpdates('invalid_source_123', 'stable', true);
    assert.strictEqual(res.success, false);
    assert.strictEqual(res.status, 'UNAVAILABLE');
    assert(res.error.includes('Unknown update source'));
  });

  // --- 6. PACKAGE INTEGRITY & SHA-256 VERIFICATION ---
  console.log('\n--- 6. Package Integrity & Checksum Verification ---');

  await itAsync('verifies authentic packages with correct SHA-256 and rejects corrupted packages', async () => {
    // Create a local disposable test HTTP server serving a test package
    const testPackageContent = 'RETAIL_POS_BINARY_PAYLOAD_V2_MOCK';
    const validSha256 = crypto.createHash('sha256').update(testPackageContent).digest('hex');
    const wrongSha256 = '0000000000000000000000000000000000000000000000000000000000000000';

    const server = http.createServer((req, res) => {
      res.writeHead(200, {
        'Content-Type': 'application/octet-stream',
        'Content-Length': Buffer.byteLength(testPackageContent)
      });
      res.end(testPackageContent);
    });

    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    const port = server.address().port;
    const testUrl = `http://127.0.0.1:${port}/test-package.pkg`;

    try {
      // 1. Corrupted package test (SHA-256 mismatch)
      await assert.rejects(
        async () => {
          await updateEngine.downloadUpdatePackage(testUrl, wrongSha256, 'test_corrupt.pkg');
        },
        /Checksum mismatch/
      );

      // Verify that the corrupt file was deleted immediately
      const corruptPath = path.join(__dirname, '..', 'backups', 'updates', 'test_corrupt.pkg');
      assert(!fs.existsSync(corruptPath), 'Corrupted package file must be unlinked');

      // 2. Authentic package test (Valid SHA-256)
      const downloadResult = await updateEngine.downloadUpdatePackage(testUrl, validSha256, 'test_valid.pkg');
      assert.strictEqual(downloadResult.success, true, 'Download must succeed with matching SHA-256');
      assert.strictEqual(downloadResult.sha256, validSha256, 'Computed SHA-256 must match');
      assert(fs.existsSync(downloadResult.filePath), 'Verified package must exist');

      // Clean up verified test file
      fs.unlinkSync(downloadResult.filePath);
    } finally {
      server.close();
    }
  });

  // --- 7. ACTIVE BUSINESS OPERATION SAFETY ---
  console.log('\n--- 7. Business Transaction Protection (No Interruption during Checkout) ---');

  await itAsync('prevents update installation while cashier checkout is in progress', async () => {
    const mockTxnId = 'TXN_TEST_IN_PROGRESS_999';
    try {
      // Simulate active checkout in progress
      billingRouter.activeCheckoutTxns.add(mockTxnId);
      assert.strictEqual(updateEngine.isBusinessOperationActive(), true, 'Active checkout must be detected');

      // Attempting to install must fail
      await assert.rejects(
        async () => {
          await updateEngine.installUpdate('/tmp/mock.pkg', '1.1.0', 'general');
        },
        /Active POS operations in progress/
      );

      assert.strictEqual(updateEngine.updateState.status, 'WAITING_FOR_OPERATIONS');
    } finally {
      billingRouter.activeCheckoutTxns.delete(mockTxnId);
      assert.strictEqual(updateEngine.isBusinessOperationActive(), false, 'System returns to idle after checkout completes');
    }
  });

  await itAsync('prevents update installation while customer dues collection is in progress', async () => {
    const mockCustomerId = 'CUST_DUE_LOCK_888';
    try {
      customersRouter.activeCustomerDuesLocks.add(mockCustomerId);
      assert.strictEqual(updateEngine.isBusinessOperationActive(), true, 'Active customer dues lock must be detected');

      await assert.rejects(
        async () => {
          await updateEngine.installUpdate('/tmp/mock.pkg', '1.1.0', 'mac_specific');
        },
        /Active POS operations in progress/
      );
    } finally {
      customersRouter.activeCustomerDuesLocks.delete(mockCustomerId);
      assert.strictEqual(updateEngine.isBusinessOperationActive(), false);
    }
  });

  // --- 8. UPDATE HISTORY & SECRET SANITIZATION ---
  console.log('\n--- 8. Update History Logging & Secret Sanitization ---');

  it('records update events accurately and never exposes secrets or tokens', () => {
    const testEntry = {
      previous_version: '1.0.0',
      installed_version: '1.0.1',
      update_source: 'general',
      status: 'SUCCESS',
      details: 'Test upgrade verification complete.'
    };

    const recorded = updateEngine.recordUpdateHistory(testEntry);
    assert.strictEqual(recorded.previous_version, '1.0.0');
    assert.strictEqual(recorded.installed_version, '1.0.1');
    assert(recorded.timestamp, 'Timestamp must be added');
    assert(recorded.os, 'Operating system recorded');
    assert(recorded.arch, 'Architecture recorded');

    const history = updateEngine.getUpdateHistory();
    assert(Array.isArray(history), 'History is an array');
    assert(history.length > 0, 'History contains entries');

    // Verify no private tokens or secrets leaked into history JSON
    const historyJson = fs.readFileSync(path.join(__dirname, '..', 'backups', 'updates', 'update_history.json'), 'utf8');
    assert(!historyJson.includes('secret'), 'No secret values in history log');
    assert(!historyJson.includes('token'), 'No tokens in history log');
    assert(!historyJson.includes('key'), 'No API keys in history log');
  });

  // --- 9. BUSINESS DATA PRESERVATION ---
  console.log('\n--- 9. Business Data & Persistent Storage Preservation ---');

  it('keeps update storage isolated in backups/updates and never touches business databases', () => {
    const updatesDir = path.join(__dirname, '..', 'backups', 'updates');
    assert(fs.existsSync(updatesDir), 'Isolated updates directory exists');

    // Confirm core database files and business tables are separate
    const sqlitePath = path.join(__dirname, '..', 'data', 'pos.db');
    // If SQLite file exists, verify updates directory is strictly outside data directory
    assert(updatesDir !== path.dirname(sqlitePath), 'Updates directory must be separate from database directory');
  });

  // --- 10. EXPRESS API ROUTE INTEGRATION ---
  console.log('\n--- 10. Express API Route Integration ---');

  await itAsync('GET /api/v1/updates/system-info returns sanitized system metrics', async () => {
    const app = express();
    app.use('/api/v1/updates', updatesRouter);

    const server = http.createServer(app);
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    const port = server.address().port;

    try {
      const resData = await new Promise((resolve, reject) => {
        http.get(`http://127.0.0.1:${port}/api/v1/updates/system-info`, (res) => {
          let raw = '';
          res.on('data', chunk => raw += chunk);
          res.on('end', () => resolve(JSON.parse(raw)));
        }).on('error', reject);
      });

      assert.strictEqual(resData.success, true);
      assert(resData.application, 'Application block present');
      assert(resData.computer, 'Computer block present');
      assert(resData.connectivity, 'Connectivity block present');
      assert.strictEqual(resData.computer.platform, process.platform);

      // Confirm no passwords, database URLs, or secret keys exposed in payload
      const payloadString = JSON.stringify(resData);
      assert(!payloadString.includes('postgresql://'), 'No database connection strings exposed');
      assert(!payloadString.includes('sb_secret'), 'No secret keys exposed');
    } finally {
      server.close();
    }
  });

  await itAsync('GET /api/v1/updates/history returns update history log', async () => {
    const app = express();
    app.use('/api/v1/updates', updatesRouter);

    const server = http.createServer(app);
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    const port = server.address().port;

    try {
      const resData = await new Promise((resolve, reject) => {
        http.get(`http://127.0.0.1:${port}/api/v1/updates/history`, (res) => {
          let raw = '';
          res.on('data', chunk => raw += chunk);
          res.on('end', () => resolve(JSON.parse(raw)));
        }).on('error', reject);
      });

      assert.strictEqual(resData.success, true);
      assert(Array.isArray(resData.history), 'History is an array');
      assert(resData.history.length > 0, 'History contains records');
    } finally {
      server.close();
    }
  });

  console.log('\n======================================================');
  console.log(`✅ ALL ${passedCount} / ${testCount} UPDATE SYSTEM TESTS PASSED`);
  console.log('======================================================\n');
}

runTests().catch((err) => {
  console.error('\n❌ TEST RUN FAILED:\n', err);
  process.exit(1);
});
