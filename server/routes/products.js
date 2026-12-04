const express = require('express');
const router = express.Router();
const db = require('../db');
const { authenticateStaff, requireRole, ROLES } = require('../middleware/auth');
const stockMovementService = require('../services/stockMovementService');
const productAuditService = require('../services/productAuditService');
const { verifyAdminPassword } = require('./auth');

// Helper to validate positive integer product IDs
function parseProductId(id) {
  const parsed = parseInt(id, 10);
  if (!parsed || isNaN(parsed) || parsed <= 0) return null;
  return parsed;
}

// GET /api/products/search or /api/v1/products/search - live product search
router.get('/search', authenticateStaff, requireRole([ROLES.CASHIER, ROLES.STORE_MANAGER, ROLES.ADMIN]), async (req, res) => {
  try {
    const { q } = req.query;
    if (!q || !q.trim()) {
      return res.json([]);
    }
    const clean = q.trim();
    const containsTerm = `%${clean}%`;
    const prefixTerm = `${clean}%`;

    const result = await db.query(`
      SELECT * FROM products 
      WHERE (is_deleted IS NOT TRUE) AND (name ILIKE $1 OR sku ILIKE $2 OR chemical_name ILIKE $3)
      ORDER BY 
        CASE 
          WHEN name ILIKE $4 THEN 1 
          WHEN sku ILIKE $5 THEN 2
          WHEN name ILIKE $6 THEN 3
          ELSE 4 
        END,
        name ASC,
        pack_size ASC
      LIMIT 50
    `, [containsTerm, containsTerm, containsTerm, prefixTerm, prefixTerm, containsTerm]);

    res.json(result.rows);
  } catch (err) {
    console.error("Route Error:", err);
    res.status(500).json({ success: false, error: err.message, code: err.code || 'INTERNAL_ERROR', message: err.message });
  }
});

// GET /api/products - list all products or filter
router.get('/', authenticateStaff, requireRole([ROLES.CASHIER, ROLES.STORE_MANAGER, ROLES.ADMIN]), async (req, res) => {
  try {
    const { q, include_deleted } = req.query;
    let result;
    const isDeletedClause = include_deleted === 'true' ? '1=1' : 'is_deleted IS NOT TRUE';
    if (q && q.trim()) {
      const clean = q.trim();
      const containsTerm = `%${clean}%`;
      const prefixTerm = `${clean}%`;
      result = await db.query(`
        SELECT * FROM products 
        WHERE ${isDeletedClause} AND (name ILIKE $1 OR sku ILIKE $2 OR chemical_name ILIKE $3)
        ORDER BY 
          CASE 
            WHEN name ILIKE $4 THEN 1 
            WHEN sku ILIKE $5 THEN 2
            WHEN name ILIKE $6 THEN 3
            ELSE 4 
          END,
          name ASC,
          pack_size ASC
      `, [containsTerm, containsTerm, containsTerm, prefixTerm, prefixTerm, containsTerm]);
    } else {
      result = await db.query(`SELECT * FROM products WHERE ${isDeletedClause} ORDER BY id DESC`);
    }
    res.json(result.rows);
  } catch (err) {
    console.error("Route Error:", err);
    res.status(500).json({ success: false, error: err.message, code: err.code || 'INTERNAL_ERROR', message: err.message });
  }
});

// GET /api/products/sku/:sku - lookup by exact barcode/SKU
router.get('/sku/:sku', authenticateStaff, requireRole([ROLES.CASHIER, ROLES.STORE_MANAGER, ROLES.ADMIN]), async (req, res) => {
  try {
    const sku = (req.params.sku || '').trim();
    if (!sku) {
      return res.status(400).json({ success: false, message: 'Valid SKU is required.' });
    }
    const result = await db.query('SELECT * FROM products WHERE sku = $1 AND is_deleted IS NOT TRUE', [sku]);
    const product = result.rows[0];
    if (!product) {
      return res.status(404).json({ success: false, error: 'Product with this SKU/Barcode not found', message: 'Product with this SKU/Barcode not found' });
    }
    res.json(result.rows[0]);
  } catch (err) {
    console.error("Route Error:", err);
    res.status(500).json({ success: false, error: err.message, code: err.code || 'INTERNAL_ERROR', message: err.message });
  }
});

