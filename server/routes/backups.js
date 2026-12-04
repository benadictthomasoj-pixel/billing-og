/**
 * ==============================================================================
 * ONAM Full Backup & Restore Express Router
 * File: server/routes/backups.js
 * Target: Windows 10 & 11 (64-bit) Desktop Application
 * ==============================================================================
 * Endpoints:
 * - GET  /api/v1/backups/list-full    - List all available full backup archives
 * - POST /api/v1/backups/create-full  - Create a 100% complete .onambackup file
 * - POST /api/v1/backups/validate     - Validate integrity and manifest of a backup file
 * - POST /api/v1/backups/restore-full - Execute atomic full-system restore with safety rollback
 * - GET  /api/v1/backups/download/:fn - Safely download a local backup file
 * - POST /api/v1/backups/upload       - Upload a .onambackup file for inspection and restore
 * - GET  /api/v1/backups/excel        - Legacy/alias export to Excel
 * - GET  /api/v1/backups/json         - Legacy/alias export to JSON
 * ==============================================================================
 */

const express = require('express');
const path = require('path');
const fs = require('fs');
const router = express.Router();

const { authenticateStaff, requireRole, ROLES } = require('../middleware/auth');
const dataPath = require('../dataPath');
const backupRestoreEngine = require('../services/backupRestoreEngine');
const { generateExcelReport, generateJsonDump, BACKUP_DIR } = require('../backupEngine');

// Strict Security: All backup & restore actions are restricted to ADMIN
router.use(authenticateStaff, requireRole([ROLES.ADMIN]));

/**
 * GET /api/v1/backups/list-full (alias: /list)
 * Returns the list of all full .onambackup files with metadata and completeness status.
 */
router.get(['/list-full', '/list'], (req, res) => {
  try {
    const backups = backupRestoreEngine.listFullBackups();
    const history = backupRestoreEngine.getBackupHistory ? backupRestoreEngine.getBackupHistory() : [];
    res.json({
      success: true,
      count: backups.length,
      backups,
      history
    });
  } catch (err) {
    console.error('[Backups Route] List error:', err);
    res.status(500).json({ success: false, message: 'Failed to list backup archives.' });
  }
});

/**
 * GET /api/v1/backups/history
 * Returns the operational history of created and restored backups.
 */
router.get('/history', (req, res) => {
  try {
    const history = backupRestoreEngine.getBackupHistory ? backupRestoreEngine.getBackupHistory() : [];
    res.json({
      success: true,
      count: history.length,
      history
    });
  } catch (err) {
    console.error('[Backups Route] History error:', err);
    res.status(500).json({ success: false, message: 'Failed to retrieve backup history.' });
  }
});

/**
 * POST /api/v1/backups/create-full (alias: /create)
 * Creates a complete portable .onambackup file containing all tables and files.
 */
router.post(['/create-full', '/create'], async (req, res) => {
  try {
    const { destinationPath, destinationDir, filename, password } = req.body || {};

    const options = {
      destinationPath: destinationPath || null,
      destinationDir: destinationDir || null,
      filename: filename || null,
      password: (password && typeof password === 'string' && password.trim().length > 0) ? password.trim() : null,
      user: req.user
    };

    const result = await backupRestoreEngine.createFullBackup(options);

    res.status(201).json({
      success: true,
      message: 'Full system backup created successfully.',
      backup: result
    });
  } catch (err) {
    console.error('[Backups Route] Create backup error:', err);
    res.status(500).json({
      success: false,
      message: `Failed to create full backup: ${err.message}`
    });
  }
});

/**
 * POST /api/v1/backups/validate
 * Validates the checksums, magic header, and manifest of a target backup file.
 */
router.post('/validate', (req, res) => {
  try {
    const { filePath, filename, password } = req.body || {};

    let targetPath = filePath;
    if (!targetPath && filename) {
      targetPath = path.join(dataPath.getBackupDir(), path.basename(filename));
    }

    if (!targetPath) {
      return res.status(400).json({
        success: false,
        message: 'A valid filePath or filename is required for validation.'
      });
    }

    const validation = backupRestoreEngine.validateBackupFile(targetPath, password || null);

    res.json({
      success: true,
      valid: true,
      filename: validation.filename,
      size_formatted: validation.size_formatted,
      summary: validation.summary,
      manifest: validation.manifest,
      verification: validation.verification
    });
  } catch (err) {
    console.warn('[Backups Route] Validate warning:', err.message);
    if (err.code === 'PASSWORD_REQUIRED') {
      return res.status(400).json({
        success: false,
        code: 'PASSWORD_REQUIRED',
        message: 'This backup is password-protected. Please enter the decryption password.'
      });
    }
    if (err.code === 'INVALID_PASSWORD') {
      return res.status(401).json({
        success: false,
        code: 'INVALID_PASSWORD',
        message: 'Incorrect password or corrupted ciphertext.'
      });
    }
    res.status(400).json({
      success: false,
      code: 'VALIDATION_FAILED',
      message: err.message
    });
  }
});

/**
 * POST /api/v1/backups/restore-full (alias: /restore)
 * Executes atomic restoration with a pre-restore safety snapshot and automatic rollback.
 */
