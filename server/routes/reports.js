const express = require('express');
const router = express.Router();
const db = require('../db');

// GET /api/reports/dashboard - KPI overview
router.get('/dashboard', (req, res) => {
  try {
    const today = new Date().toISOString().split('T')[0];

    // Today's summary
    const todayStats = db.prepare(`
      SELECT 
        COUNT(*) AS total_orders,
        COALESCE(SUM(final_total), 0) AS today_sales,
        COALESCE(SUM(net_profit), 0) AS today_profit,
        COALESCE(SUM(dividend_pool), 0) AS today_dividend_pool,
        COALESCE(SUM(wallet_deducted), 0) AS today_wallet_deducted
      FROM invoices 
      WHERE DATE(created_at) = DATE('now', 'localtime')
    `).get();

    // Lifetime summary
    const totalStats = db.prepare(`
      SELECT 
        COUNT(*) AS total_invoices,
        COALESCE(SUM(final_total), 0) AS total_revenue,
        COALESCE(SUM(net_profit), 0) AS total_profit,
        COALESCE(SUM(dividend_pool), 0) AS total_dividend_distributed
      FROM invoices
    `).get();

    // Total active customers and aggregate wallet balance
    const userStats = db.prepare(`
      SELECT 
        COUNT(*) AS customer_count,
        COALESCE(SUM(wallet_balance), 0) AS total_wallet_liability
      FROM users
    `).get();

    // Low stock products (< 10)
    const lowStockProducts = db.prepare(`
      SELECT id, name, sku, stock, selling_price 
      FROM products 
      WHERE stock <= 10 
      ORDER BY stock ASC
    `).all();

    // Total products count & total inventory value
    const inventoryStats = db.prepare(`
      SELECT 
        COUNT(*) AS total_products,
        COALESCE(SUM(stock * purchase_price), 0) AS total_cost_value,
        COALESCE(SUM(stock * selling_price), 0) AS total_retail_value
      FROM products
    `).get();

    // Recent 10 invoices
    const recentInvoices = db.prepare(`
      SELECT 
        i.id, i.invoice_no, i.final_total, i.net_profit, i.created_at,
        u.name AS customer_name, u.mobile AS customer_mobile
      FROM invoices i
      JOIN users u ON i.user_id = u.id
      ORDER BY i.id DESC
      LIMIT 10
    `).all();

    res.json({
      success: true,
      data: {
        today: todayStats,
        lifetime: totalStats,
        users: userStats,
        inventory: inventoryStats,
        lowStock: lowStockProducts,
        recentInvoices
      }
    });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
});

// GET /api/reports/sales - sales report with date filter
router.get('/sales', (req, res) => {
  try {
    const { from, to } = req.query;
    let query = `
      SELECT 
        i.*,
        u.name AS customer_name,
        u.mobile AS customer_mobile
      FROM invoices i
      JOIN users u ON i.user_id = u.id
    `;
    const params = [];

    if (from && to) {
      query += ` WHERE DATE(i.created_at) BETWEEN DATE(?) AND DATE(?)`;
      params.push(from, to);
    } else if (from) {
      query += ` WHERE DATE(i.created_at) >= DATE(?)`;
      params.push(from);
    } else if (to) {
      query += ` WHERE DATE(i.created_at) <= DATE(?)`;
      params.push(to);
    }

    query += ` ORDER BY i.id DESC`;

    const invoices = db.prepare(query).all(...params);

    const aggregates = invoices.reduce((acc, inv) => {
      acc.subtotal += inv.subtotal;
      acc.gst_total += inv.gst_total;
      acc.final_total += inv.final_total;
      acc.wallet_deducted += inv.wallet_deducted;
      acc.net_profit += inv.net_profit;
      acc.dividend_pool += inv.dividend_pool;
      return acc;
    }, {
      subtotal: 0,
      gst_total: 0,
      final_total: 0,
      wallet_deducted: 0,
      net_profit: 0,
      dividend_pool: 0
    });

    res.json({ success: true, count: invoices.length, aggregates, invoices });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
});

// GET /api/reports/commissions - commission logs
router.get('/commissions', (req, res) => {
  try {
    const commissions = db.prepare(`
      SELECT 
        c.id,
        c.invoice_id,
        i.invoice_no,
        c.user_id,
        u.name AS beneficiary_name,
        u.mobile AS beneficiary_mobile,
        c.generation_level,
        c.percentage,
        c.amount,
        c.created_at,
        cu.name AS customer_name,
        cu.mobile AS customer_mobile
      FROM commissions c
      JOIN invoices i ON c.invoice_id = i.id
      JOIN users u ON c.user_id = u.id
      JOIN users cu ON i.user_id = cu.id
      ORDER BY c.id DESC
      LIMIT 200
    `).all();

    const totalCommissions = commissions.reduce((sum, c) => sum + c.amount, 0);

    res.json({ success: true, totalCommissions, count: commissions.length, commissions });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
});

// GET /api/reports/gst - GST slab breakdown
router.get('/gst', (req, res) => {
  try {
    const slabs = db.prepare(`
      SELECT 
        ii.gst_rate,
        COUNT(ii.id) AS item_count,
        SUM(ii.item_subtotal) AS taxable_amount,
        SUM(ii.item_gst) AS total_gst_amount,
        SUM(ii.item_gst) / 2 AS cgst_amount,
        SUM(ii.item_gst) / 2 AS sgst_amount,
        SUM(ii.item_total) AS total_with_gst
      FROM invoice_items ii
      GROUP BY ii.gst_rate
      ORDER BY ii.gst_rate ASC
    `).all();

    const totalGst = slabs.reduce((sum, s) => sum + s.total_gst_amount, 0);
    const totalTaxable = slabs.reduce((sum, s) => sum + s.taxable_amount, 0);

    res.json({ success: true, totalGst, totalTaxable, slabs });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
});

module.exports = router;
