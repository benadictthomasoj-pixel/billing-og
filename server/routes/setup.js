const express = require('express');
const router = express.Router();
const fs = require('fs');
const path = require('path');
const { authenticateStaff, requireRole, ROLES } = require('../middleware/auth');
const { getConfigPath } = require('../dataPath');

const CONFIG_PATH = getConfigPath();

// Helper to read config
function readConfig() {
  try {
    if (fs.existsSync(CONFIG_PATH)) {
      const data = fs.readFileSync(CONFIG_PATH, 'utf8');
      return JSON.parse(data);
    }
  } catch (e) {
    console.error('Error reading config.json:', e.message);
  }
  return null;
}

// Middleware: Allow unauthenticated initial setup if config does not exist,
// but strictly require ADMIN authorization once setup is complete.
function authorizeSetupSave(req, res, next) {
  const config = readConfig();
  if (config && config.isSetupComplete) {
    return authenticateStaff(req, res, () => {
      requireRole([ROLES.ADMIN])(req, res, next);
    });
  }
  next();
}

// GET /api/setup/status or /api/v1/setup/status
router.get('/status', (req, res) => {
  const config = readConfig();
  const isSetupComplete = !!(config && config.isSetupComplete);
  return res.json({
    success: true,
    isSetupComplete,
    config: config ? {
      shopName: config.shopName || '',
      ownerName: config.ownerName || '',
      phoneNumber: config.phoneNumber || '',
      address: config.address || '',
      gstin: config.gstin || ''
    } : null
  });
});

// POST /api/setup/save or /api/v1/setup/save
router.post('/save', authorizeSetupSave, (req, res) => {
  try {
    const { shopName, ownerName, phoneNumber, address, gstin } = req.body;
    
    if (!shopName || !ownerName || !phoneNumber) {
      return res.status(400).json({
        success: false,
        error: 'Shop Name, Owner Name, and Phone Number are required.'
      });
    }

    const existingConfig = readConfig() || {};
    const updatedConfig = {
      ...existingConfig,
      shopName: String(shopName).trim(),
      ownerName: String(ownerName).trim(),
      phoneNumber: String(phoneNumber).trim(),
      address: address ? String(address).trim() : '',
      gstin: gstin ? String(gstin).trim() : '',
      isSetupComplete: true,
      updatedAt: new Date().toISOString()
    };

    fs.writeFileSync(CONFIG_PATH, JSON.stringify(updatedConfig, null, 2), 'utf8');
    console.log('✅ [SETUP] Shop settings configured successfully:', updatedConfig.shopName);

    return res.json({
      success: true,
      message: 'Shop settings saved successfully.',
      config: updatedConfig
    });
  } catch (err) {
    console.error('❌ [SETUP ERROR]:', err);
    return res.status(500).json({ success: false, error: err.message });
  }
});

function getDefaultBillDesign(config = {}) {
  return {
    // Section A — Business Information
    shop_name: config.shopName || 'ONAM RETAIL MART',
    shop_address: config.address || '123 Main Commercial Street, Metro City',
    contact_number: config.phoneNumber || '9876500000',
    gstin_number: config.gstin || '29ABCDE1234F1Z5',
    show_logo: true,
    footer_text: 'Thank you for shopping with us! Visit again.',

    // Section B — Bill Layout
    bill_format: 'thermal_80', // 'thermal_58', 'thermal_80', 'a4'
    layout_style: 'standard', // 'compact', 'standard', 'detailed'
    show_store_info: true,
    show_gst_breakdown: true,
    show_hsn: true,
    show_item_description: true,
    show_line_calc: true,
    show_cashier_terminal: true,
    show_customer_info: true,

    // Section C — Payment Details
    show_payment_method: true,
    show_amount_received: true,
    show_balance_due: true,
    show_payment_status: true,
    show_invoice_datetime: true,
    show_wallet_deduction: true,

    // Section D — Appearance
    font_size: 'medium', // 'small', 'medium', 'large'
    text_alignment: 'mixed', // 'left', 'center', 'mixed'
    header_style: 'bold', // 'simple', 'bold', 'centered'
    show_decorations: true
  };
}

