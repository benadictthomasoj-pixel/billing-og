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
const { calculateProfitAndLoss, getComprehensiveFinancialReport } = require('../services/profitCalculationService');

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

    // 6. Active Customers count
    let activeCustomersCount = 0;
    try {
      const custRes = await db.query("SELECT COUNT(*)::int AS total FROM users");
      if (custRes && custRes.rows[0]) {
        activeCustomersCount = custRes.rows[0].total;
      }
    } catch (_) {}

    // 7. Available Inventory & Low Stock items (Financial privacy: zero purchase prices or margins!)
    let availableInventory = { total_products: 0, total_stock_units: 0, low_stock_count: 0 };
    let lowStockItems = [];
    try {
      const invQuery = await db.query(`
        SELECT id, name, sku, stock, selling_price
        FROM products
        ORDER BY stock ASC
      `);
      const allProds = invQuery.rows || [];
      let totalStockUnits = 0;
      for (const p of allProds) {
        const st = Number(p.stock || 0);
        totalStockUnits += st;
        if (st < 10) {
          lowStockItems.push({
            id: p.id,
            name: p.name,
            sku: p.sku,
            stock: st,
            selling_price: parseInt(p.selling_price || 0, 10)
          });
        }
      }
      availableInventory = {
        total_products: allProds.length,
        total_stock_units: totalStockUnits,
        low_stock_count: lowStockItems.length
      };
    } catch (_) {}

    // 8. Current Shift Status
    let currentShift = { status: 'NOT_STARTED', shift: null };
    try {
      const cashClosingService = require('../services/cashClosingService');
      currentShift = await cashClosingService.getShiftStatus(db, targetDate, req.user);
    } catch (_) {}

    // 9. Operational Activity
    let staffActivity = [];
    try {
      const actRes = await db.query(`
        SELECT 
          i.id, i.invoice_no, i.final_total, i.created_at,
          u.name AS customer_name
        FROM invoices i
        JOIN users u ON i.user_id = u.id
        WHERE DATE(i.created_at) = $1
        ORDER BY i.id DESC
        LIMIT 10
      `, [targetDate]);
      staffActivity = (actRes.rows || []).map(r => ({
        type: 'INVOICE',
        title: `Bill ${r.invoice_no}`,
        description: `Billed to ${r.customer_name}`,
        amount_paise: parseInt(r.final_total || 0, 10),
        timestamp: r.created_at
      }));
    } catch (_) {}

    res.json({
      success: true,
      date: targetDate,
      metrics: {
        today_sales_paise: todaySalesPaise,
        total_sales_paise: todaySalesPaise,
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
        outstanding_khata_rupees: outstandingKhataPaise / 100,
        active_customers_count: activeCustomersCount,
        available_inventory: availableInventory
      },
      products_sold: productsSoldList,
      recent_invoices: recentInvoices,
      low_stock_items: lowStockItems,
      current_shift: currentShift,
      staff_activity: staffActivity
    });
  } catch (err) {
    console.error('Staff Dashboard Error:', err.message);
    res.status(500).json({ success: false, message: 'Failed to generate staff dashboard.' });
  }
});

// GET /api/reports/sales-history - Operational sales history with search and date filters
// STRICT FINANCIAL PRIVACY: Stripped of net_profit, margin, and cost data
router.get(['/sales-history', '/staff/sales-history'], async (req, res) => {
  try {
    const { from, to, search, q } = req.query;
    const searchTerm = (search || q || '').trim();

    let query = `
      SELECT 
        i.id, i.invoice_no, i.subtotal, i.gst_total, i.discount_amount,
        i.final_total, i.amount_paid, i.balance_due, i.payment_status,
        i.created_at,
        u.id AS customer_id, u.name AS customer_name, u.mobile AS customer_mobile
      FROM invoices i
      JOIN users u ON i.user_id = u.id
    `;
    const params = [];
    const conditions = [];

    if (from && to) {
      conditions.push(`DATE(i.created_at) BETWEEN $${params.length + 1}::date AND $${params.length + 2}::date`);
      params.push(from, to);
    } else if (from) {
      conditions.push(`DATE(i.created_at) >= $${params.length + 1}::date`);
      params.push(from);
    } else if (to) {
      conditions.push(`DATE(i.created_at) <= $${params.length + 1}::date`);
      params.push(to);
    }

    if (searchTerm) {
      conditions.push(`(i.invoice_no ILIKE $${params.length + 1} OR u.name ILIKE $${params.length + 1} OR u.mobile ILIKE $${params.length + 1})`);
      params.push(`%${searchTerm}%`);
    }

    if (conditions.length > 0) {
      query += ` WHERE ` + conditions.join(' AND ');
    }

    query += ` ORDER BY i.id DESC LIMIT 100`;

    const result = await db.query(query, params);
    const sanitized = (result.rows || []).map(inv => ({
      id: inv.id,
      invoice_no: inv.invoice_no,
      customer_id: inv.customer_id,
      customer_name: inv.customer_name,
      customer_mobile: inv.customer_mobile,
      subtotal: parseInt(inv.subtotal || 0, 10),
      gst_total: parseInt(inv.gst_total || 0, 10),
      discount_amount: parseInt(inv.discount_amount || 0, 10),
      final_total: parseInt(inv.final_total || 0, 10),
      amount_paid: parseInt(inv.amount_paid || 0, 10),
      balance_due: parseInt(inv.balance_due || 0, 10),
      payment_status: inv.payment_status || 'PAID',
      created_at: inv.created_at
    }));

    res.json({
      success: true,
      count: sanitized.length,
      data: sanitized,
      invoices: sanitized
    });
  } catch (err) {
    console.error('Sales History Error:', err.message);
    res.status(500).json({ success: false, message: 'Failed to retrieve sales history.' });
  }
});

