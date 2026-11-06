const express = require('express');
const router = express.Router();
const db = require('../db');
const { authenticateStaff, requireRole, ROLES } = require('../middleware/auth');
const { isMlmEnabled } = require('../featureFlags');

// CRITICAL SECURITY CONTROL:
// All reports endpoints expose sensitive profit margins, revenue figures, and tax data.
// Restrict to STORE_MANAGER and ADMIN roles.
router.use(authenticateStaff, requireRole([ROLES.STORE_MANAGER, ROLES.ADMIN]));

// GET /api/reports/dashboard or /api/v1/reports - KPI overview
router.get(['/dashboard', '/'], async (req, res) => {
  try {
    // Today's summary
    const todayStatsRes = await db.query(`
      SELECT 
        COUNT(*)::int AS total_orders,
        COALESCE(SUM(final_total), 0)::bigint AS today_sales,
        COALESCE(SUM(final_total), 0)::bigint AS total_sales,
        COALESCE(SUM(net_profit), 0)::bigint AS today_profit,
        COALESCE(SUM(net_profit), 0)::bigint AS total_profit,
        COALESCE(SUM(dividend_pool), 0)::bigint AS today_dividend_pool,
        COALESCE(SUM(dividend_pool), 0)::bigint AS mlm_pool_35,
        COALESCE(SUM(wallet_deducted), 0)::bigint AS today_wallet_deducted
      FROM invoices 
      WHERE DATE(created_at) = CURRENT_DATE
    `);
    const todayStats = todayStatsRes.rows[0] || {
      total_orders: 0,
      today_sales: 0,
      total_sales: 0,
      today_profit: 0,
      total_profit: 0,
      today_dividend_pool: 0,
      mlm_pool_35: 0,
      today_wallet_deducted: 0
    };

    // Lifetime summary
    const totalStatsRes = await db.query(`
      SELECT 
        COUNT(*)::int AS total_invoices,
        COALESCE(SUM(final_total), 0)::bigint AS total_revenue,
        COALESCE(SUM(net_profit), 0)::bigint AS total_profit,
        COALESCE(SUM(dividend_pool), 0)::bigint AS total_dividend_distributed
      FROM invoices
    `);
    const totalStats = totalStatsRes.rows[0] || {
      total_invoices: 0,
      total_revenue: 0,
      total_profit: 0,
      total_dividend_distributed: 0
    };

    if (!isMlmEnabled()) {
      todayStats.today_dividend_pool = 0;
      todayStats.mlm_pool_35 = 0;
      todayStats.today_wallet_deducted = 0;
      totalStats.total_dividend_distributed = 0;
    }

    // Total active customers and aggregate wallet balance
    const userStatsRes = await db.query(`
      SELECT 
        COUNT(*)::int AS customer_count,
        COALESCE(SUM(wallet_balance), 0)::bigint AS total_wallet_liability
      FROM users
    `);
    const userStats = userStatsRes.rows[0] || {
      customer_count: 0,
      total_wallet_liability: 0
    };

    // Low stock products (< 10)
    const lowStockRes = await db.query(`
      SELECT id, name, sku, stock, selling_price 
      FROM products 
      WHERE stock <= 10 
      ORDER BY stock ASC
    `);
    const lowStockProducts = lowStockRes.rows;

    // Total products count & total inventory value
    const inventoryStatsRes = await db.query(`
      SELECT 
        COUNT(*)::int AS total_products,
        COALESCE(SUM(stock * purchase_price), 0)::bigint AS total_cost_value,
        COALESCE(SUM(stock * selling_price), 0)::bigint AS total_retail_value
      FROM products
    `);
    const inventoryStats = inventoryStatsRes.rows[0] || {
      total_products: 0,
      total_cost_value: 0,
      total_retail_value: 0
    };

    // Recent 10 invoices
    const recentInvoicesRes = await db.query(`
      SELECT 
        i.id, i.invoice_no, i.final_total, i.net_profit, i.created_at,
        u.name AS customer_name, u.mobile AS customer_mobile
      FROM invoices i
      JOIN users u ON i.user_id = u.id
      ORDER BY i.id DESC
      LIMIT 10
    `);
    const recentInvoices = recentInvoicesRes.rows;

    res.json({
      success: true,
      today: todayStats,
      lifetime: totalStats,
      users: userStats,
      inventory: inventoryStats,
      lowStock: lowStockProducts,
      recentInvoices,
      data: {
        today: todayStats,
        lifetime: totalStats,
        users: userStats,
        inventory: inventoryStats,
        lowStock: lowStockProducts,
        recentInvoices
      }
    });
  } catch (err) {
    console.error("Route Error:", err);
    res.status(500).json({ success: false, error: err.message, code: err.code || 'INTERNAL_ERROR', message: err.message });
  }
});

// GET /api/reports/sales - sales report with date filter
router.get('/sales', async (req, res) => {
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
      query += ` WHERE DATE(i.created_at) BETWEEN $1::date AND $2::date`;
      params.push(from, to);
    } else if (from) {
      query += ` WHERE DATE(i.created_at) >= $1::date`;
      params.push(from);
    } else if (to) {
      query += ` WHERE DATE(i.created_at) <= $1::date`;
      params.push(to);
    }

    query += ` ORDER BY i.id DESC`;

    const result = await db.query(query, params);
    res.json(result.rows);
  } catch (err) {
    console.error("Route Error:", err);
    res.status(500).json({ success: false, error: err.message, code: err.code || 'INTERNAL_ERROR', message: err.message });
  }
});

// GET /api/reports/commissions - commission logs
router.get('/commissions', async (req, res) => {
  if (!isMlmEnabled()) {
    return res.status(403).json({
      success: false,
      code: 'FEATURE_DISABLED',
      error: 'Five-Level MLM System is currently disabled in Settings.',
      message: 'Five-Level MLM System is currently disabled in Settings.'
    });
  }
  try {
    const result = await db.query(`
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
    `);

    res.json(result.rows);
  } catch (err) {
    console.error("Route Error:", err);
    res.status(500).json({ success: false, error: err.message, code: err.code || 'INTERNAL_ERROR', message: err.message });
  }
});

// GET /api/reports/gst - GST slab breakdown
router.get('/gst', async (req, res) => {
  try {
    const result = await db.query(`
      SELECT 
        ii.gst_rate,
        COUNT(ii.id)::int AS item_count,
        SUM(ii.item_subtotal)::bigint AS taxable_amount,
        SUM(ii.item_gst)::bigint AS total_gst_amount,
        (SUM(ii.item_gst) / 2)::bigint AS cgst_amount,
        (SUM(ii.item_gst) / 2)::bigint AS sgst_amount,
        SUM(ii.item_total)::bigint AS total_with_gst
      FROM invoice_items ii
      GROUP BY ii.gst_rate
      ORDER BY ii.gst_rate ASC
    `);

    res.json(result.rows);
  } catch (err) {
    console.error("Route Error:", err);
    res.status(500).json({ success: false, error: err.message, code: err.code || 'INTERNAL_ERROR', message: err.message });
  }
});

// GET /api/v1/reports/settings/storage - Live database storage metrics
router.get('/settings/storage', async (req, res) => {
  try {
    const pool = db;
    const result = await pool.query("SELECT pg_database_size(current_database()) AS used_bytes");
    res.json({ used_bytes: parseInt(result.rows[0].used_bytes), limit_bytes: 524288000 });
  } catch (err) {
    console.error("Storage Query Error:", err);
    res.status(500).json({ success: false, error: err.message, code: err.code || 'INTERNAL_ERROR', message: err.message });
  }
});

module.exports = router;
