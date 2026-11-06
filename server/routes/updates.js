const express = require('express');
const router = express.Router();
const fs = require('fs');
const path = require('path');
const db = require('../db');
const updateEngine = require('../updateEngine');
const supervisorEngine = require('../supervisor/supervisorEngine');
const { authenticateStaff, requireRole, ROLES } = require('../middleware/auth');

// GET /api/v1/updates/system-info - Comprehensive dynamic system information
router.get('/system-info', async (req, res) => {
  try {
    const info = await updateEngine.getSystemInfo(db);
    res.json({
      success: true,
      ...info
    });
  } catch (err) {
    console.error('System info error:', err);
    res.status(500).json({ success: false, error: err.message, message: 'Failed to retrieve system information.' });
  }
});

// GET /api/v1/updates/check - Check for updates from configured or specified source
router.get('/check', async (req, res) => {
  try {
    const { source, channel, force } = req.query;
    const forceRefresh = force === 'true' || force === '1';

    const result = await updateEngine.checkForUpdates({
      source,
      channel,
      forceRefresh
    });

    res.json(result);
  } catch (err) {
    console.error('Update check error:', err);
    res.status(500).json({
      success: false,
      status: 'FAILED',
      error: err.message,
      message: 'Failed to complete update check.'
    });
  }
});

// POST /api/v1/updates/config - Update update channel and source preferences
router.post('/config', authenticateStaff, requireRole([ROLES.STORE_MANAGER, ROLES.ADMIN]), (req, res) => {
  try {
    const { selectedSource, channel, autoCheckOnStartup } = req.body;
    const saved = updateEngine.saveUpdateConfig({
      ...(selectedSource ? { selectedSource } : {}),
      ...(channel ? { channel } : {}),
      ...(autoCheckOnStartup !== undefined ? { autoCheckOnStartup: Boolean(autoCheckOnStartup) } : {})
    });
    res.json({
      success: true,
      message: 'Update preferences saved successfully.',
      config: saved
    });
  } catch (err) {
    res.status(400).json({
      success: false,
      error: err.message,
      message: err.message
    });
  }
});

// GET /api/v1/updates/history - Retrieve local update history
router.get('/history', (req, res) => {
  try {
    const history = updateEngine.getUpdateHistory();
    res.json({
      success: true,
      history
    });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message, message: 'Failed to retrieve update history.' });
  }
});

// GET /api/v1/updates/journal - Retrieve persistent update journal status
router.get('/journal', (req, res) => {
  try {
    const journal = updateEngine.getUpdateJournal ? updateEngine.getUpdateJournal() : null;
    res.json({
      success: true,
      journal
    });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message, message: 'Failed to retrieve update journal.' });
  }
});

// POST /api/v1/updates/download - Download update package with progress and SHA-256 verification
router.post('/download', authenticateStaff, requireRole([ROLES.STORE_MANAGER, ROLES.ADMIN]), async (req, res) => {
  try {
    const { asset_url, expected_sha256, filename } = req.body;

    if (!asset_url) {
      return res.status(400).json({ success: false, message: 'Asset URL is required.' });
    }

    // Check active operations
    if (updateEngine.isBusinessOperationActive()) {
      return res.status(409).json({
        success: false,
        status: 'WAITING_FOR_OPERATIONS',
        message: 'Active cashier checkout transactions are in progress. Update download deferred.'
      });
    }

    const downloadRes = await updateEngine.downloadUpdatePackage(asset_url, expected_sha256, filename);
    res.json({
      success: true,
      ...downloadRes
    });
  } catch (err) {
    console.error('Download error:', err);
    res.status(500).json({
      success: false,
      status: 'FAILED',
      error: err.message,
      message: err.message
    });
  }
});

// POST /api/v1/updates/install - Initiate installation with active transaction safety and supervisor workflow
router.post('/install', authenticateStaff, requireRole([ROLES.STORE_MANAGER, ROLES.ADMIN]), async (req, res) => {
  try {
    const { package_path, target_version, source, manifest_url, signature_url, manifest, signature } = req.body;

    // Check active transactions
    if (updateEngine.isBusinessOperationActive()) {
      return res.status(409).json({
        success: false,
        status: 'WAITING_FOR_OPERATIONS',
        message: 'Active checkout or Khata transactions are in progress. Installation paused to protect business data.'
      });
    }

    // 1. If remote or pre-fetched signed manifest is provided, execute full supervisor evolution workflow
    if ((manifest_url && signature_url) || (manifest && signature)) {
      const supervisorRes = await supervisorEngine.applyReleaseWorkflow({
        targetVersion: target_version,
        source: source || 'general',
        manifestUrl: manifest_url,
        signatureUrl: signature_url,
        manifest,
        signature,
        packagePath: package_path
      });
      return res.json(supervisorRes);
    }

    // 2. If a local package path was downloaded, check for adjacent signature & manifest files
    if (package_path && fs.existsSync(package_path)) {
      const adjacentSig = `${package_path}.sig`;
      const adjacentManifest = path.join(path.dirname(package_path), 'manifest.json');
      if (fs.existsSync(adjacentSig) && fs.existsSync(adjacentManifest)) {
        const manifestObj = JSON.parse(fs.readFileSync(adjacentManifest, 'utf8'));
        const sigHex = fs.readFileSync(adjacentSig, 'utf8').trim();
        const supervisorRes = await supervisorEngine.applyReleaseWorkflow({
          targetVersion: target_version || manifestObj.version,
          source: source || 'general',
          manifest: manifestObj,
          signature: sigHex,
          packagePath: package_path
        });
        return res.json(supervisorRes);
      }
    }

    // 3. Fallback: If caller does not supply signed manifest, reject unsigned release safely
    return res.status(400).json({
      success: false,
      status: 'UNSIGNED_RELEASE_REJECTED',
      error: 'SECURITY_ERROR: Release cannot be installed because it is not cryptographically signed. Paired manifest.json and manifest.sig are strictly required.',
      message: 'SECURITY_ERROR: Release cannot be installed because it is not cryptographically signed. Paired manifest.json and manifest.sig are strictly required.'
    });
  } catch (err) {
    console.error('Installation error:', err);
    res.status(500).json({
      success: false,
      status: 'FAILED',
      error: err.message,
      message: err.message
    });
  }
});

// POST /api/v1/updates/restart - Gracefully restarts the backend server into the activated runtime
router.post('/restart', authenticateStaff, requireRole([ROLES.STORE_MANAGER, ROLES.ADMIN]), async (req, res) => {
  try {
    if (updateEngine.isBusinessOperationActive()) {
      return res.status(409).json({
        success: false,
        status: 'WAITING_FOR_OPERATIONS',
        message: 'Active checkout or Khata transactions are in progress. Restart deferred.'
      });
    }

    res.json({
      success: true,
      status: 'RESTARTING',
      message: 'Server restart scheduled. The application will reconnect in a few seconds.'
    });

    // Allow HTTP response to flush before triggering process restart (code 42)
    setTimeout(() => {
      console.log('[Updates API] Controlled restart requested by cashier/manager. Exiting with code 42...');
      if (process.platform === 'win32' && typeof updateEngine.launchWindowsUpdateAndRestart === 'function') {
        try {
          updateEngine.launchWindowsUpdateAndRestart();
        } catch (e) {
          console.error('[Updates API] Notice launching Windows update runner:', e.message);
        }
      }
      process.exit(42);
    }, 500);
  } catch (err) {
    console.error('Restart endpoint error:', err);
    res.status(500).json({
      success: false,
      error: err.message,
      message: 'Failed to trigger application restart.'
    });
  }
});

module.exports = router;