// GET /api/products/:id - lookup single product by ID
router.get('/:id', authenticateStaff, requireRole([ROLES.CASHIER, ROLES.STORE_MANAGER, ROLES.ADMIN]), async (req, res) => {
  try {
    const productId = parseProductId(req.params.id);
    if (!productId) {
      return res.status(400).json({ success: false, message: 'Invalid product ID.' });
    }
    const result = await db.query('SELECT * FROM products WHERE id = $1', [productId]);
    const product = result.rows[0];
    if (!product) {
      return res.status(404).json({ success: false, error: 'Product not found', message: 'Product not found' });
    }
    res.json(result.rows[0]);
  } catch (err) {
    console.error("Route Error:", err);
    res.status(500).json({ success: false, error: err.message, code: err.code || 'INTERNAL_ERROR', message: err.message });
  }
});

// POST /api/products - add a new product (Staff, Manager or Admin)
router.post('/', authenticateStaff, requireRole([ROLES.CASHIER, ROLES.STORE_MANAGER, ROLES.ADMIN]), async (req, res) => {
  try {
    const { 
      name, 
      sku, 
      company_name, 
      chemical_name, 
      category,
      description,
      hsn_code, 
      mfg_date, 
      exp_date, 
      pack_size,
      measurement_unit, 
      stock, 
      purchase_price, 
      cost_price,
      mrp, 
      selling_price, 
      gst_rate,
      gst_mode
    } = req.body;

    if (!name || !String(name).trim() || !sku || !String(sku).trim()) {
      return res.status(400).json({ success: false, message: 'Product Name and SKU are required' });
    }

    const cleanSku = String(sku).trim();
    // SKU must be unique across active (non-deleted) products
    const existing = await db.query('SELECT id FROM products WHERE sku = $1 AND is_deleted IS NOT TRUE', [cleanSku]);
    if (existing.rows.length > 0) {
      return res.status(400).json({ success: false, message: `SKU/Barcode '${cleanSku}' already exists.` });
    }

    // Validate pack_size: positive number, decimals and large numbers supported (e.g. 0.5, 1, 1.25, 2.5, 170, 500, 1000, 12000, 15000, >15000)
    let finalPackSize = 1.0;
    if (pack_size !== undefined) {
      if (pack_size === null || String(pack_size).trim() === '') {
        return res.status(400).json({
          success: false,
          error: 'VALIDATION_ERROR',
          message: 'Product Quantity / Pack Size cannot be empty or null.'
        });
      }
      const parsedPack = parseFloat(pack_size);
      if (isNaN(parsedPack) || !isFinite(parsedPack) || parsedPack <= 0) {
        return res.status(400).json({
          success: false,
          error: 'VALIDATION_ERROR',
          message: 'Product Quantity / Pack Size must be a positive number greater than 0.'
        });
      }
      finalPackSize = parsedPack;
    }

    // Validate measurement_unit (standard or custom unit)
    const finalUnit = (measurement_unit || 'PCS').trim();

    // Prices and financial validation: prevent negative prices
    const rawSelling = parseInt(selling_price, 10) || 0;
    if (isNaN(rawSelling) || rawSelling <= 0) {
      return res.status(400).json({ success: false, error: 'VALIDATION_ERROR', message: 'Selling price must be greater than 0.' });
    }

    const rawPurchase = cost_price !== undefined ? parseInt(cost_price, 10) : (purchase_price !== undefined ? parseInt(purchase_price, 10) : 0);
    if (isNaN(rawPurchase) || rawPurchase < 0) {
      return res.status(400).json({ success: false, error: 'VALIDATION_ERROR', message: 'Purchase price cannot be negative.' });
    }

    const rawMrp = mrp !== undefined ? parseInt(mrp, 10) : rawSelling;
    if (isNaN(rawMrp) || rawMrp < 0) {
      return res.status(400).json({ success: false, error: 'VALIDATION_ERROR', message: 'MRP cannot be negative.' });
    }

    const rawStock = stock !== undefined ? parseInt(stock, 10) : 0;
    if (isNaN(rawStock) || rawStock < 0) {
      return res.status(400).json({ success: false, error: 'VALIDATION_ERROR', message: 'Stock quantity cannot be negative.' });
    }

    const rawGst = gst_rate !== undefined ? parseInt(gst_rate, 10) : 0;
    if (isNaN(rawGst) || rawGst < 0 || rawGst > 100) {
      return res.status(400).json({ success: false, error: 'VALIDATION_ERROR', message: 'GST percentage must be between 0 and 100.' });
    }

    const finalCategory = (category !== undefined ? category : company_name || '').trim();
    const finalDescription = (description !== undefined ? description : chemical_name || '').trim();
    const finalCompanyName = (company_name !== undefined ? company_name : finalCategory).trim();
    const finalChemicalName = (chemical_name !== undefined ? chemical_name : finalDescription).trim();

    const insertRes = await db.query(`
      INSERT INTO products (
        name, sku, company_name, chemical_name, category, description, hsn_code, mfg_date, exp_date,
        pack_size, measurement_unit, stock, purchase_price, mrp, selling_price, gst_rate, gst_mode
      )
      VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17)
      RETURNING *
    `, [
      String(name).trim(),
      cleanSku,
      finalCompanyName,
      finalChemicalName,
      finalCategory,
      finalDescription,
      (hsn_code || '').trim(),
      (mfg_date || '').trim(),
      (exp_date || '').trim(),
      finalPackSize,
      finalUnit,
      rawStock,
      rawPurchase,
      rawMrp,
      rawSelling,
      rawGst,
      (gst_mode || 'INCLUSIVE').toUpperCase()
    ]);

    const createdProduct = insertRes.rows[0];
    res.status(201).json({
      success: true,
      message: 'Product created successfully.',
      product: createdProduct,
      ...createdProduct
    });
  } catch (err) {
    console.error("Route Error:", err);
    res.status(500).json({ success: false, error: err.message, code: err.code || 'INTERNAL_ERROR', message: err.message });
  }
});

