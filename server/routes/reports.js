/**
 * Reports & Analytics Router
 *
 * Implements:
 * 1. STAFF PORTAL OPERATIONAL DASHBOARD (/api/reports/staff-dashboard):
 *    - Today's sales total, bills count, products sold, quantity sold.
 *    - Cash sales, UPI sales, other payment methods, payments received, Khata balance.
 *    - Today's Products Sold breakdown (product name, quantity, transactions, sales value).
 *    - STRICT FINANCIAL PRIVACY: Zero profit, zero COGS, zero purchase prices.
 *
 * 2. ADMIN PORTAL FINANCIAL DASHBOARD & P&L (/api/reports/dashboard & /api/reports/profit-loss):
 *    - Complete business financial visibility: Gross sales, Net sales, COGS, Gross profit,
 *      Approved operating expenses, Net operating profit, payment breakdowns, Khata dues.
 *    - Periodic reports (Daily, Weekly, Monthly, Yearly, Custom).
 *    - Strictly Admin only.
 */

const express = require('express');
const router = express.Router();
const db = require('../db');
const { authenticateStaff, requireRole, ROLES, normalizeRole } = require('../middleware/auth');
const { isMlmEnabled } = require('../featureFlags');
const expenseService = require('../services/expenseService');
const { calculateProfitAndLoss } = require('../services/profitCalculationService');

// All reports routes require valid staff authentication
router.use(authenticateStaff);

// ============================================================================
// STAFF OPERATIONAL REPORTING (Permitted for all authenticated staff)
// ============================================================================

// GET /api/reports/staff-dashboard - Operational sales overview & products sold
router.get(['/staff-dashboard', '/staff/daily-sales'], async (req, res) => {
  try {
    const targetDate = req.query.date || new Date().toISOString().slice(0, 10);

    // 1. Invoices overview for target date
    const invoicesRes = await db.query(`
      SELECT 
        id, invoice_no, final_total, amount_paid, balance_due, created_at, user_id
      FROM invoices
      WHERE DATE(created_at) = $1
    `, [targetDate]);
    const invoices = invoicesRes.rows || [];

    let todaySalesPaise = 0;
    let totalCashPaise = 0;
    let totalUpiPaise = 0;
    let totalOtherPaise = 0;
    let totalOrders = invoices.length;

    for (const inv of invoices) {
      const ft = parseInt(inv.final_total || 0, 10);
      const paid = parseInt(inv.amount_paid || 0, 10);
      todaySalesPaise += ft;
      totalCashPaise += paid; // In retail POS mode, default direct checkout collections
    }

    // 2. Payments received today (Khata settlement payments)
    let paymentsReceivedPaise = 0;
    try {
      const payRes = await db.query(`
        SELECT amount_received, payment_note
        FROM invoice_payments
        WHERE DATE(created_at) = $1
      `, [targetDate]);
      if (payRes && payRes.rows) {
        for (const p of payRes.rows) {
          const note = String(p.payment_note || '');
          if (!note.includes('Initial Checkout')) {
            paymentsReceivedPaise += parseInt(p.amount_received || 0, 10);
          }
        }
      }
    } catch (_) {}

    // 3. Outstanding Khata amount across all customers
    let outstandingKhataPaise = 0;
    try {
      const dueRes = await db.query(`
        SELECT COALESCE(SUM(balance_due), 0)::bigint AS total_due
        FROM invoices
        WHERE balance_due > 0
      `);
      if (dueRes && dueRes.rows[0]) {
        outstandingKhataPaise = parseInt(dueRes.rows[0].total_due, 10);
      }
    } catch (_) {}

    // 4. Products sold today (Product name, quantity sold, transactions count, sales value)
    const invoiceIds = invoices.map(i => i.id);
    const productsSoldMap = new Map();
    let totalQuantitySold = 0;

    if (invoiceIds.length > 0) {
      try {
        const itemsRes = await db.query(`
          SELECT 
            ii.product_id,
            ii.product_name,
            ii.quantity,
            ii.item_total
          FROM invoice_items ii
          WHERE ii.invoice_id = ANY($1)
        `, [invoiceIds]);

        for (const item of (itemsRes.rows || [])) {
          const pId = item.product_id;
          const qty = Number(item.quantity || 1);
          const salesVal = parseInt(item.item_total || 0, 10);

          totalQuantitySold += qty;

          if (!productsSoldMap.has(pId)) {
            productsSoldMap.set(pId, {
              product_id: pId,
              product_name: item.product_name || `Product #${pId}`,
              quantity_sold: 0,
              transaction_count: 0,
              sales_amount_paise: 0
            });
          }
          const pRecord = productsSoldMap.get(pId);
          pRecord.quantity_sold += qty;
          pRecord.transaction_count += 1;
          pRecord.sales_amount_paise += salesVal;
        }
      } catch (err) {
        console.warn('[StaffDashboard] Notice querying invoice_items:', err.message);
      }
    }

    const productsSoldList = Array.from(productsSoldMap.values()).map(p => ({
      ...p,
      sales_amount_rupees: p.sales_amount_paise / 100
    }));

    // 5. Recent 10 invoices (Stripped of profit!)
    let recentInvoices = [];
    try {
      const recentRes = await db.query(`
        SELECT 
          i.id, i.invoice_no, i.final_total, i.amount_paid, i.balance_due, i.created_at,
          u.name AS customer_name, u.mobile AS customer_mobile
        FROM invoices i
        JOIN users u ON i.user_id = u.id
        ORDER BY i.id DESC
        LIMIT 10
      `);
      recentInvoices = (recentRes.rows || []).map(r => ({
        id: r.id,
        invoice_no: r.invoice_no,
        customer_name: r.customer_name,
        customer_mobile: r.customer_mobile,
        final_total: parseInt(r.final_total || 0, 10),
        amount_paid: parseInt(r.amount_paid || 0, 10),
        balance_due: parseInt(r.balance_due || 0, 10),
        created_at: r.created_at
        // Notice: net_profit and purchase_price are strictly omitted
      }));
    } catch (_) {}

    res.json({
      success: true,
      date: targetDate,
      metrics: {
        today_sales_paise: todaySalesPaise,
        today_sales_rupees: todaySalesPaise / 100,
        total_orders: totalOrders,
        total_products_sold: productsSoldMap.size,
        total_quantity_sold: totalQuantitySold,
        cash_sales_paise: totalCashPaise,
        cash_sales_rupees: totalCashPaise / 100,
        upi_sales_paise: totalUpiPaise,
        upi_sales_rupees: totalUpiPaise / 100,
        other_sales_paise: totalOtherPaise,
        other_sales_rupees: totalOtherPaise / 100,
        payments_received_paise: paymentsReceivedPaise,
        payments_received_rupees: paymentsReceivedPaise / 100,
        outstanding_khata_paise: outstandingKhataPaise,
        outstanding_khata_rupees: outstandingKhataPaise / 100
      },
      products_sold: productsSoldList,
      recent_invoices: recentInvoices
    });
  } catch (err) {
    console.error('Staff Dashboard Error:', err.message);
    res.status(500).json({ success: false, message: 'Failed to generate staff dashboard.' });
  }
});