function sanitizeBillDesign(input = {}, existingConfig = {}) {
  const defaults = getDefaultBillDesign(existingConfig);
  const validFormats = ['thermal_58', 'thermal_80', 'a4'];
  const validStyles = ['compact', 'standard', 'detailed'];
  const validFontSizes = ['small', 'medium', 'large'];
  const validAlignments = ['left', 'center', 'mixed'];
  const validHeaderStyles = ['simple', 'bold', 'centered'];

  const toBool = (val, def) => (typeof val === 'boolean' ? val : (typeof val === 'string' ? val === 'true' || val === '1' || val === 'on' : def));
  const toStr = (val, def) => (typeof val === 'string' ? val.trim() : def);

  return {
    // Section A
    shop_name: toStr(input.shop_name, defaults.shop_name),
    shop_address: toStr(input.shop_address, defaults.shop_address),
    contact_number: toStr(input.contact_number, defaults.contact_number),
    gstin_number: toStr(input.gstin_number, defaults.gstin_number),
    show_logo: toBool(input.show_logo, defaults.show_logo),
    footer_text: toStr(input.footer_text, defaults.footer_text),

    // Section B
    bill_format: validFormats.includes(input.bill_format) ? input.bill_format : defaults.bill_format,
    layout_style: validStyles.includes(input.layout_style) ? input.layout_style : defaults.layout_style,
    show_store_info: toBool(input.show_store_info, defaults.show_store_info),
    show_gst_breakdown: toBool(input.show_gst_breakdown, defaults.show_gst_breakdown),
    show_hsn: toBool(input.show_hsn, defaults.show_hsn),
    show_item_description: toBool(input.show_item_description, defaults.show_item_description),
    show_line_calc: toBool(input.show_line_calc, defaults.show_line_calc),
    show_cashier_terminal: toBool(input.show_cashier_terminal, defaults.show_cashier_terminal),
    show_customer_info: toBool(input.show_customer_info, defaults.show_customer_info),

    // Section C
    show_payment_method: toBool(input.show_payment_method, defaults.show_payment_method),
    show_amount_received: toBool(input.show_amount_received, defaults.show_amount_received),
    show_balance_due: toBool(input.show_balance_due, defaults.show_balance_due),
    show_payment_status: toBool(input.show_payment_status, defaults.show_payment_status),
    show_invoice_datetime: toBool(input.show_invoice_datetime, defaults.show_invoice_datetime),
    show_wallet_deduction: toBool(input.show_wallet_deduction, defaults.show_wallet_deduction),

    // Section D
    font_size: validFontSizes.includes(input.font_size) ? input.font_size : defaults.font_size,
    text_alignment: validAlignments.includes(input.text_alignment) ? input.text_alignment : defaults.text_alignment,
    header_style: validHeaderStyles.includes(input.header_style) ? input.header_style : defaults.header_style,
    show_decorations: toBool(input.show_decorations, defaults.show_decorations),
    updatedAt: new Date().toISOString()
  };
}

// GET /api/setup/bill-design or /api/v1/setup/bill-design
router.get('/bill-design', authenticateStaff, requireRole([ROLES.CASHIER, ROLES.STORE_MANAGER, ROLES.ADMIN]), (req, res) => {
  try {
    const config = readConfig() || {};
    const design = config.billDesign || getDefaultBillDesign(config);
    return res.json({
      success: true,
      design
    });
  } catch (err) {
    console.error('Error fetching bill design:', err);
    return res.status(500).json({ success: false, error: err.message });
  }
});

// POST /api/setup/bill-design or /api/v1/setup/bill-design
router.post('/bill-design', authenticateStaff, requireRole([ROLES.STORE_MANAGER, ROLES.ADMIN]), (req, res) => {
  try {
    const existingConfig = readConfig() || {};
    const sanitized = sanitizeBillDesign(req.body, existingConfig);
    const updatedConfig = {
      ...existingConfig,
      billDesign: sanitized,
      updatedAt: new Date().toISOString()
    };

    fs.writeFileSync(CONFIG_PATH, JSON.stringify(updatedConfig, null, 2), 'utf8');
    console.log('✅ [SETUP] Bill design settings updated successfully');

    return res.json({
      success: true,
      message: 'Bill design preferences saved successfully.',
      design: sanitized
    });
  } catch (err) {
    console.error('Error saving bill design:', err);
    return res.status(500).json({ success: false, error: err.message });
  }
});

// POST /api/setup/bill-design/reset or /api/v1/setup/bill-design/reset
router.post('/bill-design/reset', authenticateStaff, requireRole([ROLES.STORE_MANAGER, ROLES.ADMIN]), (req, res) => {
  try {
    const existingConfig = readConfig() || {};
    const defaultDesign = getDefaultBillDesign(existingConfig);
    const updatedConfig = {
      ...existingConfig,
      billDesign: defaultDesign,
      updatedAt: new Date().toISOString()
    };

    fs.writeFileSync(CONFIG_PATH, JSON.stringify(updatedConfig, null, 2), 'utf8');
    console.log('✅ [SETUP] Bill design reset to defaults');

    return res.json({
      success: true,
      message: 'Bill design reset to default successfully.',
      design: defaultDesign
    });
  } catch (err) {
    console.error('Error resetting bill design:', err);
    return res.status(500).json({ success: false, error: err.message });
  }
});

// Customise Feature Flag Endpoints
const { getCustomiseSettings, updateCustomiseSettings } = require('../featureFlags');

// GET /api/setup/customise or /api/v1/setup/customise
router.get('/customise', (req, res) => {
  try {
    const settings = getCustomiseSettings();
    return res.json({ success: true, settings });
  } catch (err) {
    return res.status(500).json({ success: false, error: err.message });
  }
});

// POST /api/setup/customise or /api/v1/setup/customise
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

module.exports = router;
module.exports.getDefaultBillDesign = getDefaultBillDesign;
module.exports.sanitizeBillDesign = sanitizeBillDesign;

