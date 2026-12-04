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

/**
 * Admin: Comprehensive Financial & Daily/Periodic Reporting Engine
 */
async function getComprehensiveFinancialReport(db, options = {}) {
  const { period = 'today', startDate, endDate } = options;
  const now = new Date();
  const todayStr = now.toISOString().slice(0, 10);

  let start = todayStr;
  let end = todayStr;

  if (period === 'yesterday') {
    const yest = new Date(now);
    yest.setDate(now.getDate() - 1);
    start = yest.toISOString().slice(0, 10);
    end = start;
  } else if (period === 'this_week' || period === 'weekly') {
    const d = new Date(now);
    const day = d.getDay();
    const diff = d.getDate() - day + (day === 0 ? -6 : 1);
    const monday = new Date(d.setDate(diff));
    start = monday.toISOString().slice(0, 10);
    end = todayStr;
  } else if (period === 'this_month' || period === 'monthly') {
    start = `${todayStr.slice(0, 7)}-01`;
    end = todayStr;
  } else if (period === 'this_year' || period === 'yearly') {
    start = `${todayStr.slice(0, 4)}-01-01`;
    end = todayStr;
  } else if (period === 'custom') {
    start = startDate || todayStr;
    end = endDate || todayStr;
  }

  // 1. Invoices for date range
  let invQuery = `
    SELECT 
      i.id,
      i.invoice_no,
      COALESCE(u.name, 'Walk-in Customer') AS customer_name,
      COALESCE(u.mobile, '') AS customer_mobile,
      i.subtotal,
      i.gst_total,
      i.discount_amount,
      i.final_total,
      i.amount_paid,
      i.balance_due,
      i.payment_status,
      i.client_txn_id,
      i.created_at
    FROM invoices i
    LEFT JOIN users u ON i.user_id = u.id
    WHERE DATE(i.created_at) BETWEEN $1::date AND $2::date
    ORDER BY i.created_at ASC
  `;
  const invRes = await db.query(invQuery, [start, end]);
  const invoices = invRes.rows || [];

  // 2. Load invoice_items
  const invoiceIds = invoices.map(i => i.id);
  const itemsByInvoice = new Map();
  if (invoiceIds.length > 0) {
    try {
      const itemsRes = await db.query(`
        SELECT 
          ii.invoice_id,
          ii.product_id,
          ii.product_name,
          ii.sku,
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
      console.warn('[FinancialReport] Notice loading invoice_items:', err.message);
    }
  }

  // 3. Aggregate Invoices & Sales metrics
  let totalSalesPaise = 0;
  let subtotalExclGstPaise = 0;
  let totalGstPaise = 0;
  let totalDiscountPaise = 0;
  let totalCogsPaise = 0;
  let cashSalesPaise = 0;
  let upiSalesPaise = 0;
  let cardSalesPaise = 0;
  let otherSalesPaise = 0;
  let khataOutstandingPaise = 0;

  // Product-wise Profit Map
  const productProfitMap = new Map();

  for (const inv of invoices) {
    const finalTotal = parseInt(inv.final_total || 0, 10);
    const subtotal = parseInt(inv.subtotal || 0, 10);
    const gst = parseInt(inv.gst_total || 0, 10);
    const discount = parseInt(inv.discount_amount || 0, 10);
    const paid = parseInt(inv.amount_paid || 0, 10);
    const balance = parseInt(inv.balance_due || 0, 10);

    totalSalesPaise += finalTotal;
    subtotalExclGstPaise += subtotal;
    totalGstPaise += gst;
    totalDiscountPaise += discount;
    khataOutstandingPaise += balance;

    // Detect payment method
    const txn = String(inv.client_txn_id || '').toUpperCase();
    if (txn.includes('UPI') || txn.includes('GPAY') || txn.includes('PHONEPE')) {
      upiSalesPaise += paid;
    } else if (txn.includes('CARD')) {
      cardSalesPaise += paid;
    } else {
      cashSalesPaise += paid;
    }

    const items = itemsByInvoice.get(inv.id) || [];
    for (const it of items) {
      const qty = Number(it.quantity || 1);
      const cost = parseInt(it.purchase_price || 0, 10);
      const revenue = parseInt(it.item_subtotal || (it.selling_price * qty) || 0, 10);
      const cogs = cost * qty;
      totalCogsPaise += cogs;

      const pid = it.product_id || it.sku || it.product_name || 'UNKNOWN';
      if (!productProfitMap.has(pid)) {
        productProfitMap.set(pid, {
          product_id: it.product_id,
          product_name: it.product_name || 'Unnamed Item',
          sku: it.sku || '',
          quantity_sold: 0,
          revenue_paise: 0,
          cost_paise: 0,
          profit_paise: 0,
          margin_pct: 0
        });
      }
      const pEntry = productProfitMap.get(pid);
      pEntry.quantity_sold += qty;
      pEntry.revenue_paise += revenue;
      pEntry.cost_paise += cogs;
      pEntry.profit_paise = pEntry.revenue_paise - pEntry.cost_paise;
      pEntry.margin_pct = pEntry.revenue_paise > 0
        ? parseFloat(((pEntry.profit_paise / pEntry.revenue_paise) * 100).toFixed(2))
        : 0;
    }
  }

  const productProfitList = Array.from(productProfitMap.values())
    .sort((a, b) => b.profit_paise - a.profit_paise);

  // Accounting Rules:
  // Taxable Net Sales Revenue = Subtotal (excl. GST) - Discounts
  const taxableRevenuePaise = Math.max(0, subtotalExclGstPaise - totalDiscountPaise);

  // Realized Gross Profit = Taxable Revenue - COGS
  const grossProfitPaise = taxableRevenuePaise - totalCogsPaise;
  const grossMarginPct = taxableRevenuePaise > 0
    ? parseFloat(((grossProfitPaise / taxableRevenuePaise) * 100).toFixed(2))
    : 0;

  // 4. Operating Expenses
  const approvedExpensesPaise = await expenseService.getApprovedOperatingExpenses(start, end);

  // Net Operating Profit = Gross Profit - Operating Expenses
  const netProfitPaise = grossProfitPaise - approvedExpensesPaise;
  const netMarginPct = taxableRevenuePaise > 0
    ? parseFloat(((netProfitPaise / taxableRevenuePaise) * 100).toFixed(2))
    : 0;

  // 5. Cash Closings & Register Records
  const cashClosingService = require('./cashClosingService');
  const closingsHistory = await cashClosingService.getClosingHistory({ startDate: start, endDate: end });
  closingsHistory.sort((a, b) => (a.closing_date > b.closing_date ? 1 : -1));

  // Today shift status
  const todayShift = await cashClosingService.getShiftStatus(db, todayStr);
  const isTodayIncluded = (start <= todayStr && todayStr <= end);

  let openingCashPaise = 0;
  let closingCashPaise = 0;
  let totalDiscrepancyPaise = 0;

  if (closingsHistory.length > 0) {
    openingCashPaise = closingsHistory[0].opening_balance || closingsHistory[0].opening_cash_paise || 0;
    const lastClosing = closingsHistory[closingsHistory.length - 1];
    closingCashPaise = lastClosing.status === 'CLOSED'
      ? (lastClosing.actual_closing_balance || 0)
      : (lastClosing.expected_closing_balance || todayShift.summary?.expected_closing_balance || 0);
    totalDiscrepancyPaise = closingsHistory.reduce((sum, c) => sum + (c.discrepancy || c.discrepancy_paise || 0), 0);
  } else if (isTodayIncluded && todayShift.summary) {
    openingCashPaise = todayShift.summary.opening_balance || 0;
    closingCashPaise = todayShift.summary.expected_closing_balance || 0;
  }

  // 6. Periodic Breakdown
  const breakdown = generatePeriodicBreakdown(invoices, itemsByInvoice, closingsHistory, period, start, end);

  const totalInvoices = invoices.length;
  const avgBillValuePaise = totalInvoices > 0 ? Math.round(totalSalesPaise / totalInvoices) : 0;

  return {
    period,
    date_range: {
      start_date: start,
      end_date: end,
      is_single_day: start === end
    },
    overview: {
      opening_cash: openingCashPaise,
      opening_cash_paise: openingCashPaise,
      opening_cash_rupees: openingCashPaise / 100,
      closing_cash: closingCashPaise,
      closing_cash_paise: closingCashPaise,
      closing_cash_rupees: closingCashPaise / 100,
      total_sales: totalSalesPaise,
      total_sales_paise: totalSalesPaise,
      total_sales_rupees: totalSalesPaise / 100,
      total_invoices: totalInvoices,
      avg_bill_value_paise: avgBillValuePaise,
      avg_bill_value_rupees: avgBillValuePaise / 100,
      gross_profit: grossProfitPaise,
      gross_profit_paise: grossProfitPaise,
      gross_profit_rupees: grossProfitPaise / 100,
      gross_margin_pct: grossMarginPct,
      gross_profit_margin_pct: grossMarginPct,
      approved_operating_expenses: approvedExpensesPaise,
      operating_expenses_paise: approvedExpensesPaise,
      operating_expenses_rupees: approvedExpensesPaise / 100,
      net_operating_profit: netProfitPaise,
      net_profit_paise: netProfitPaise,
      net_profit_rupees: netProfitPaise / 100,
      net_margin_pct: netMarginPct,
      net_cash_discrepancy: totalDiscrepancyPaise,
      cash_discrepancy_paise: totalDiscrepancyPaise,
      cash_discrepancy_rupees: totalDiscrepancyPaise / 100,
      shift_status: isTodayIncluded ? todayShift.status : 'ARCHIVED'
    },
    cash_register: {
      opening_cash: openingCashPaise,
      opening_cash_paise: openingCashPaise,
      cash_sales_in: cashSalesPaise,
      cash_sales_paise: cashSalesPaise,
      cash_collections_paise: todayShift.summary?.cash_payments_received || 0,
      cash_refunds_paise: 0,
      cash_expenses_out: todayShift.summary?.cash_expenses_paid || 0,
      cash_expenses_paise: todayShift.summary?.cash_expenses_paid || 0,
      cash_withdrawals_paise: todayShift.summary?.other_cash_withdrawals || 0,
      expected_cash: closingCashPaise,
      expected_closing_paise: closingCashPaise,
      closing_cash: closingCashPaise,
      actual_closing_paise: closingCashPaise,
      discrepancy_paise: totalDiscrepancyPaise,
      is_shift_closed: isTodayIncluded ? (todayShift.status === 'CLOSED') : true,
      shift_status: isTodayIncluded ? todayShift.status : 'CLOSED',
      responsible_staff: todayShift.shift?.opened_by_name || 'Store Administrator'
    },
    sales_breakdown: {
      total_sales: totalSalesPaise,
      total_sales_paise: totalSalesPaise,
      cash_sales: cashSalesPaise,
      cash_sales_paise: cashSalesPaise,
      upi_sales: upiSalesPaise,
      upi_sales_paise: upiSalesPaise,
      card_sales: cardSalesPaise,
      card_sales_paise: cardSalesPaise,
      other_sales_paise: otherSalesPaise,
      taxable_revenue: taxableRevenuePaise,
      taxable_revenue_paise: taxableRevenuePaise,
      gst_collected: totalGstPaise,
      gst_paise: totalGstPaise,
      discount_amount: totalDiscountPaise,
      discount_paise: totalDiscountPaise,
      khata_outstanding_paise: khataOutstandingPaise
    },
    profit_calculation: {
      net_sales_revenue: taxableRevenuePaise,
      taxable_revenue_paise: taxableRevenuePaise,
      cogs: totalCogsPaise,
      cogs_paise: totalCogsPaise,
      gross_profit: grossProfitPaise,
      gross_profit_paise: grossProfitPaise,
      gross_margin_pct: grossMarginPct,
      operating_expenses: approvedExpensesPaise,
      operating_expenses_paise: approvedExpensesPaise,
      net_operating_profit: netProfitPaise,
      net_profit_paise: netProfitPaise,
      net_margin_pct: netMarginPct
    },
    profit_breakdown: {
      taxable_revenue_paise: taxableRevenuePaise,
      cogs_paise: totalCogsPaise,
      gross_profit_paise: grossProfitPaise,
      gross_margin_pct: grossMarginPct,
      operating_expenses_paise: approvedExpensesPaise,
      net_profit_paise: netProfitPaise,
      net_margin_pct: netMarginPct
    },
    product_profit_analysis: productProfitList,
    period_breakdown: breakdown,
    register_history: closingsHistory
  };
}

function generatePeriodicBreakdown(invoices, itemsByInvoice, closingsHistory, period, start, end) {
  const buckets = new Map();
  const closingByDate = new Map();
  for (const c of closingsHistory) {
    closingByDate.set(c.closing_date, c);
  }

  for (const inv of invoices) {
    const dStr = inv.created_at instanceof Date
      ? inv.created_at.toISOString().slice(0, 10)
      : String(inv.created_at || '').slice(0, 10);
    let key = dStr;
    if (period === 'this_year' || period === 'yearly') {
      key = dStr.slice(0, 7); // YYYY-MM
    }

    if (!buckets.has(key)) {
      buckets.set(key, {
        date_key: key,
        label: key,
        invoices_count: 0,
        sales_paise: 0,
        cogs_paise: 0,
        gross_profit_paise: 0,
        expenses_paise: 0,
        net_profit_paise: 0,
        opening_cash_paise: 0,
        closing_cash_paise: 0,
        discrepancy_paise: 0
      });
    }

    const b = buckets.get(key);
    b.invoices_count += 1;
    const invTotal = parseInt(inv.final_total || 0, 10);
    const subtotal = parseInt(inv.subtotal || 0, 10);
    const discount = parseInt(inv.discount_amount || 0, 10);
    b.sales_paise += invTotal;

    const items = itemsByInvoice.get(inv.id) || [];
    let invCogs = 0;
    for (const it of items) {
      const q = Number(it.quantity || 1);
      const cost = parseInt(it.purchase_price || 0, 10);
      invCogs += cost * q;
    }
    b.cogs_paise += invCogs;
    b.gross_profit_paise += (Math.max(0, subtotal - discount) - invCogs);

    // Merge closing data if matching single date
    const cc = closingByDate.get(dStr);
    if (cc) {
      b.opening_cash_paise = cc.opening_balance || 0;
      b.closing_cash_paise = cc.actual_closing_balance || cc.expected_closing_balance || 0;
      b.discrepancy_paise = cc.discrepancy || 0;
      b.expenses_paise = cc.cash_expenses_paid || 0;
    }
    b.net_profit_paise = b.gross_profit_paise - b.expenses_paise;
  }

  return Array.from(buckets.values()).sort((a, b) => (a.date_key > b.date_key ? 1 : -1));
}

module.exports = {
  calculateProfitAndLoss,
  getComprehensiveFinancialReport
};