// GET /api/reports/sales - Sales invoices list with date filter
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
    const isStaff = normalizeRole(req.user?.role) === ROLES.CASHIER || normalizeRole(req.user?.role) === 'STAFF';

    let rows = result.rows || [];

    // Financial Privacy Enforcement: Strip profit and MLM fields for Staff
    if (isStaff) {
      rows = rows.map(r => {
        const copy = { ...r };
        delete copy.net_profit;
        delete copy.gross_profit;
        delete copy.dividend_pool;
        return copy;
      });
    }

    res.json(rows);
  } catch (err) {
    console.error("Route Error in /sales:", err);
    res.status(500).json({ success: false, error: err.message, code: err.code || 'INTERNAL_ERROR', message: err.message });
  }
});

// ============================================================================
// ADMIN FINANCIAL REPORTING & P&L (Strictly Admin / Store Manager Only)
// ============================================================================

// GET /api/reports/profit-loss - Comprehensive P&L calculation
router.get('/profit-loss', requireRole([ROLES.ADMIN]), async (req, res) => {
  try {
    const { startDate, from, endDate, to, period } = req.query;
    const pnl = await calculateProfitAndLoss(db, {
      startDate: startDate || from,
      endDate: endDate || to,
      period: period || 'custom'
    });

    res.json({
      success: true,
      data: pnl,
      kpis: pnl.metrics,
      metrics: pnl.metrics,
      breakdown: pnl.breakdown
    });
  } catch (err) {
    console.error('Profit & Loss Calculation Error:', err.message);
    res.status(500).json({ success: false, message: 'Failed to calculate Profit & Loss report.' });
  }
});

// GET /api/reports/dashboard or /api/v1/reports - Admin financial KPI overview
router.get(['/dashboard', '/'], requireRole([ROLES.STORE_MANAGER, ROLES.ADMIN]), async (req, res) => {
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

    // Calculate today's approved operating expenses
    const todayStr = new Date().toISOString().slice(0, 10);
    const todayApprovedExpenses = await expenseService.getApprovedOperatingExpenses(todayStr, todayStr);
    todayStats.approved_operating_expenses = todayApprovedExpenses;
    todayStats.net_operating_profit = todayStats.today_profit - todayApprovedExpenses;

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
    console.error("Route Error in /dashboard:", err);
    res.status(500).json({ success: false, error: err.message, code: err.code || 'INTERNAL_ERROR', message: err.message });
  }
});

// GET /api/reports/commissions - Commission logs (Manager or Admin only)
router.get('/commissions', requireRole([ROLES.STORE_MANAGER, ROLES.ADMIN]), async (req, res) => {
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
    console.error("Route Error in /commissions:", err);
    res.status(500).json({ success: false, error: err.message, code: err.code || 'INTERNAL_ERROR', message: err.message });
  }
});

// GET /api/reports/gst - GST slab breakdown
router.get('/gst', requireRole([ROLES.STORE_MANAGER, ROLES.ADMIN]), async (req, res) => {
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
    console.error("Route Error in /gst:", err);
    res.status(500).json({ success: false, error: err.message, code: err.code || 'INTERNAL_ERROR', message: err.message });
  }
});

// GET /api/v1/reports/settings/storage - Live database storage metrics (Admin only)
router.get('/settings/storage', requireRole([ROLES.ADMIN]), async (req, res) => {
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
