const express = require('express');
const router = express.Router();
const { authenticateStaff, requireRole, ROLES } = require('../middleware/auth');
const {
  getCustomiseSettings,
  updateCustomiseSettings,
  getLogsDir
} = require('../featureFlags');
const fs = require('fs');
const path = require('path');

/**
 * GET /api/v1/settings/customise or /api/settings/customise
 * Returns the current Customise feature settings (authoritative source of truth).
 */
router.get('/customise', (req, res) => {
  try {
    const settings = getCustomiseSettings();
    return res.json({
      success: true,
      settings
    });
  } catch (err) {
    console.error('Error fetching customise settings:', err);
    return res.status(500).json({
      success: false,
      error: 'INTERNAL_ERROR',
      message: 'Failed to retrieve customise settings.'
    });
  }
});

/**
 * POST /api/v1/settings/customise or /api/settings/customise
 * Updates the Customise feature settings.
 * Strictly restricted to ADMIN role.
 */
router.post('/customise', authenticateStaff, requireRole([ROLES.ADMIN]), async (req, res) => {
  try {
    const { MLM_FEATURE_ENABLED, CUSTOMER_NETWORK_ENABLED } = req.body;
    const updated = await updateCustomiseSettings(
      { MLM_FEATURE_ENABLED, CUSTOMER_NETWORK_ENABLED },
      req.user
    );

    return res.json({
      success: true,
      message: 'Customise feature settings updated successfully.',
      settings: updated
    });
  } catch (err) {
    console.error('Error updating customise settings:', err.message);
    const statusCode = err.status || (err.code === 'DEPENDENCY_ERROR' ? 400 : 500);
    return res.status(statusCode).json({
      success: false,
      code: err.code || 'UPDATE_FAILED',
      error: err.message,
      message: err.message,
      requiresCustomerNetwork: Boolean(err.requiresCustomerNetwork),
      requiresMlmDisableFirst: Boolean(err.requiresMlmDisableFirst)
    });
  }
});

/**
 * GET /api/v1/settings/customise/audit
 * Returns audit log of customise setting changes (Admin only).
 */
router.get('/customise/audit', authenticateStaff, requireRole([ROLES.ADMIN]), (req, res) => {
  try {
    const { getLogsDir } = require('../dataPath');
    const auditPath = path.join(getLogsDir(), 'customise_audit.log');
    if (!fs.existsSync(auditPath)) {
      return res.json({ success: true, logs: [] });
    }

    const lines = fs.readFileSync(auditPath, 'utf8')
      .split('\n')
      .map(l => l.trim())
      .filter(Boolean)
      .map(l => {
        try { return JSON.parse(l); } catch (_) { return null; }
      })
      .filter(Boolean);

    return res.json({
      success: true,
      logs: lines.slice(-100).reverse()
    });
  } catch (err) {
    return res.status(500).json({ success: false, error: err.message });
  }
});

module.exports = router;

