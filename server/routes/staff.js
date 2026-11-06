/**
 * Staff Management Router (Admin Only)
 *
 * Implements administrative controls for:
 * - Listing all staff members.
 * - Creating individual staff accounts with unique credentials.
 * - Modifying details and role assignments.
 * - Activating/deactivating staff members.
 * - Resetting staff PINs.
 * - Reviewing staff activity audits.
 */

const express = require('express');
const router = express.Router();
const db = require('../db');
const { authenticateStaff, requireRole, ROLES } = require('../middleware/auth');
const staffService = require('../services/staffService');

// All staff management routes are strictly restricted to Store Administrator
router.use(authenticateStaff, requireRole([ROLES.ADMIN]));

// GET /api/v1/staff - List all staff accounts
router.get('/', async (req, res) => {
  try {
    const list = await staffService.listStaffUsers();
    res.json({
      success: true,
      count: list.length,
      data: list
    });
  } catch (err) {
    console.error('List Staff Error:', err.message);
    res.status(500).json({ success: false, message: 'Failed to retrieve staff list.' });
  }
});

// POST /api/v1/staff - Create new staff account
router.post('/', async (req, res) => {
  try {
    const name = req.body.name || req.body.full_name;
    const pin = req.body.pin || req.body.initial_pin;
    const username = req.body.username || (name ? name.toLowerCase().replace(/\s+/g, '_') : '');
    const role = req.body.role;

    const newStaff = await staffService.createStaffUser({ username, name, role, pin });
    res.status(201).json({
      success: true,
      message: 'Staff account created successfully.',
      staff: newStaff,
      data: newStaff
    });
  } catch (err) {
    console.error('Create Staff Error:', err.message);
    res.status(err.status || 400).json({ success: false, message: err.message });
  }
});

// PUT /api/v1/staff/:id - Update staff account details or status
router.put('/:id', async (req, res) => {
  try {
    const updated = await staffService.updateStaffUser(req.params.id, req.body);
    res.json({
      success: true,
      message: 'Staff account updated successfully.',
      data: updated
    });
  } catch (err) {
    console.error('Update Staff Error:', err.message);
    res.status(err.status || 400).json({ success: false, message: err.message });
  }
});

// POST /api/v1/staff/:id/reset-pin - Reset staff PIN
router.post('/:id/reset-pin', async (req, res) => {
  try {
    const { new_pin, pin } = req.body;
    await staffService.resetStaffPin(req.params.id, new_pin || pin);
    res.json({
      success: true,
      message: 'Staff PIN reset successfully.'
    });
  } catch (err) {
    console.error('Reset PIN Error:', err.message);
    res.status(err.status || 400).json({ success: false, message: err.message });
  }
});

// GET /api/v1/staff/:id/activity - View staff activity summary
router.get('/:id/activity', async (req, res) => {
  try {
    const activity = await staffService.getStaffActivity(req.params.id, db);
    res.json({
      success: true,
      data: activity
    });
  } catch (err) {
    console.error('Staff Activity Error:', err.message);
    res.status(err.status || 400).json({ success: false, message: err.message });
  }
});

module.exports = router;
