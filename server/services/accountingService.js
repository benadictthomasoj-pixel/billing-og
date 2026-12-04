/**
 * server/services/accountingService.js
 *
 * Daily Cash-Book & Comprehensive Financial Accounting Ledger Engine
 *
 * Modeled after traditional retail accounting cash registers:
 * - Date
 * - Bill number / reference number
 * - Particulars / description
 * - Purchase bill amount
 * - Sales bill amount
 * - Debit-note or return amount
 * - Bill amount received
 * - Credit bill / amount due
 * - Other cash received
 * - Cash amount received
 * - Total amount received
 * - Amount payable
 * - Purchase payment made
 * - Return cash paid
 * - Advance cash paid
 * - Other expenses
 * - Total expenses
 * - Running cash balance
 *
 * Automated transaction aggregation:
 * - Invoices (Sales, Immediate Cash Received, Unpaid Khata Due)
 * - Khata Collections (Other Cash Received)
 * - Expenses (Purchases, Operating Expenses, Outflows)
 * - Stock Movements (Purchases)
 * - Cash Closings (Day Opening Float, Day Closing & Reconciliation Discrepancy)
 * - Manual Adjustments (Accounting Adjustments with Audit Reason)
 */

const fs = require('fs');
const path = require('path');
const { getDataDir } = require('../dataPath');
const expenseService = require('./expenseService');

