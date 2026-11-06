const express = require('express');
const router = express.Router();
const db = require('../db');
const { authenticateStaff, requireRole, ROLES } = require('../middleware/auth');
const stockMovementService = require('../services/stockMovementService');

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
      WHERE name ILIKE $1 OR sku ILIKE $2 OR chemical_name ILIKE $3
      ORDER BY 
        CASE 
          WHEN name ILIKE $4 THEN 1 
          WHEN sku ILIKE $5 THEN 2
          WHEN name ILIKE $6 THEN 3
          ELSE 4 
        END,
        name ASC
      LIMIT 25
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
    const { q } = req.query;
    let result;
    if (q && q.trim()) {
      const clean = q.trim();
      const containsTerm = `%${clean}%`;
      const prefixTerm = `${clean}%`;
      result = await db.query(`
        SELECT * FROM products 
        WHERE name ILIKE $1 OR sku ILIKE $2 OR chemical_name ILIKE $3
        ORDER BY 
          CASE 
            WHEN name ILIKE $4 THEN 1 
            WHEN sku ILIKE $5 THEN 2
            WHEN name ILIKE $6 THEN 3
            ELSE 4 
          END,
          name ASC
      `, [containsTerm, containsTerm, containsTerm, prefixTerm, prefixTerm, containsTerm]);
    } else {
      result = await db.query('SELECT * FROM products ORDER BY id DESC');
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
    const result = await db.query('SELECT * FROM products WHERE sku = $1', [sku]);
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
      hsn_code, 
      mfg_date, 
      exp_date, 
      measurement_unit, 
      stock, 
      purchase_price, 
      mrp, 
      selling_price, 
      gst_rate 
    } = req.body;

    if (!name || !sku) {
      return res.status(400).json({ success: false, message: 'Product Name and SKU are required' });
    }

    const cleanSku = sku.trim();
    const existing = await db.query('SELECT id FROM products WHERE sku = $1', [cleanSku]);
    if (existing.rows.length > 0) {
      return res.status(400).json({ success: false, message: `SKU/Barcode '${cleanSku}' already exists.` });
    }

    const insertRes = await db.query(`
      INSERT INTO products (
        name, sku, company_name, chemical_name, hsn_code, mfg_date, exp_date, measurement_unit,
        stock, purchase_price, mrp, selling_price, gst_rate
      )
      VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13)
      RETURNING *
    `, [
      name.trim(),
      cleanSku,
      (company_name || '').trim(),
      (chemical_name || '').trim(),
      (hsn_code || '').trim(),
      (mfg_date || '').trim(),
      (exp_date || '').trim(),
      (measurement_unit || 'PCS').trim(),
      parseInt(stock) || 0,
      parseInt(purchase_price) || 0,
      parseInt(mrp) || 0,
      parseInt(selling_price) || 0,
      parseInt(gst_rate) || 0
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

// PUT /api/products/:id - update product (Staff, Manager or Admin)
router.put('/:id', authenticateStaff, requireRole([ROLES.CASHIER, ROLES.STORE_MANAGER, ROLES.ADMIN]), async (req, res) => {
  try {
    const productId = parseProductId(req.params.id);
    if (!productId) {
      return res.status(400).json({ success: false, message: 'Invalid product ID.' });
    }
    const { 
      name, 
      sku, 
      company_name, 
      chemical_name, 
      hsn_code, 
      mfg_date, 
      exp_date, 
      measurement_unit, 
      stock, 
      purchase_price, 
      cost_price,
      mrp, 
      selling_price, 
      gst_rate 
    } = req.body;

    const existingRes = await db.query('SELECT * FROM products WHERE id = $1', [productId]);
    const existing = existingRes.rows[0];
    if (!existing) {
      return res.status(404).json({ success: false, message: 'Product not found' });
    }

    if (sku && sku.trim() !== existing.sku) {
      const duplicateSku = await db.query('SELECT id FROM products WHERE sku = $1 AND id != $2', [sku.trim(), productId]);
      if (duplicateSku.rows.length > 0) {
        return res.status(400).json({ success: false, message: `SKU/Barcode '${sku.trim()}' is already used by another product.` });
      }
    }

    const finalPurchasePrice = cost_price !== undefined ? cost_price : (purchase_price !== undefined ? purchase_price : existing.purchase_price);

    const updateRes = await db.query(`
      UPDATE products 
      SET stock = $1, purchase_price = $2, mrp = $3, selling_price = $4,
          name = $5, sku = $6, company_name = $7, chemical_name = $8, hsn_code = $9, 
          mfg_date = $10, exp_date = $11, measurement_unit = $12, gst_rate = $13
      WHERE id = $14
      RETURNING *
    `, [
      stock !== undefined ? parseInt(stock) : existing.stock,
      finalPurchasePrice !== undefined ? parseInt(finalPurchasePrice) : existing.purchase_price,
      mrp !== undefined ? parseInt(mrp) : existing.mrp,
      selling_price !== undefined ? parseInt(selling_price) : existing.selling_price,
      (name || existing.name).trim(),
      (sku || existing.sku).trim(),
      company_name !== undefined ? company_name.trim() : existing.company_name,
      chemical_name !== undefined ? chemical_name.trim() : existing.chemical_name,
      hsn_code !== undefined ? hsn_code.trim() : existing.hsn_code,
      mfg_date !== undefined ? mfg_date.trim() : existing.mfg_date,
      exp_date !== undefined ? exp_date.trim() : existing.exp_date,
      measurement_unit !== undefined ? measurement_unit.trim() : existing.measurement_unit,
      gst_rate !== undefined ? parseInt(gst_rate) : existing.gst_rate,
      productId
    ]);

    res.json(updateRes.rows[0]);
  } catch (err) {
    console.error("Route Error:", err);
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

// DELETE /api/products/:id - delete product (Admin only)
router.delete('/:id', authenticateStaff, requireRole([ROLES.ADMIN]), async (req, res) => {
  try {
    const productId = parseProductId(req.params.id);
    if (!productId) {
      return res.status(400).json({ success: false, message: 'Valid product ID is required' });
    }

    // 1. Delete associated invoice_items if foreign key constraint exists
    await db.query('DELETE FROM invoice_items WHERE product_id = $1', [productId]).catch(() => {});

    // 2. Delete product record
    const result = await db.query('DELETE FROM products WHERE id = $1 RETURNING *', [productId]);
    res.json({ success: true, message: 'Product deleted successfully', data: result.rows });
  } catch (err) {
    console.error("Route Error in delete product:", err);
    res.status(500).json({ success: false, error: err.message, message: err.message });
  }
});

module.exports = router;