router.post(['/restore-full', '/restore'], async (req, res) => {
  try {
    const { filePath, filename, password, confirmPhrase } = req.body || {};

    let targetPath = filePath;
    if (!targetPath && filename) {
      targetPath = path.join(dataPath.getBackupDir(), path.basename(filename));
    }

    if (!targetPath) {
      return res.status(400).json({
        success: false,
        message: 'A valid filePath or filename is required for restoration.'
      });
    }

    const result = await backupRestoreEngine.restoreFullBackup(targetPath, {
      password: password || null,
      confirmPhrase: confirmPhrase || null,
      user: req.user
    });

    res.json({
      success: true,
      message: 'Full system restoration completed successfully.',
      restore: result
    });
  } catch (err) {
    console.error('[Backups Route] Restoration failed:', err);
    if (err.code === 'CONFIRMATION_REQUIRED') {
      return res.status(400).json({
        success: false,
        code: 'CONFIRMATION_REQUIRED',
        message: 'Explicit confirmation required. Please type RESTORE BACKUP to confirm.'
      });
    }
    if (err.code === 'PASSWORD_REQUIRED') {
      return res.status(400).json({
        success: false,
        code: 'PASSWORD_REQUIRED',
        message: 'Password required to restore encrypted backup.'
      });
    }
    if (err.code === 'INVALID_PASSWORD') {
      return res.status(401).json({
        success: false,
        code: 'INVALID_PASSWORD',
        message: 'Incorrect password provided for encrypted backup.'
      });
    }
    res.status(500).json({
      success: false,
      message: `Restoration failed: ${err.message}. If database was modified, state was rolled back.`
    });
  }
});

/**
 * POST /api/v1/backups/upload
 * Handles base64 upload of .onambackup file from browser environment.
 */
router.post('/upload', express.json({ limit: '100mb' }), (req, res) => {
  try {
    const { filename, fileBase64, password } = req.body || {};

    if (!fileBase64) {
      return res.status(400).json({ success: false, message: 'fileBase64 data is required.' });
    }

    const cleanFilename = path.basename(filename || `uploaded_backup_${Date.now()}.onambackup`);
    if (!cleanFilename.toLowerCase().endsWith('.onambackup')) {
      return res.status(400).json({
        success: false,
        code: 'INVALID_FILE_EXTENSION',
        message: 'Invalid backup format. Only verified .onambackup archives created by ONAM are accepted. Arbitrary ZIP, SQL, or JSON files cannot be restored.'
      });
    }

    const buffer = Buffer.from(fileBase64, 'base64');
    if (buffer.length < 8 || buffer.subarray(0, 8).toString('ascii') !== backupRestoreEngine.MAGIC_HEADER) {
      return res.status(400).json({
        success: false,
        code: 'INVALID_BACKUP_FORMAT',
        message: 'Invalid backup format. File does not contain ONAMBKP1 magic header. Arbitrary ZIP, SQL, or JSON files are not permitted.'
      });
    }

    const backupDir = dataPath.getBackupDir();
    if (!fs.existsSync(backupDir)) fs.mkdirSync(backupDir, { recursive: true });

    const targetPath = path.join(backupDir, cleanFilename);
    fs.writeFileSync(targetPath, buffer);

    // Validate the uploaded file
    const validation = backupRestoreEngine.validateBackupFile(targetPath, password || null);

    res.json({
      success: true,
      message: 'Backup uploaded and validated successfully.',
      filePath: targetPath,
      filename: cleanFilename,
      validation: {
        filename: validation.filename,
        size_bytes: validation.size_bytes,
        size_formatted: validation.size_formatted,
        summary: validation.summary,
        manifest: validation.manifest,
        verification: validation.verification
      }
    });
  } catch (err) {
    console.error('[Backups Route] Upload error:', err);
    if (err.code === 'PASSWORD_REQUIRED') {
      return res.status(400).json({
        success: false,
        code: 'PASSWORD_REQUIRED',
        message: 'Backup uploaded, but requires a password to inspect.'
      });
    }
    res.status(400).json({
      success: false,
      code: err.code || 'VALIDATION_FAILED',
      message: `Failed to process uploaded backup: ${err.message}`
    });
  }
});

/**
 * GET /api/v1/backups/download/:filename
 * Securely streams backup file with path traversal check.
 */
router.get('/download/:filename', (req, res) => {
  try {
    const rawParam = req.params.filename;
    if (!rawParam || typeof rawParam !== 'string') {
      return res.status(400).json({ success: false, message: 'Filename parameter is required.' });
    }

    if (rawParam.includes('..') || rawParam.includes('/') || rawParam.includes('\\')) {
      return res.status(400).json({ success: false, message: 'Invalid filename: directory traversal detected.' });
    }

    const filename = path.basename(rawParam);
    if (!/^[a-zA-Z0-9_\-\.]+\.(onambackup|xlsx|json|sqlite|db|csv|gz|zip)$/i.test(filename)) {
      return res.status(400).json({ success: false, message: 'Invalid or unsupported backup file format.' });
    }

    const backupDir = dataPath.getBackupDir();
    const resolvedBackupDir = path.resolve(backupDir);
    const resolvedPath = path.resolve(backupDir, filename);

    if (!resolvedPath.startsWith(resolvedBackupDir + path.sep)) {
      return res.status(403).json({ success: false, message: 'Access denied: path escapes authorized backup directory.' });
    }

    if (!fs.existsSync(resolvedPath)) {
      return res.status(404).json({ success: false, message: 'Backup file not found.' });
    }

    res.download(resolvedPath, filename);
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

/**
 * Legacy/Alias compatibility endpoints:
 * GET /api/v1/backups/excel
 * GET /api/v1/backups/json
 */
router.get('/excel', async (req, res) => {
  try {
    const excelResult = await generateExcelReport();
    res.download(excelResult.filepath, excelResult.filename);
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
});

router.get('/json', async (req, res) => {
  try {
    const jsonResult = await generateJsonDump();
    res.download(jsonResult.filepath, jsonResult.filename);
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
});

module.exports = router;

