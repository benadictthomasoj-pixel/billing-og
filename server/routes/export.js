const express = require('express');
const path = require('path');
const fs = require('fs');
const router = express.Router();
const { BACKUP_DIR, generateJsonDump, generateExcelReport, listBackups } = require('../backupEngine');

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

// GET /api/v1/export/download/:filename - Download existing backup file
router.get('/download/:filename', (req, res) => {
  try {
    const filename = path.basename(req.params.filename);
    const filepath = path.join(BACKUP_DIR, filename);

    if (!fs.existsSync(filepath)) {
      return res.status(404).json({ success: false, message: 'Backup file not found' });
    }

    res.download(filepath, filename);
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