// PUT /api/products/:id - secure product editing (Admin only with mandatory password verification)
router.put('/:id', authenticateStaff, async (req, res) => {
  try {
    const userRole = req.user ? (req.user.role || '').toUpperCase() : '';
    const isStaff = userRole === ROLES.CASHIER || userRole === 'STAFF';

    // 1. Role Enforcement: Only authorized Admin users can edit products. Staff users must not be allowed to edit products.
    if (isStaff || (userRole !== ROLES.ADMIN && userRole !== ROLES.STORE_MANAGER)) {
      return res.status(403).json({
        success: false,
        error: 'FORBIDDEN',
        code: 'ACCESS_DENIED',
        message: 'Access denied: Only authorized administrators can edit products.'
      });
    }

    const productId = parseProductId(req.params.id);
    if (!productId) {
      return res.status(400).json({ success: false, error: 'BAD_REQUEST', message: 'Invalid product ID.' });
    }

    // 2. Mandatory Password Confirmation Check
    const adminPassword = req.body.admin_password || req.headers['x-admin-password'];
    if (!adminPassword || typeof adminPassword !== 'string' || !adminPassword.trim()) {
      return res.status(400).json({
        success: false,
        error: 'PASSWORD_REQUIRED',
        message: 'Admin password confirmation is required before saving product modifications.'
      });
    }

    // 3. Backend Password Verification (constant-time verification of 1976 / configured admin secret)
    if (!verifyAdminPassword(adminPassword.trim())) {
      return res.status(401).json({
        success: false,
        error: 'UNAUTHORIZED',
        code: 'INVALID_ADMIN_PASSWORD',
        message: 'Incorrect Admin password. Product changes rejected.'
      });
    }

    // Fetch existing product
    const existingRes = await db.query('SELECT * FROM products WHERE id = $1', [productId]);
    const existing = existingRes.rows[0];
    if (!existing) {
      return res.status(404).json({ success: false, error: 'NOT_FOUND', message: 'Product not found.' });
    }

    const { 
      name, 
      sku, 
      company_name, 
      chemical_name, 
      category,
      description,
      hsn_code, 
      mfg_date, 
      exp_date, 
      pack_size,
      measurement_unit, 
      stock, 
      purchase_price, 
      cost_price,
      mrp, 
      selling_price, 
      gst_rate,
      gst_mode
    } = req.body;

    // 4. Validate Edited Fields
    // Product Name (allows editing spelling, name)
    const newName = name !== undefined ? String(name).trim() : existing.name;
    if (!newName) {
      return res.status(400).json({ success: false, error: 'VALIDATION_ERROR', message: 'Product Name cannot be empty.' });
    }

    // Barcode / SKU
    const newSku = sku !== undefined ? String(sku).trim() : existing.sku;
    if (!newSku) {
      return res.status(400).json({ success: false, error: 'VALIDATION_ERROR', message: 'Barcode / SKU cannot be empty.' });
    }
    if (newSku !== existing.sku) {
      const duplicateSku = await db.query('SELECT id FROM products WHERE sku = $1 AND id != $2 AND is_deleted IS NOT TRUE', [newSku, productId]);
      if (duplicateSku.rows.length > 0) {
        return res.status(400).json({ success: false, error: 'DUPLICATE_SKU', message: `SKU/Barcode '${newSku}' is already used by another product.` });
      }
    }

    // Product Quantity / Pack Size (decimals and large numbers supported)
    let newPackSize = existing.pack_size !== undefined && existing.pack_size !== null ? parseFloat(existing.pack_size) : 1.0;
    if (pack_size !== undefined) {
      if (pack_size === null || String(pack_size).trim() === '') {
        return res.status(400).json({
          success: false,
          error: 'VALIDATION_ERROR',
          message: 'Product Quantity / Pack Size cannot be empty or null.'
        });
      }
      const parsedPack = parseFloat(pack_size);
      if (isNaN(parsedPack) || !isFinite(parsedPack) || parsedPack <= 0) {
        return res.status(400).json({ success: false, error: 'VALIDATION_ERROR', message: 'Product Quantity / Pack Size must be a positive number greater than 0.' });
      }
      newPackSize = parsedPack;
    }

    // Prices and financial validation: prevent negative prices
    const rawSelling = selling_price !== undefined ? parseInt(selling_price, 10) : existing.selling_price;
    if (isNaN(rawSelling) || rawSelling <= 0) {
      return res.status(400).json({ success: false, error: 'VALIDATION_ERROR', message: 'Selling price must be greater than 0.' });
    }

    const rawPurchase = cost_price !== undefined ? parseInt(cost_price, 10) : (purchase_price !== undefined ? parseInt(purchase_price, 10) : existing.purchase_price);
    if (isNaN(rawPurchase) || rawPurchase < 0) {
      return res.status(400).json({ success: false, error: 'VALIDATION_ERROR', message: 'Purchase price cannot be negative.' });
    }

    const rawMrp = mrp !== undefined ? parseInt(mrp, 10) : existing.mrp;
    if (isNaN(rawMrp) || rawMrp < 0) {
      return res.status(400).json({ success: false, error: 'VALIDATION_ERROR', message: 'MRP cannot be negative.' });
    }

    // Stock quantity validation: stock >= 0
    const newStock = stock !== undefined ? parseInt(stock, 10) : existing.stock;
    if (isNaN(newStock) || newStock < 0) {
      return res.status(400).json({ success: false, error: 'VALIDATION_ERROR', message: 'Stock quantity cannot be negative.' });
    }

    // GST percentage validation: 0 to 100
    const newGstRate = gst_rate !== undefined ? parseInt(gst_rate, 10) : existing.gst_rate;
    if (isNaN(newGstRate) || newGstRate < 0 || newGstRate > 100) {
      return res.status(400).json({ success: false, error: 'VALIDATION_ERROR', message: 'GST percentage must be between 0 and 100.' });
    }

    const newGstMode = (gst_mode || existing.gst_mode || 'INCLUSIVE').toUpperCase();
    const newCompanyName = (company_name !== undefined ? company_name : (existing.company_name || existing.category || '')).trim();
    const newChemicalName = (chemical_name !== undefined ? chemical_name : (existing.chemical_name || existing.description || '')).trim();
    const newCategory = (category !== undefined ? category : (company_name !== undefined ? company_name : (existing.category || existing.company_name || ''))).trim();
    const newDescription = (description !== undefined ? description : (chemical_name !== undefined ? chemical_name : (existing.description || existing.chemical_name || ''))).trim();
    const newHsn = (hsn_code !== undefined ? hsn_code : (existing.hsn_code || '')).trim();
    const newMfg = (mfg_date !== undefined ? mfg_date : (existing.mfg_date || '')).trim();
    const newExp = (exp_date !== undefined ? exp_date : (existing.exp_date || '')).trim();
    const newUnit = (measurement_unit !== undefined ? String(measurement_unit) : (existing.measurement_unit || 'PCS')).trim();

    // 5. Track Changed Fields & Audit Trail
    const changedFields = [];
    const previousValues = {};
    const newValues = {};

    const checkChange = (field, oldVal, newVal) => {
      if (oldVal !== newVal) {
        changedFields.push(field);
        previousValues[field] = oldVal;
        newValues[field] = newVal;
      }
    };

    checkChange('name', existing.name, newName);
    checkChange('sku', existing.sku, newSku);
    checkChange('company_name', existing.company_name, newCompanyName);
    checkChange('chemical_name', existing.chemical_name, newChemicalName);
    checkChange('category', existing.category || existing.company_name, newCategory);
    checkChange('description', existing.description || existing.chemical_name, newDescription);
    checkChange('hsn_code', existing.hsn_code, newHsn);
    checkChange('mfg_date', existing.mfg_date, newMfg);
    checkChange('exp_date', existing.exp_date, newExp);
    checkChange('pack_size', existing.pack_size !== undefined && existing.pack_size !== null ? parseFloat(existing.pack_size) : 1.0, newPackSize);
    checkChange('measurement_unit', existing.measurement_unit, newUnit);
    checkChange('stock', existing.stock, newStock);
    checkChange('purchase_price', existing.purchase_price, rawPurchase);
    checkChange('mrp', existing.mrp, rawMrp);
    checkChange('selling_price', existing.selling_price, rawSelling);
    checkChange('gst_rate', existing.gst_rate, newGstRate);
    checkChange('gst_mode', existing.gst_mode, newGstMode);

    // 6. Stock Movement Auditing (if stock quantity changed)
    const stockDelta = newStock - existing.stock;
    if (stockDelta !== 0) {
      await stockMovementService.recordMovement({
        productId,
        productName: newName,
        movementType: stockDelta > 0 ? 'ADMIN_EDIT_ADD' : 'ADMIN_EDIT_DEDUCT',
        quantityChanged: stockDelta,
        previousStock: existing.stock,
        newStock,
        purchasePrice: rawPurchase,
        notes: `Admin inventory edit (${req.user.name || req.user.username || 'Admin'})`,
        user: req.user
      }).catch(err => console.warn('[StockAudit] Notice recording movement:', err.message));
    }

    // 7. Update Product in PostgreSQL
    const updateRes = await db.query(`
      UPDATE products 
      SET stock = $1, purchase_price = $2, mrp = $3, selling_price = $4,
          name = $5, sku = $6, company_name = $7, chemical_name = $8,
          category = $9, description = $10,
          hsn_code = $11, mfg_date = $12, exp_date = $13,
          pack_size = $14, measurement_unit = $15,
          gst_rate = $16, gst_mode = $17
      WHERE id = $18
      RETURNING *
    `, [
      newStock,
      rawPurchase,
      rawMrp,
      rawSelling,
      newName,
      newSku,
      newCompanyName,
      newChemicalName,
      newCategory,
      newDescription,
      newHsn,
      newMfg,
      newExp,
      newPackSize,
      newUnit,
      newGstRate,
      newGstMode,
      productId
    ]);

    const updatedProduct = updateRes.rows[0];

    // 8. Record Product Audit History (strictly excludes admin_password)
    if (changedFields.length > 0) {
      await productAuditService.recordAudit({
        productId,
        adminUser: req.user,
        changedFields,
        previousValues,
        newValues
      }).catch(err => console.warn('[ProductAudit] Notice recording audit:', err.message));
    }

    res.json({
      success: true,
      message: 'Product updated successfully.',
      product: updatedProduct,
      ...updatedProduct
    });
  } catch (err) {
    console.error("Route Error in PUT /api/products/:id:", err);
    res.status(500).json({ success: false, error: err.message, code: err.code || 'INTERNAL_ERROR', message: err.message });
  }
});