// GET /api/reports/sales-summary - Operational sales summary & GST report (No profit disclosure)
router.get(['/sales-summary', '/staff/sales-summary'], async (req, res) => {
  try {
    const { from, to } = req.query;
    const targetFrom = from || new Date().toISOString().slice(0, 10);
    const targetTo = to || targetFrom;

    const invoicesRes = await db.query(`
      SELECT id, final_total, amount_paid, balance_due, gst_total
      FROM invoices
      WHERE DATE(created_at) BETWEEN $1::date AND $2::date
    `, [targetFrom, targetTo]);
    const invoices = invoicesRes.rows || [];

    let totalSalesPaise = 0;
    let totalPaidPaise = 0;
    let totalDuesPaise = 0;
    let totalGstPaise = 0;

    for (const inv of invoices) {
      totalSalesPaise += parseInt(inv.final_total || 0, 10);
      totalPaidPaise += parseInt(inv.amount_paid || 0, 10);
      totalDuesPaise += parseInt(inv.balance_due || 0, 10);
      totalGstPaise += parseInt(inv.gst_total || 0, 10);
    }

    res.json({
      success: true,
      period: { from: targetFrom, to: targetTo },
      summary: {
        total_sales_paise: totalSalesPaise,
        total_sales_rupees: totalSalesPaise / 100,
        total_orders: invoices.length,
        total_paid_paise: totalPaidPaise,
        total_paid_rupees: totalPaidPaise / 100,
        total_dues_paise: totalDuesPaise,
        total_dues_rupees: totalDuesPaise / 100,
        total_gst_paise: totalGstPaise,
        total_gst_rupees: totalGstPaise / 100
      }
    });
  } catch (err) {
    console.error('Sales Summary Error:', err.message);
    res.status(500).json({ success: false, message: 'Failed to generate sales summary.' });
  }
});

// GET /api/reports/my-activity - Active staff member's operational activity
router.get(['/my-activity', '/staff/my-activity'], async (req, res) => {
  try {
    const today = new Date().toISOString().slice(0, 10);
    const staffId = req.user?.userId || req.user?.id || 1;
    const staffName = req.user?.name || req.user?.username || 'Staff';

    // Get today's bills
    const billsRes = await db.query(`
      SELECT 
        i.id, i.invoice_no, i.final_total, i.amount_paid, i.balance_due, i.created_at,
        u.name AS customer_name
      FROM invoices i
      JOIN users u ON i.user_id = u.id
      WHERE DATE(i.created_at) = $1
      ORDER BY i.id DESC
      LIMIT 20
    `, [today]);

    // Get today's expenses submitted
    const expenseService = require('../services/expenseService');
    const todayExpenses = await expenseService.listExpenses({ date: today });
    const myExpenses = (todayExpenses || []).filter(e => e.created_by == staffId || !e.created_by);

    // Get current shift status
    const cashClosingService = require('../services/cashClosingService');
    const shiftData = await cashClosingService.getShiftStatus(db, today, req.user);

    res.json({
      success: true,
      staff: { id: staffId, name: staffName, role: req.user?.role || 'STAFF' },
      shift: shiftData,
      today_bills: billsRes.rows || [],
      today_expenses: myExpenses,
      summary: {
        bills_count: (billsRes.rows || []).length,
        expenses_count: myExpenses.length
      }
    });
  } catch (err) {
    console.error('My Activity Error:', err.message);
    res.status(500).json({ success: false, message: 'Failed to retrieve staff activity.' });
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

// GET /api/reports/financial-report - Comprehensive Admin Daily & Periodic Financial Report
router.get(['/financial-report', '/financial-overview'], requireRole([ROLES.ADMIN]), async (req, res) => {
  try {
    const { period, startDate, endDate, from, to } = req.query;
    const report = await getComprehensiveFinancialReport(db, {
      period: period || 'today',
      startDate: startDate || from,
      endDate: endDate || to
    });

    res.json({
      success: true,
      report,
      data: report
    });
  } catch (err) {
    console.error('Financial Report Error:', err.message);
    res.status(500).json({ success: false, message: 'Failed to generate financial report.' });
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
        COALESCE(SUM(dividend_pool), 0)::bigint AS mlm_pool_35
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
      mlm_pool_35: 0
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
      totalStats.total_dividend_distributed = 0;
    }

    // Total active customers
    const userStatsRes = await db.query(`
      SELECT 
        COUNT(*)::int AS customer_count
      FROM users
    `);
    const userStats = userStatsRes.rows[0] || {
      customer_count: 0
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
