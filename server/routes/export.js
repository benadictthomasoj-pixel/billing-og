const express = require('express');
const path = require('path');
const fs = require('fs');
const router = express.Router();
const { BACKUP_DIR, generateJsonDump, generateExcelReport, listBackups } = require('../backupEngine');
const { authenticateStaff, requireRole, ROLES } = require('../middleware/auth');

// CRITICAL SECURITY CONTROL:
// All export and backup endpoints require authenticated staff with ADMINISTRATOR role.
router.use(authenticateStaff, requireRole([ROLES.ADMIN]));

// GET /api/v1/export - Trigger manual full export (Excel + JSON)
router.get('/', async (req, res) => {
  try {
    const jsonResult = await generateJsonDump();
    const excelResult = await generateExcelReport();

    res.json({
      success: true,
      message: 'Database snapshot and Excel accounting report generated successfully.',
      timestamp: new Date().toISOString(),
      backup_folder: BACKUP_DIR,
      files: {
        excel: {
          filename: excelResult.filename,
          filepath: excelResult.filepath,
          size_bytes: excelResult.sizeBytes,
          download_url: `/api/v1/export/download/${encodeURIComponent(excelResult.filename)}`
        },
        json: {
          filename: jsonResult.filename,
          filepath: jsonResult.filepath,
          size_bytes: jsonResult.sizeBytes,
          counts: jsonResult.counts,
          download_url: `/api/v1/export/download/${encodeURIComponent(jsonResult.filename)}`
        }
      }
    });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
});

// GET /api/v1/export/excel - Direct generate & stream download of Excel workbook
router.get('/excel', async (req, res) => {
  try {
    const excelResult = await generateExcelReport();
    res.download(excelResult.filepath, excelResult.filename);
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
});

// GET /api/v1/export/json - Direct generate & stream download of JSON dump
router.get('/json', async (req, res) => {
  try {
    const jsonResult = await generateJsonDump();
    res.download(jsonResult.filepath, jsonResult.filename);
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
});

// GET /api/v1/export/download/:filename - Download existing backup file with path traversal guard
router.get('/download/:filename', (req, res) => {
  try {
    const rawParam = req.params.filename;
    if (!rawParam || typeof rawParam !== 'string') {
      return res.status(400).json({ success: false, message: 'Filename parameter is required.' });
    }

    // Path traversal guard: reject any traversal tokens or path separators
    if (rawParam.includes('..') || rawParam.includes('/') || rawParam.includes('\\')) {
      return res.status(400).json({ success: false, message: 'Invalid filename: directory traversal detected.' });
    }

    const filename = path.basename(rawParam);

    // Whitelist allowed backup file formats
    if (!/^[a-zA-Z0-9_\-\.]+\.(xlsx|json|sqlite|db|csv|gz|zip|onambackup)$/i.test(filename)) {
      return res.status(400).json({ success: false, message: 'Invalid or unsupported backup file format.' });
    }

    const resolvedBackupDir = path.resolve(BACKUP_DIR);
    const resolvedPath = path.resolve(BACKUP_DIR, filename);

    // Strict containment verification: path must be strictly within BACKUP_DIR
    if (!resolvedPath.startsWith(resolvedBackupDir + path.sep)) {
      return res.status(403).json({ success: false, message: 'Access denied: path escapes authorized backup directory.' });
    }

    if (!fs.existsSync(resolvedPath)) {
      return res.status(404).json({ success: false, message: 'Backup file not found.' });
    }

    res.download(resolvedPath, filename);
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
});

// GET /api/v1/backups - List all backups
router.get('/list', (req, res) => {
  try {
    const backups = listBackups();
    res.json({ success: true, count: backups.length, backup_dir: BACKUP_DIR, backups });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
});

module.exports = router;