// POST /api/products/stock - stock entry & adjustment by body payload (Staff, Manager or Admin)
router.post('/stock', authenticateStaff, requireRole([ROLES.CASHIER, ROLES.STORE_MANAGER, ROLES.ADMIN]), async (req, res) => {
  try {
    const productId = parseProductId(req.body.product_id || req.body.productId);
    if (!productId) {
      return res.status(400).json({ success: false, message: 'Invalid product ID.' });
    }
    const delta = parseInt(req.body.adjustment !== undefined ? req.body.adjustment : req.body.quantity);
    if (isNaN(delta)) {
      return res.status(400).json({ success: false, message: 'Valid adjustment/quantity number required' });
    }

    const productRes = await db.query('SELECT * FROM products WHERE id = $1', [productId]);
    const product = productRes.rows[0];
    if (!product) {
      return res.status(404).json({ success: false, message: 'Product not found' });
    }

    const newStock = product.stock + delta;
    if (newStock < 0) {
      return res.status(400).json({ success: false, message: `Cannot reduce stock below 0. Current stock: ${product.stock}` });
    }

    const updateRes = await db.query('UPDATE products SET stock = $1 WHERE id = $2 RETURNING *', [newStock, productId]);

    // Record stock movement audit history
    await stockMovementService.recordMovement({
      productId,
      productName: product.name,
      movementType: delta >= 0 ? 'ADDITION' : 'ADJUSTMENT',
      quantityChanged: delta,
      previousStock: product.stock,
      newStock,
      purchasePrice: req.body.purchase_price !== undefined ? parseInt(req.body.purchase_price, 10) : product.purchase_price,
      supplierName: req.body.supplier || req.body.supplier_name || null,
      notes: req.body.notes || null,
      user: req.user
    }).catch(err => console.warn('[StockAudit] Notice recording movement:', err.message));

    const updatedProd = updateRes.rows[0];
    res.json({
      success: true,
      message: 'Stock updated successfully.',
      product: updatedProd,
      ...updatedProd
    });
  } catch (err) {
    console.error("Route Error in /stock:", err);
    res.status(500).json({ success: false, error: err.message, code: err.code || 'INTERNAL_ERROR', message: err.message });
  }
});

