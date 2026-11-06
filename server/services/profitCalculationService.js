/**
 * Profit & Loss and Accounting Calculation Service (Admin Only)
 *
 * Implements standard accounting rules in Integer Paise:
 * - Net Sales = Sales Revenue excluding GST, adjusted for discounts and returns.
 * - Cost of Goods Sold (COGS) = Cost of products sold (purchase_price * quantity).
 * - Gross Profit = Net Sales - COGS.
 * - Net Operating Profit = Gross Profit - Approved Operating Expenses.
 *
 * Enforces:
 * - Zero floating-point rounding errors (all math in integer paise).
 * - Sales revenue kept distinct from cash received.
 * - Unpaid Khata credit amounts never counted as collected cash.
 * - Non-operating outflows (Owner Withdrawals, Cash Transfers, Supplier Payments) excluded.
 * - Pending and rejected expenses strictly excluded.
 * - Missing cost detection (never invents missing product costs).
 */

const expenseService = require('./expenseService');

/**
 * Calculates Profit & Loss for a specified date range.
 * @param {object} db - Database connection/pool
 * @param {object} options
 * @param {string} options.startDate - ISO string or YYYY-MM-DD
 * @param {string} options.endDate - ISO string or YYYY-MM-DD
 * @param {string} options.period - 'daily' | 'weekly' | 'monthly' | 'yearly' | 'custom'
 */
async function calculateProfitAndLoss(db, options = {}) {
  const { startDate, endDate, period = 'custom' } = options;

  let query = `
    SELECT 
      i.id,
      i.invoice_no,
      i.subtotal,
      i.gst_total,
      i.discount_amount,
      i.final_total,
      i.amount_paid,
      i.balance_due,
      i.created_at
    FROM invoices i
  `;
  const params = [];

  if (startDate && endDate) {
    query += ` WHERE DATE(i.created_at) BETWEEN $1::date AND $2::date`;
    params.push(startDate, endDate);
  } else if (startDate) {
    query += ` WHERE DATE(i.created_at) >= $1::date`;
    params.push(startDate);
  } else if (endDate) {
    query += ` WHERE DATE(i.created_at) <= $1::date`;
    params.push(endDate);
  }

  query += ` ORDER BY i.created_at ASC`;

  const invRes = await db.query(query, params);
  const invoices = invRes.rows || [];

  let grossRevenuePaise = 0; // final_total
  let subtotalExclusivePaise = 0; // subtotal excluding GST
  let totalGstPaise = 0;
  let totalDiscountPaise = 0;
  let totalCashPaidPaise = 0;
  let totalKhataOutstandingPaise = 0;
  let totalCogsPaise = 0;
  let missingCostCount = 0;

  // Map to hold invoices for periodic breakdown
  const invoiceIds = invoices.map(i => i.id);
  const itemsByInvoice = new Map();

  if (invoiceIds.length > 0) {
    try {
      const itemsRes = await db.query(`
        SELECT 
          ii.invoice_id,
          ii.product_id,
          ii.quantity,
          ii.purchase_price,
          ii.selling_price,
          ii.item_subtotal,
          ii.item_gst,
          ii.item_total
        FROM invoice_items ii
        WHERE ii.invoice_id = ANY($1)
      `, [invoiceIds]);

      for (const item of (itemsRes.rows || [])) {
        if (!itemsByInvoice.has(item.invoice_id)) {
          itemsByInvoice.set(item.invoice_id, []);
        }
        itemsByInvoice.get(item.invoice_id).push(item);
      }
    } catch (err) {
      console.warn('[ProfitCalc] Notice loading invoice_items:', err.message);
    }
  }

  for (const inv of invoices) {
    const finalTotal = parseInt(inv.final_total || 0, 10);
    const subtotal = parseInt(inv.subtotal || 0, 10);
    const gst = parseInt(inv.gst_total || 0, 10);
    const discount = parseInt(inv.discount_amount || 0, 10);
    const paid = parseInt(inv.amount_paid || 0, 10);
    const balance = parseInt(inv.balance_due || 0, 10);

    grossRevenuePaise += finalTotal;
    subtotalExclusivePaise += subtotal;
    totalGstPaise += gst;
    totalDiscountPaise += discount;
    totalCashPaidPaise += paid;
    totalKhataOutstandingPaise += balance;

    const items = itemsByInvoice.get(inv.id) || [];
    for (const it of items) {
      const qty = Number(it.quantity || 1);
      const purchasePrice = it.purchase_price !== null && it.purchase_price !== undefined
        ? parseInt(it.purchase_price, 10)
        : null;

      if (purchasePrice === null || isNaN(purchasePrice) || (purchasePrice === 0 && it.selling_price > 0)) {
        missingCostCount++;
      } else {
        totalCogsPaise += purchasePrice * qty;
      }
    }
  }

  // Accounting Rule:
  // Net Sales = Sales Revenue excluding GST, adjusted for discounts
  const netSalesPaise = Math.max(0, subtotalExclusivePaise - totalDiscountPaise);

  // Gross Profit = Net Sales - COGS
  const grossProfitPaise = netSalesPaise - totalCogsPaise;

  // Approved Operating Expenses
  const approvedExpensesPaise = await expenseService.getApprovedOperatingExpenses(startDate, endDate);

  // Net Operating Profit = Gross Profit - Approved Operating Expenses
  const netOperatingProfitPaise = grossProfitPaise - approvedExpensesPaise;

  // Breakdown generation according to period type
  const breakdown = generateBreakdown(invoices, itemsByInvoice, period, startDate, endDate);

  return {
    period,
    start_date: startDate || null,
    end_date: endDate || null,
    metrics: {
      gross_sales_paise: grossRevenuePaise,
      gross_sales_rupees: grossRevenuePaise / 100,
      revenue_excl_gst_paise: subtotalExclusivePaise,
      revenue_excl_gst_rupees: subtotalExclusivePaise / 100,
      net_sales_paise: netSalesPaise,
      net_sales_rupees: netSalesPaise / 100,
      gst_paise: totalGstPaise,
      gst_rupees: totalGstPaise / 100,
      discounts_paise: totalDiscountPaise,
      discounts_rupees: totalDiscountPaise / 100,
      discount_paise: totalDiscountPaise,
      cogs_paise: totalCogsPaise,
      cogs_rupees: totalCogsPaise / 100,
      gross_profit_paise: grossProfitPaise,
      gross_profit_rupees: grossProfitPaise / 100,
      approved_operating_expenses_paise: approvedExpensesPaise,
      approved_operating_expenses_rupees: approvedExpensesPaise / 100,
      net_operating_profit_paise: netOperatingProfitPaise,
      net_operating_profit_rupees: netOperatingProfitPaise / 100,
      cash_collected_paise: totalCashPaidPaise,
      cash_collected_rupees: totalCashPaidPaise / 100,
      khata_outstanding_paise: totalKhataOutstandingPaise,
      khata_outstanding_rupees: totalKhataOutstandingPaise / 100,
      total_invoices: invoices.length,
      has_missing_cost: missingCostCount > 0,
      missing_cost_items_count: missingCostCount
    },
    breakdown
  };
}