function formatYMD(date) {
  const d = new Date(date);
  const year = d.getFullYear();
  const month = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

function getNextDayStr(dateStr) {
  if (!dateStr) return '';
  const [year, month, day] = dateStr.split('-').map(Number);
  const d = new Date(Date.UTC(year, month - 1, day));
  d.setUTCDate(d.getUTCDate() + 1);
  return d.toISOString().slice(0, 10);
}

function formatDateTimeDisplay(isoStr) {
  if (!isoStr) return '';
  const d = new Date(isoStr);
  if (isNaN(d.getTime())) return String(isoStr);
  const datePart = d.toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' });
  const timePart = d.toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit', hour12: true }).toLowerCase();
  return `${datePart}, ${timePart}`;
}

function formatDateOnlyDisplay(isoStr) {
  if (!isoStr) return '';
  const d = new Date(isoStr.length === 10 ? `${isoStr}T12:00:00Z` : isoStr);
  if (isNaN(d.getTime())) return String(isoStr);
  return d.toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' });
}

function resolveDateRange(options = {}) {
  const period = options.period || 'today';
  const now = new Date();
  const todayStr = formatYMD(now);

  let startDate = todayStr;
  let endDate = todayStr;

  if (period === 'today') {
    startDate = todayStr;
    endDate = todayStr;
  } else if (period === 'month') {
    startDate = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-01`;
    endDate = todayStr;
  } else if (period === 'year') {
    startDate = `${now.getFullYear()}-01-01`;
    endDate = todayStr;
  } else if (period === 'custom') {
    startDate = options.startDate || options.from || todayStr;
    endDate = options.endDate || options.to || todayStr;
  }

  return { startDate, endDate, period };
}

/**
 * Retrieves the starting cash balance for the beginning of startDate.
 */
async function getOpeningBalance(db, startDate) {
  try {
    // 1. Check if cash_closings has a record for startDate
    const curClosingRes = await db.query(`
      SELECT opening_balance_paise 
      FROM cash_closings 
      WHERE shift_date = $1 
      ORDER BY id ASC LIMIT 1
    `, [startDate]);

    if (curClosingRes.rows.length > 0 && curClosingRes.rows[0].opening_balance_paise !== null) {
      return parseInt(curClosingRes.rows[0].opening_balance_paise, 10);
    }

    // 2. Check local store closings file
    const closingPath = path.join(getDataDir(), 'cash_closings_store.json');
    if (fs.existsSync(closingPath)) {
      try {
        const fileData = JSON.parse(fs.readFileSync(closingPath, 'utf8'));
        const exact = fileData.closings?.find(c => c.closing_date === startDate);
        if (exact && exact.opening_balance !== undefined) {
          return parseInt(exact.opening_balance, 10);
        }
        // Fallback to most recent prior closing
        const prior = fileData.closings?.filter(c => c.closing_date < startDate)
          .sort((a, b) => b.closing_date.localeCompare(a.closing_date))[0];
        if (prior) {
          if (prior.next_day_opening_balance !== undefined) {
            return parseInt(prior.next_day_opening_balance, 10);
          }
          if (prior.actual_closing_balance !== undefined) {
            return parseInt(prior.actual_closing_balance, 10);
          }
        }
      } catch (_) {}
    }

    // 3. Check database prior closing
    const priorClosingRes = await db.query(`
      SELECT closing_balance_paise 
      FROM cash_closings 
      WHERE shift_date < $1 AND closing_balance_paise IS NOT NULL
      ORDER BY shift_date DESC, id DESC LIMIT 1
    `, [startDate]);

    if (priorClosingRes.rows.length > 0) {
      return parseInt(priorClosingRes.rows[0].closing_balance_paise, 10);
    }
  } catch (err) {
    console.warn('[AccountingService] Notice getting opening balance:', err.message);
  }

  return 0;
}

/**
 * Generates the digital daily cash-book & accounting ledger.
 */
async function getLedger(db, options = {}) {
  const { startDate, endDate, period } = resolveDateRange(options);
  const openingBalance = await getOpeningBalance(db, startDate);

  let shiftOpenedAt = null;
  let shiftClosedAt = null;

  try {
    const closingPath = path.join(getDataDir(), 'cash_closings_store.json');
    if (fs.existsSync(closingPath)) {
      const fileData = JSON.parse(fs.readFileSync(closingPath, 'utf8'));
      const startClosing = fileData.closings?.find(c => c.closing_date === startDate);
      const startShift = fileData.shifts?.find(s => s.shift_date === startDate);
      shiftOpenedAt = startClosing?.opened_at || startShift?.opened_at || null;

      const endClosing = fileData.closings?.find(c => c.closing_date === endDate);
      if (endClosing) {
        shiftClosedAt = endClosing.closed_at || null;
      }
    }
  } catch (_) {}

  const entries = [];

  // 1. Shift Opening Balance Entry
  const formattedOpenedDateTime = shiftOpenedAt ? formatDateTimeDisplay(shiftOpenedAt) : null;
  const openingSubtext = formattedOpenedDateTime ? ` - Opened: ${formattedOpenedDateTime}` : '';

  entries.push({
    id: `OPENING-${startDate}`,
    timestamp: shiftOpenedAt ? new Date(shiftOpenedAt) : new Date(`${startDate}T00:00:00.000Z`),
    date: startDate,
    ref_no: `FLOAT-${startDate}`,
    particulars: `Opening Cash Balance (Drawer Float)${openingSubtext}`,
    entry_category: 'OPENING_FLOAT',
    type: 'SHIFT_OPENING',
    source_id: null,
    is_automated: true,
    purchase_bill_amount: 0,
    sales_bill_amount: 0,
    debit_note_amount: 0,
    bill_amount_received: 0,
    credit_bill_amount: 0,
    other_cash_received: openingBalance,
    cash_amount_received: openingBalance,
    total_amount_received: openingBalance,
    amount_payable: 0,
    purchase_payment_made: 0,
    return_cash_paid: 0,
    advance_cash_paid: 0,
    other_expenses: 0,
    total_expenses: 0,
    is_opening: true
  });

  // 2. Automated Sales Invoices (Completed Sales)
  try {
    const invRes = await db.query(`
      SELECT 
        i.id,
        i.invoice_no,
        i.user_id,
        i.subtotal,
        i.gst_total,
        i.discount_amount,
        i.final_total,
        i.amount_paid,
        i.balance_due,
        i.payment_status,
        i.created_at,
        u.name AS customer_name,
        u.mobile AS customer_mobile
      FROM invoices i
      LEFT JOIN users u ON i.user_id = u.id
      WHERE DATE(i.created_at) BETWEEN $1::date AND $2::date
      ORDER BY i.created_at ASC, i.id ASC
    `, [startDate, endDate]);

    for (const inv of invRes.rows) {
      const finalTotal = parseInt(inv.final_total || 0, 10);
      const amountPaid = parseInt(inv.amount_paid || 0, 10);
      const balanceDue = parseInt(inv.balance_due || 0, 10);
      const custName = inv.customer_name ? `${inv.customer_name} (${inv.customer_mobile || ''})`.trim() : 'Walk-in Customer';

      entries.push({
        id: `INV-${inv.id}`,
        timestamp: new Date(inv.created_at),
        date: formatYMD(inv.created_at),
        ref_no: inv.invoice_no,
        particulars: `Sales Bill - ${custName}`,
        entry_category: 'SALES_BILL',
        type: 'SALES_BILL',
        source_id: inv.id,
        customer_name: custName,
        payment_status: inv.payment_status,
        is_automated: true,
        purchase_bill_amount: 0,
        sales_bill_amount: finalTotal,
        debit_note_amount: 0,
        bill_amount_received: amountPaid,
        credit_bill_amount: balanceDue,
        other_cash_received: 0,
        cash_amount_received: amountPaid,
        total_amount_received: amountPaid,
        amount_payable: 0,
        purchase_payment_made: 0,
        return_cash_paid: 0,
        advance_cash_paid: 0,
        other_expenses: 0,
        total_expenses: 0
      });
    }
  } catch (err) {
    console.error('[AccountingService] Error querying invoices:', err.message);
  }

  // 3. Automated Khata Dues Collections (Payments against past invoices)
  try {
    const payRes = await db.query(`
      SELECT 
        p.id,
        p.invoice_id,
        p.user_id,
        p.amount_received,
        p.payment_note,
        p.payment_date,
        i.invoice_no,
        u.name AS customer_name,
        u.mobile AS customer_mobile
      FROM invoice_payments p
      LEFT JOIN invoices i ON p.invoice_id = i.id
      LEFT JOIN users u ON p.user_id = u.id
      WHERE DATE(p.payment_date) BETWEEN $1::date AND $2::date
      ORDER BY p.payment_date ASC, p.id ASC
    `, [startDate, endDate]);

    for (const p of payRes.rows) {
      const note = String(p.payment_note || '');
      // Exclude initial checkout payments (already represented in invoices.amount_paid)
      if (note.includes('Initial Checkout')) {
        continue;
      }

      const received = parseInt(p.amount_received || 0, 10);
      const custName = p.customer_name ? `${p.customer_name}` : 'Customer';

      entries.push({
        id: `PAY-${p.id}`,
        timestamp: new Date(p.payment_date || new Date()),
        date: formatYMD(p.payment_date || new Date()),
        ref_no: `PAY-${p.id}`,
        particulars: `Khata Dues Collection - ${custName} (${note || 'Dues collection'}) [Bill: ${p.invoice_no || p.invoice_id}]`,
        entry_category: 'KHATA_COLLECTION',
        type: 'KHATA_COLLECTION',
        source_id: p.id,
        invoice_id: p.invoice_id,
        is_automated: true,
        purchase_bill_amount: 0,
        sales_bill_amount: 0,
        debit_note_amount: 0,
        bill_amount_received: 0,
        credit_bill_amount: 0,
        other_cash_received: received,
        cash_amount_received: received,
        total_amount_received: received,
        amount_payable: 0,
        purchase_payment_made: 0,
        return_cash_paid: 0,
        advance_cash_paid: 0,
        other_expenses: 0,
        total_expenses: 0
      });
    }
  } catch (err) {
    console.error('[AccountingService] Error querying invoice_payments:', err.message);
  }

  // 4. Automated Approved Expenses & Cash Outflows
  try {
    const expRes = await db.query(`
      SELECT 
        id,
        expense_uid,
        date_time,
        category,
        description,
        amount_paise,
        payment_mode,
        classification,
        created_by_name
      FROM expenses
      WHERE status = 'APPROVED'
        AND DATE(date_time) BETWEEN $1::date AND $2::date
      ORDER BY date_time ASC, id ASC
    `, [startDate, endDate]);

    for (const exp of expRes.rows) {
      const amt = parseInt(exp.amount_paise || 0, 10);
      const catUpper = String(exp.category || '').toUpperCase();
      const isPurchase = catUpper === 'PURCHASE' || catUpper === 'STOCK' || catUpper === 'SUPPLIER';
      const isNonOperating = String(exp.classification || '').toUpperCase() === 'NON_OPERATING_OUTFLOW';

      const purchasePaid = isPurchase ? amt : 0;
      const advancePaid = isNonOperating ? amt : 0;
      const otherExp = (!isPurchase && !isNonOperating) ? amt : 0;

      entries.push({
        id: `EXP-${exp.id}`,
        timestamp: new Date(exp.date_time),
        date: formatYMD(exp.date_time),
        ref_no: exp.expense_uid || `EXP-${exp.id}`,
        particulars: `[${exp.category}] ${exp.description || 'Shop expense'} (Paid by: ${exp.payment_mode})`,
        entry_category: 'EXPENSE',
        type: 'EXPENSE',
        source_id: exp.id,
        payment_mode: exp.payment_mode,
        is_automated: true,
        purchase_bill_amount: isPurchase ? amt : 0,
        sales_bill_amount: 0,
        debit_note_amount: 0,
        bill_amount_received: 0,
        credit_bill_amount: 0,
        other_cash_received: 0,
        cash_amount_received: 0,
        total_amount_received: 0,
        amount_payable: 0,
        purchase_payment_made: purchasePaid,
        return_cash_paid: 0,
        advance_cash_paid: advancePaid,
        other_expenses: otherExp,
        total_expenses: amt
      });
    }
  } catch (err) {
    console.error('[AccountingService] Error querying expenses:', err.message);
  }

  // 5. Stock Additions / Purchases from Stock Movement Store
  try {
    const stockPath = path.join(getDataDir(), 'stock_movements_store.json');
    if (fs.existsSync(stockPath)) {
      const stockStore = JSON.parse(fs.readFileSync(stockPath, 'utf8'));
      if (Array.isArray(stockStore.movements)) {
        for (const mov of stockStore.movements) {
          const movDate = mov.created_at ? formatYMD(mov.created_at) : '';
          if (movDate >= startDate && movDate <= endDate) {
            const qty = Math.abs(Number(mov.quantity_changed || mov.quantity || 0));
            const cost = Number(mov.purchase_price || mov.purchasePrice || 0);
            const totalCostPaise = Math.round(cost * qty);

            if (totalCostPaise > 0 && mov.movement_type === 'ADDITION') {
              entries.push({
                id: `STK-${mov.id}`,
                timestamp: new Date(mov.created_at),
                date: movDate,
                ref_no: `STK-${mov.id}`,
                particulars: `Stock Purchase - ${mov.product_name} (${qty} units @ ₹${(cost / 100).toFixed(2)})`,
                entry_category: 'PURCHASE',
                type: 'STOCK_PURCHASE',
                source_id: mov.id,
                is_automated: true,
                purchase_bill_amount: totalCostPaise,
                sales_bill_amount: 0,
                debit_note_amount: 0,
                bill_amount_received: 0,
                credit_bill_amount: 0,
                other_cash_received: 0,
                cash_amount_received: 0,
                total_amount_received: 0,
                amount_payable: totalCostPaise,
                purchase_payment_made: 0,
                return_cash_paid: 0,
                advance_cash_paid: 0,
                other_expenses: 0,
                total_expenses: 0
              });
            }
          }
        }
      }
    }
  } catch (err) {
    console.warn('[AccountingService] Notice reading stock movements:', err.message);
  }

  // 6. Manual Accounting Adjustments (Audit-logged)
  try {
    const adjRes = await db.query(`
      SELECT 
        id,
        adjustment_uid,
        entry_date,
        entry_type,
        category,
        amount_paise,
        reference_no,
        description,
        reason,
        created_by_name,
        created_at
      FROM accounting_adjustments
      WHERE entry_date BETWEEN $1::date AND $2::date
      ORDER BY entry_date ASC, id ASC
    `, [startDate, endDate]);

    for (const adj of adjRes.rows) {
      const amt = parseInt(adj.amount_paise || 0, 10);
      const isIncoming = String(adj.entry_type).toUpperCase() === 'INCOMING';

      entries.push({
        id: `ADJ-${adj.id}`,
        timestamp: new Date(adj.created_at || `${formatYMD(adj.entry_date)}T12:00:00Z`),
        date: formatYMD(adj.entry_date),
        ref_no: adj.reference_no || adj.adjustment_uid,
        particulars: `[Adjustment: ${adj.category}] ${adj.description} (Reason: ${adj.reason})`,
        entry_category: adj.category,
        type: 'MANUAL_ADJUSTMENT',
        source_id: adj.id,
        created_by_name: adj.created_by_name,
        reason: adj.reason,
        is_automated: false,
        purchase_bill_amount: 0,
        sales_bill_amount: 0,
        debit_note_amount: 0,
        bill_amount_received: 0,
        credit_bill_amount: 0,
        other_cash_received: isIncoming ? amt : 0,
        cash_amount_received: isIncoming ? amt : 0,
        total_amount_received: isIncoming ? amt : 0,
        amount_payable: 0,
        purchase_payment_made: 0,
        return_cash_paid: 0,
        advance_cash_paid: 0,
        other_expenses: !isIncoming ? amt : 0,
        total_expenses: !isIncoming ? amt : 0
      });
    }
  } catch (err) {
    console.error('[AccountingService] Error querying accounting_adjustments:', err.message);
  }

  // 7. Sort entries chronologically: Opening Float first, then by timestamp ASC, then by id ASC
  entries.sort((a, b) => {
    if (a.is_opening && !b.is_opening) return -1;
    if (!a.is_opening && b.is_opening) return 1;
    const timeA = a.timestamp ? a.timestamp.getTime() : 0;
    const timeB = b.timestamp ? b.timestamp.getTime() : 0;
    if (timeA !== timeB) return timeA - timeB;
    return String(a.id).localeCompare(String(b.id));
  });

  // 8. Calculate Running Cash Balance row-by-row
  let runningBal = 0;
  for (let i = 0; i < entries.length; i++) {
    const row = entries[i];
    if (row.is_opening) {
      runningBal = row.cash_amount_received || 0;
    } else {
      const inflow = row.cash_amount_received || row.total_amount_received || 0;
      const outflow = row.total_expenses || 0;
      runningBal = runningBal + inflow - outflow;
    }
    row.running_cash_balance = runningBal;
  }

  // 9. Compute Summary Totals across the active period
  let totalPurchasesBilled = 0;
  let totalSalesBilled = 0;
  let totalSalesReceived = 0;
  let totalCreditDue = 0;
  let totalOtherCash = 0;
  let totalInflows = 0;
  let totalPurchasesPaid = 0;
  let totalAdvancesPaid = 0;
  let totalOtherExpenses = 0;
  let totalOutflows = 0;

  for (const row of entries) {
    if (row.is_opening) continue; // Opening balance is tracked separately

    totalPurchasesBilled += (row.purchase_bill_amount || 0);
    totalSalesBilled += (row.sales_bill_amount || 0);
    totalSalesReceived += (row.bill_amount_received || 0);
    totalCreditDue += (row.credit_bill_amount || 0);
    totalOtherCash += (row.other_cash_received || 0);
    totalInflows += (row.cash_amount_received || row.total_amount_received || 0);
    totalPurchasesPaid += (row.purchase_payment_made || 0);
    totalAdvancesPaid += (row.advance_cash_paid || 0);
    totalOtherExpenses += (row.other_expenses || 0);
    totalOutflows += (row.total_expenses || 0);
  }

  const expectedClosingBalance = openingBalance + totalInflows - totalOutflows;

  // 10. Actual Physical Closing Count from Cash Closing Register
  let actualClosingBalance = null;
  let shiftStatus = 'NOT_CLOSED';

  try {
    const closingRes = await db.query(`
      SELECT closing_balance_paise, status 
      FROM cash_closings 
      WHERE shift_date = $1 
      ORDER BY id DESC LIMIT 1
    `, [endDate]);

    if (closingRes.rows.length > 0 && closingRes.rows[0].closing_balance_paise !== null) {
      actualClosingBalance = parseInt(closingRes.rows[0].closing_balance_paise, 10);
      shiftStatus = closingRes.rows[0].status || 'CLOSED';
    } else {
      // Check local store
      const closingPath = path.join(getDataDir(), 'cash_closings_store.json');
      if (fs.existsSync(closingPath)) {
        const fileData = JSON.parse(fs.readFileSync(closingPath, 'utf8'));
        const exact = fileData.closings?.find(c => c.closing_date === endDate);
        if (exact && exact.actual_closing_balance !== undefined && exact.status === 'CLOSED') {
          actualClosingBalance = parseInt(exact.actual_closing_balance, 10);
          shiftStatus = 'CLOSED';
          if (exact.next_day_opening_balance !== undefined) {
            endClosingNextDayOpening = parseInt(exact.next_day_opening_balance, 10);
          }
        }
      }
    }
  } catch (_) {}

  let endClosingNextDayOpening = null;
  let endClosingOvernightTakenOut = null;
  try {
    const closingPath = path.join(getDataDir(), 'cash_closings_store.json');
    if (fs.existsSync(closingPath)) {
      const fileData = JSON.parse(fs.readFileSync(closingPath, 'utf8'));
      const exact = fileData.closings?.find(c => c.closing_date === endDate);
      if (exact) {
        if (exact.next_day_opening_balance !== undefined) {
          endClosingNextDayOpening = parseInt(exact.next_day_opening_balance, 10);
        }
        if (exact.overnight_cash_taken_out_paise !== undefined) {
          endClosingOvernightTakenOut = parseInt(exact.overnight_cash_taken_out_paise, 10);
        } else if (exact.actual_closing_balance !== undefined && exact.next_day_opening_balance !== undefined) {
          endClosingOvernightTakenOut = Math.max(0, exact.actual_closing_balance - exact.next_day_opening_balance);
        }
      }
    }
  } catch (_) {}

  let discrepancy = 0;
  let discrepancyStatus = 'UNCLOSED';

  if (actualClosingBalance !== null) {
    discrepancy = actualClosingBalance - expectedClosingBalance;
    if (discrepancy === 0) discrepancyStatus = 'BALANCED';
    else if (discrepancy > 0) discrepancyStatus = 'SURPLUS';
    else discrepancyStatus = 'DEFICIT';
  }

  const nextDayDate = getNextDayStr(endDate);
  const nextDayOpening = endClosingNextDayOpening !== null ? endClosingNextDayOpening : (actualClosingBalance !== null ? actualClosingBalance : expectedClosingBalance);
  const overnightTakenOut = endClosingOvernightTakenOut !== null ? endClosingOvernightTakenOut : (actualClosingBalance !== null ? Math.max(0, actualClosingBalance - nextDayOpening) : 0);

  // If shift is closed, add end-of-day closing entry showing next day's opening balance with date
  if (shiftStatus === 'CLOSED' && actualClosingBalance !== null) {
    const formattedClosedDateTime = shiftClosedAt ? formatDateTimeDisplay(shiftClosedAt) : `${endDate} 06:47 pm`;
    const nextDayDateFormatted = formatDateOnlyDisplay(nextDayDate);

    entries.push({
      id: `CLOSING-${endDate}`,
      timestamp: shiftClosedAt ? new Date(shiftClosedAt) : new Date(`${endDate}T23:59:59.000Z`),
      date: endDate,
      ref_no: `CLOSE-${endDate}`,
      particulars: `End of Day Cash Closing (Counted Cash: ₹${(actualClosingBalance / 100).toFixed(2)} | Cash Taken Out: ₹${(overnightTakenOut / 100).toFixed(2)}) - Finalized: ${formattedClosedDateTime} • Next Day (${nextDayDateFormatted}) Opening Balance: ₹${(nextDayOpening / 100).toFixed(2)}`,
      entry_category: 'CASH_CLOSING',
      type: 'CASH_CLOSING',
      source_id: null,
      is_automated: true,
      purchase_bill_amount: 0,
      sales_bill_amount: 0,
      debit_note_amount: 0,
      bill_amount_received: 0,
      credit_bill_amount: 0,
      other_cash_received: 0,
      cash_amount_received: 0,
      total_amount_received: 0,
      amount_payable: 0,
      purchase_payment_made: 0,
      return_cash_paid: 0,
      advance_cash_paid: 0,
      other_expenses: 0,
      total_expenses: 0,
      is_closing: true,
      running_cash_balance: runningBal
    });
  }

  return {
    success: true,
    filter: {
      period,
      start_date: startDate,
      end_date: endDate
    },
    summary_cards: {
      opening_balance_paise: openingBalance,
      opening_balance_rupees: openingBalance / 100,
      opened_at: shiftOpenedAt,
      closed_at: shiftClosedAt,
      next_day_date: nextDayDate,
      next_day_opening_paise: nextDayOpening,
      next_day_opening_rupees: nextDayOpening / 100,
      cash_taken_out_paise: overnightTakenOut,
      cash_taken_out_rupees: overnightTakenOut / 100,
      total_sales_billed_paise: totalSalesBilled,
      total_sales_billed_rupees: totalSalesBilled / 100,
      sales_received_paise: totalSalesReceived,
      sales_received_rupees: totalSalesReceived / 100,
      credit_due_paise: totalCreditDue,
      credit_due_rupees: totalCreditDue / 100,
      other_income_paise: totalOtherCash,
      other_income_rupees: totalOtherCash / 100,
      total_incoming_paise: totalInflows,
      total_incoming_rupees: totalInflows / 100,
      purchases_paise: totalPurchasesBilled,
      purchases_rupees: totalPurchasesBilled / 100,
      purchases_paid_paise: totalPurchasesPaid,
      purchases_paid_rupees: totalPurchasesPaid / 100,
      expenses_paise: totalOtherExpenses,
      expenses_rupees: totalOtherExpenses / 100,
      total_outgoing_paise: totalOutflows,
      total_outgoing_rupees: totalOutflows / 100,
      expected_closing_paise: expectedClosingBalance,
      expected_closing_rupees: expectedClosingBalance / 100,
      actual_closing_paise: actualClosingBalance,
      actual_closing_rupees: actualClosingBalance !== null ? actualClosingBalance / 100 : null,
      discrepancy_paise: discrepancy,
      discrepancy_rupees: discrepancy / 100,
      discrepancy_status: discrepancyStatus,
      shift_status: shiftStatus
    },
    entries
  };
}

/**
 * Creates an authorized manual accounting adjustment.
 */
async function createManualAdjustment(db, data, user) {
  const { category, amount_rupees, amount_paise, entry_date, entry_type, description, reason, reference_no } = data;

  if (!category || !category.trim()) {
    const err = new Error('Accounting category is required.');
    err.status = 400;
    throw err;
  }

  let finalPaise = 0;
  if (amount_paise !== undefined) {
    finalPaise = parseInt(amount_paise, 10);
  } else if (amount_rupees !== undefined) {
    finalPaise = Math.round(Number(amount_rupees) * 100);
  }

  if (isNaN(finalPaise) || finalPaise <= 0) {
    const err = new Error('A valid positive adjustment amount is required.');
    err.status = 400;
    throw err;
  }

  if (!description || !description.trim()) {
    const err = new Error('Description is required for accounting entry.');
    err.status = 400;
    throw err;
  }

  if (!reason || !reason.trim()) {
    const err = new Error('Mandatory administrative reason is required for manual accounting adjustments.');
    err.status = 400;
    err.code = 'MISSING_REASON';
    throw err;
  }

  const validDate = entry_date ? formatYMD(entry_date) : formatYMD(new Date());
  const typeUpper = (entry_type || 'INCOMING').toUpperCase();
  if (typeUpper !== 'INCOMING' && typeUpper !== 'OUTGOING') {
    const err = new Error('entry_type must be either INCOMING or OUTGOING.');
    err.status = 400;
    throw err;
  }

  const uid = `ADJ-${Date.now()}-${Math.floor(Math.random() * 900 + 100)}`;

  const insertRes = await db.query(`
    INSERT INTO accounting_adjustments (
      adjustment_uid, entry_date, entry_type, category, amount_paise, reference_no,
      description, reason, created_by_staff_id, created_by_name
    )
    VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
    RETURNING *
  `, [
    uid,
    validDate,
    typeUpper,
    category.trim(),
    finalPaise,
    reference_no ? reference_no.trim() : null,
    description.trim(),
    reason.trim(),
    String(user?.userId || user?.id || 1),
    String(user?.name || user?.username || 'Store Administrator')
  ]);

  return insertRes.rows[0];
}

/**
 * Drill-down lookup helper: Fetches source transaction details.
 */
async function getDrilldown(db, query = {}) {
  const type = query.type;
  const source_id = query.source_id || query.sourceId;

  if (!type || !source_id) {
    const err = new Error('type and source_id required for drilldown.');
    err.status = 400;
    throw err;
  }

  if (type === 'SALES_BILL') {
    const invRes = await db.query(`
      SELECT i.*, u.name as customer_name, u.mobile as customer_mobile
      FROM invoices i
      LEFT JOIN users u ON i.user_id = u.id
      WHERE i.id = $1
    `, [source_id]);

    if (invRes.rows.length === 0) {
      const err = new Error('Invoice not found.');
      err.status = 404;
      throw err;
    }

    const itemsRes = await db.query(`
      SELECT * FROM invoice_items WHERE invoice_id = $1 ORDER BY id ASC
    `, [source_id]);

    const payRes = await db.query(`
      SELECT * FROM invoice_payments WHERE invoice_id = $1 ORDER BY id ASC
    `, [source_id]);

    return {
      type: 'SALES_BILL',
      invoice: invRes.rows[0],
      items: itemsRes.rows,
      payments: payRes.rows
    };
  }

  if (type === 'EXPENSE') {
    const expRes = await db.query(`
      SELECT * FROM expenses WHERE id = $1
    `, [source_id]);

    if (expRes.rows.length === 0) {
      const err = new Error('Expense record not found.');
      err.status = 404;
      throw err;
    }

    return {
      type: 'EXPENSE',
      expense: expRes.rows[0]
    };
  }

  if (type === 'KHATA_COLLECTION') {
    const payRes = await db.query(`
      SELECT p.*, i.invoice_no, i.final_total, u.name as customer_name, u.mobile as customer_mobile
      FROM invoice_payments p
      LEFT JOIN invoices i ON p.invoice_id = i.id
      LEFT JOIN users u ON p.user_id = u.id
      WHERE p.id = $1
    `, [source_id]);

    if (payRes.rows.length === 0) {
      const err = new Error('Payment record not found.');
      err.status = 404;
      throw err;
    }

    return {
      type: 'KHATA_COLLECTION',
      payment: payRes.rows[0]
    };
  }

  if (type === 'MANUAL_ADJUSTMENT') {
    const adjRes = await db.query(`
      SELECT * FROM accounting_adjustments WHERE id = $1
    `, [source_id]);

    if (adjRes.rows.length === 0) {
      const err = new Error('Adjustment record not found.');
      err.status = 404;
      throw err;
    }

    return {
      type: 'MANUAL_ADJUSTMENT',
      adjustment: adjRes.rows[0]
    };
  }

  throw new Error(`Unsupported drill-down type: ${type}`);
}

module.exports = {
  getLedger,
  createManualAdjustment,
  getDrilldown,
  getOpeningBalance,
  formatYMD
};