// POST /api/products/:id/adjust-stock - stock entry & adjustment (Staff, Manager or Admin)
router.post('/:id/adjust-stock', authenticateStaff, requireRole([ROLES.CASHIER, ROLES.STORE_MANAGER, ROLES.ADMIN]), async (req, res) => {
  try {
    const productId = parseProductId(req.params.id);
    if (!productId) {
      return res.status(400).json({ success: false, message: 'Invalid product ID.' });
    }
    const { adjustment, supplier, supplier_name, purchase_price, notes } = req.body;
    const delta = parseInt(adjustment);
    if (isNaN(delta)) {
      return res.status(400).json({ success: false, message: 'Valid adjustment number required' });
    }

    const productRes = await db.query('SELECT * FROM products WHERE id = $1', [productId]);
    const product = productRes.rows[0];
    if (!product) {
      return res.status(404).json({ success: false, message: 'Product not found' });
    }

    const newStock = product.stock + delta;
    if (newStock < 0) {
      return res.status(400).json({ success: false, message: `Cannot reduce stock below 0. Current stock: ${product.stock}` });
    }

    const updateRes = await db.query('UPDATE products SET stock = $1 WHERE id = $2 RETURNING *', [newStock, productId]);

    // Record stock movement audit history
    await stockMovementService.recordMovement({
      productId,
      productName: product.name,
      movementType: delta >= 0 ? 'ADDITION' : 'ADJUSTMENT',
      quantityChanged: delta,
      previousStock: product.stock,
      newStock,
      purchasePrice: purchase_price !== undefined ? parseInt(purchase_price, 10) : product.purchase_price,
      supplierName: supplier || supplier_name || null,
      notes: notes || null,
      user: req.user
    }).catch(err => console.warn('[StockAudit] Notice recording movement:', err.message));

    res.json(updateRes.rows[0]);
  } catch (err) {
    console.error("Route Error:", err);
    res.status(500).json({ success: false, error: err.message, code: err.code || 'INTERNAL_ERROR', message: err.message });
  }
});

