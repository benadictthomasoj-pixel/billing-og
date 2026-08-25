const express = require('express');
const router = express.Router();
const db = require('../db');

// GET /api/products - list all products or filter
router.get('/', (req, res) => {
  try {
    const { q } = req.query;
    let products;
    if (q && q.trim()) {
      const searchTerm = `%${q.trim()}%`;
      products = db.prepare(`
        SELECT * FROM products 
        WHERE name LIKE ? OR sku LIKE ?
        ORDER BY name ASC
      `).all(searchTerm, searchTerm);
    } else {
      products = db.prepare('SELECT * FROM products ORDER BY id DESC').all();
    }
    res.json({ success: true, products });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
});

// GET /api/products/sku/:sku - lookup by exact barcode/SKU
router.get('/sku/:sku', (req, res) => {
  try {
    const sku = req.params.sku.trim();
    const product = db.prepare('SELECT * FROM products WHERE sku = ?').get(sku);
    if (!product) {
      return res.status(404).json({ success: false, message: 'Product with this SKU/Barcode not found' });
    }
    res.json({ success: true, product });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
});

// POST /api/products - add a new product
router.post('/', (req, res) => {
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
    const existing = db.prepare('SELECT id FROM products WHERE sku = ?').get(cleanSku);
    if (existing) {
      return res.status(400).json({ success: false, message: `SKU/Barcode '${cleanSku}' already exists.` });
    }

    const insertStmt = db.prepare(`
      INSERT INTO products (
        name, sku, company_name, chemical_name, hsn_code, mfg_date, exp_date, measurement_unit,
        stock, purchase_price, mrp, selling_price, gst_rate
      )
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);

    const result = insertStmt.run(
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
    );

    const newProduct = db.prepare('SELECT * FROM products WHERE id = ?').get(result.lastInsertRowid);
    res.status(201).json({ success: true, product: newProduct, message: 'Product added successfully' });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
});

// PUT /api/products/:id - update product
router.put('/:id', (req, res) => {
  try {
    const productId = req.params.id;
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

    const existing = db.prepare('SELECT * FROM products WHERE id = ?').get(productId);
    if (!existing) {
      return res.status(404).json({ success: false, message: 'Product not found' });
    }

    if (sku && sku.trim() !== existing.sku) {
      const duplicateSku = db.prepare('SELECT id FROM products WHERE sku = ? AND id != ?').get(sku.trim(), productId);
      if (duplicateSku) {
        return res.status(400).json({ success: false, message: `SKU/Barcode '${sku.trim()}' is already used by another product.` });
      }
    }

    const updateStmt = db.prepare(`
      UPDATE products 
      SET name = ?, sku = ?, company_name = ?, chemical_name = ?, hsn_code = ?, 
          mfg_date = ?, exp_date = ?, measurement_unit = ?,
          stock = ?, purchase_price = ?, mrp = ?, selling_price = ?, gst_rate = ?
      WHERE id = ?
    `);

    updateStmt.run(
      (name || existing.name).trim(),
      (sku || existing.sku).trim(),
      company_name !== undefined ? company_name.trim() : existing.company_name,
      chemical_name !== undefined ? chemical_name.trim() : existing.chemical_name,
      hsn_code !== undefined ? hsn_code.trim() : existing.hsn_code,
      mfg_date !== undefined ? mfg_date.trim() : existing.mfg_date,
      exp_date !== undefined ? exp_date.trim() : existing.exp_date,
      measurement_unit !== undefined ? measurement_unit.trim() : existing.measurement_unit,
      stock !== undefined ? parseInt(stock) : existing.stock,
      purchase_price !== undefined ? parseInt(purchase_price) : existing.purchase_price,
      mrp !== undefined ? parseInt(mrp) : existing.mrp,
      selling_price !== undefined ? parseInt(selling_price) : existing.selling_price,
      gst_rate !== undefined ? parseInt(gst_rate) : existing.gst_rate,
      productId
    );

    const updatedProduct = db.prepare('SELECT * FROM products WHERE id = ?').get(productId);
    res.json({ success: true, product: updatedProduct, message: 'Product updated successfully' });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
});

// POST /api/products/:id/adjust-stock - quick stock update
router.post('/:id/adjust-stock', (req, res) => {
  try {
    const productId = req.params.id;
    const { adjustment } = req.body; // e.g. +10 or -5
    const delta = parseInt(adjustment);
    if (isNaN(delta)) {
      return res.status(400).json({ success: false, message: 'Valid adjustment number required' });
    }

    const product = db.prepare('SELECT * FROM products WHERE id = ?').get(productId);
    if (!product) {
      return res.status(404).json({ success: false, message: 'Product not found' });
    }

    const newStock = product.stock + delta;
    if (newStock < 0) {
      return res.status(400).json({ success: false, message: `Cannot reduce stock below 0. Current stock: ${product.stock}` });
    }

    db.prepare('UPDATE products SET stock = ? WHERE id = ?').run(newStock, productId);
    res.json({ success: true, stock: newStock, message: 'Stock updated' });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
});

// DELETE /api/products/:id
router.delete('/:id', (req, res) => {
  try {
    const productId = req.params.id;
    db.prepare('DELETE FROM products WHERE id = ?').run(productId);
    res.json({ success: true, message: 'Product deleted successfully' });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
});

module.exports = router;