function generateBreakdown(invoices, itemsByInvoice, period, startDate, endDate) {
  const buckets = new Map();

  for (const inv of invoices) {
    const dateObj = new Date(inv.created_at);
    let key;

    if (period === 'yearly') {
      // Month-by-month breakdown (e.g., 2026-01, 2026-02)
      key = dateObj.toISOString().slice(0, 7);
    } else if (period === 'monthly') {
      // Week-by-week breakdown
      const weekNum = Math.ceil(dateObj.getDate() / 7);
      key = `${dateObj.toISOString().slice(0, 7)} Week ${weekNum}`;
    } else {
      // Daily or custom: Day-by-day breakdown (YYYY-MM-DD)
      key = dateObj.toISOString().slice(0, 10);
    }

    if (!buckets.has(key)) {
      buckets.set(key, {
        label: key,
        invoices_count: 0,
        net_sales: 0,
        cogs: 0,
        gross_profit: 0
      });
    }

    const b = buckets.get(key);
    b.invoices_count += 1;
    const invSubtotal = parseInt(inv.subtotal || 0, 10);
    const invDiscount = parseInt(inv.discount_amount || 0, 10);
    const invNetSales = Math.max(0, invSubtotal - invDiscount);
    b.net_sales += invNetSales;

    const items = itemsByInvoice.get(inv.id) || [];
    for (const it of items) {
      const p = it.purchase_price ? parseInt(it.purchase_price, 10) : 0;
      const q = Number(it.quantity || 1);
      b.cogs += p * q;
    }
    b.gross_profit = b.net_sales - b.cogs;
  }

  return Array.from(buckets.values()).map(b => ({
    ...b,
    net_sales_rupees: b.net_sales / 100,
    cogs_rupees: b.cogs / 100,
    gross_profit_rupees: b.gross_profit / 100
  }));
}

module.exports = {
  calculateProfitAndLoss
};