// GET /api/products/:id/movements - view stock movement history for a product
router.get('/:id/movements', authenticateStaff, async (req, res) => {
  try {
    const productId = parseProductId(req.params.id);
    const movements = await stockMovementService.listMovements({ productId });
    res.json(movements);
  } catch (err) {
    res.status(500).json({ success: false, message: 'Failed to retrieve stock movements.' });
  }
});

// DELETE /api/products/:id - soft delete product (Admin only, preserves sales history and enables undo)
router.delete('/:id', authenticateStaff, requireRole([ROLES.ADMIN]), async (req, res) => {
  try {
    const productId = parseProductId(req.params.id);
    if (!productId) {
      return res.status(400).json({ success: false, message: 'Valid product ID is required' });
    }

    const checkRes = await db.query('SELECT * FROM products WHERE id = $1', [productId]);
    const existing = checkRes.rows[0];
    if (!existing) {
      return res.status(404).json({ success: false, error: 'NOT_FOUND', message: 'Product not found' });
    }

    if (existing.is_deleted) {
      return res.json({
        success: true,
        message: 'Product is already deleted',
        data: [existing],
        product: existing,
        undo_window_seconds: 60
      });
    }

    // Soft-delete the product: mark as deleted, store deletion timestamp. Historical invoice items remain 100% intact!
    const result = await db.query(`
      UPDATE products 
      SET is_deleted = TRUE, deleted_at = NOW() 
      WHERE id = $1 
      RETURNING *
    `, [productId]);

    const deletedProd = result.rows[0];
    res.json({
      success: true,
      message: 'Product deleted successfully',
      data: result.rows,
      product: deletedProd,
      undo_window_seconds: 60
    });
  } catch (err) {
    console.error("Route Error in delete product:", err);
    res.status(500).json({ success: false, error: err.message, message: err.message });
  }
});

// POST /api/products/:id/restore - restore deleted product (supports undo countdown & Admin recovery)
router.post('/:id/restore', authenticateStaff, async (req, res) => {
  try {
    const productId = parseProductId(req.params.id);
    if (!productId) {
      return res.status(400).json({ success: false, message: 'Valid product ID is required' });
    }

    const checkRes = await db.query('SELECT * FROM products WHERE id = $1', [productId]);
    const existing = checkRes.rows[0];
    if (!existing) {
      return res.status(404).json({ success: false, error: 'NOT_FOUND', message: 'Product not found' });
    }

    // Idempotent restoration: if already active, return success
    if (!existing.is_deleted) {
      return res.json({
        success: true,
        message: 'Product is already restored and active',
        product: existing,
        ...existing
      });
    }

    // Check if this is an undo restoration and whether the undo window has expired
    const isUndo = req.body.undo === true || req.query.undo === 'true';
    if (isUndo && !req.body.force) {
      const maxAgeSeconds = parseInt(req.body.max_age_seconds, 10) || 60;
      if (existing.deleted_at) {
        const elapsedSec = (Date.now() - new Date(existing.deleted_at).getTime()) / 1000;
        if (elapsedSec > maxAgeSeconds) {
          return res.status(410).json({
            success: false,
            error: 'UNDO_EXPIRED',
            message: `Undo window (${maxAgeSeconds}s) has expired. Product cannot be restored via undo.`
          });
        }
      }
    }

    // Ensure SKU is not taken by another active product
    const skuConflict = await db.query('SELECT id FROM products WHERE sku = $1 AND id != $2 AND is_deleted IS NOT TRUE', [existing.sku, productId]);
    if (skuConflict.rows.length > 0) {
      return res.status(409).json({
        success: false,
        error: 'SKU_IN_USE',
        message: `Cannot restore product: Barcode/SKU '${existing.sku}' is currently used by active product #${skuConflict.rows[0].id}.`
      });
    }

    // Restore the product
    const restoreRes = await db.query(`
      UPDATE products 
      SET is_deleted = FALSE, deleted_at = NULL 
      WHERE id = $1 
      RETURNING *
    `, [productId]);

    const restoredProduct = restoreRes.rows[0];
    res.json({
      success: true,
      message: 'Product restored successfully',
      product: restoredProduct,
      ...restoredProduct
    });
  } catch (err) {
    console.error("Route Error in restore product:", err);
    res.status(500).json({ success: false, error: err.message, message: err.message });
  }
});

// POST /api/products/undo-delete - body-based undo restoration
router.post('/undo-delete', authenticateStaff, async (req, res) => {
  const productId = req.body.product_id || req.body.id || req.body.productId;
  if (!productId) {
    return res.status(400).json({ success: false, message: 'Valid product ID is required in body' });
  }
  req.params.id = productId;
  req.body.undo = true;
  
  // Forward to /:id/restore logic
  try {
    const checkRes = await db.query('SELECT * FROM products WHERE id = $1', [productId]);
    const existing = checkRes.rows[0];
    if (!existing) {
      return res.status(404).json({ success: false, error: 'NOT_FOUND', message: 'Product not found' });
    }

    if (!existing.is_deleted) {
      return res.json({
        success: true,
        message: 'Product is already restored and active',
        product: existing,
        ...existing
      });
    }

    if (!req.body.force) {
      const maxAgeSeconds = parseInt(req.body.max_age_seconds, 10) || 60;
      if (existing.deleted_at) {
        const elapsedSec = (Date.now() - new Date(existing.deleted_at).getTime()) / 1000;
        if (elapsedSec > maxAgeSeconds) {
          return res.status(410).json({
            success: false,
            error: 'UNDO_EXPIRED',
            message: `Undo window (${maxAgeSeconds}s) has expired. Product cannot be restored via undo.`
          });
        }
      }
    }

    const skuConflict = await db.query('SELECT id FROM products WHERE sku = $1 AND id != $2 AND is_deleted IS NOT TRUE', [existing.sku, productId]);
    if (skuConflict.rows.length > 0) {
      return res.status(409).json({
        success: false,
        error: 'SKU_IN_USE',
        message: `Cannot restore product: Barcode/SKU '${existing.sku}' is currently used by active product #${skuConflict.rows[0].id}.`
      });
    }

    const restoreRes = await db.query(`
      UPDATE products 
      SET is_deleted = FALSE, deleted_at = NULL 
      WHERE id = $1 
      RETURNING *
    `, [productId]);

    const restoredProduct = restoreRes.rows[0];
    res.json({
      success: true,
      message: 'Product restored successfully',
      product: restoredProduct,
      ...restoredProduct
    });
  } catch (err) {
    console.error("Route Error in undo-delete:", err);
    res.status(500).json({ success: false, error: err.message, message: err.message });
  }
});

module.exports = router;
