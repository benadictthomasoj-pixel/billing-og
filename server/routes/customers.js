const express = require('express');
const router = express.Router();
const db = require('../db');
const { calculateCommissions, getSponsorLineage } = require('../commissionEngine');
const AIKhataRiskEngine = require('../aiKhataRiskEngine');
const { authenticateStaff, requireRole, ROLES } = require('../middleware/auth');
const financialCoordinator = require('../financialCoordinator');
const { isMlmEnabled, isCustomerNetworkEnabled } = require('../featureFlags');

function formatCustomerForClient(r) {
  if (!r) return r;
  const netEnabled = isCustomerNetworkEnabled();
  return {
    ...r,
    sponsor_id: netEnabled ? r.sponsor_id : null,
    sponsor_name: netEnabled ? r.sponsor_name : null,
    sponsor_mobile: netEnabled ? r.sponsor_mobile : null,
    pending_balance: parseInt(r.pending_balance || 0, 10)
  };
}

// CRITICAL SECURITY CONTROL:
// All customer routes expose sensitive customer PII, phone numbers, and financial balances.
// Require staff authentication (CASHIER, STORE_MANAGER, ADMIN).
router.use(authenticateStaff, requireRole([ROLES.CASHIER, ROLES.STORE_MANAGER, ROLES.ADMIN]));

function maskMobile(mobile) {
  if (!mobile) return '+91 ******0000';
  const clean = mobile.replace(/\D/g, '');
  if (clean.length >= 4) {
    return `+91 ******${clean.slice(-4)}`;
  }
  return `+91 ******`;
}

// GET /api/customers/search or /api/v1/customers/search - Predictive search by name or mobile
router.get('/search', async (req, res) => {
  try {
    const { q } = req.query;
    if (!q || !q.trim()) {
      return res.json([]);
    }

    const raw = q.trim();
    const cleanDigits = raw.replace(/\D/g, '').replace(/^0+/, '');
    const containsTerm = `%${raw}%`;
    const prefixTerm = `${raw}%`;
    const digitTerm = cleanDigits ? `%${cleanDigits}%` : containsTerm;
    const result = await db.query(`
      SELECT 
        u.id, 
        u.name, 
        u.mobile, 
        u.mobile AS mobile_number,
        u.sponsor_id, 
        s.name AS sponsor_name, 
        s.mobile AS sponsor_mobile,
        u.created_at,
        (SELECT COALESCE(SUM(balance_due), 0) FROM invoices WHERE user_id = u.id AND balance_due > 0) AS pending_balance
      FROM users u
      LEFT JOIN users s ON u.sponsor_id = s.id
      WHERE u.name ILIKE $1 OR u.mobile ILIKE $2 OR u.mobile ILIKE $3
      ORDER BY 
        CASE 
          WHEN u.name ILIKE $4 THEN 1 
          WHEN u.mobile ILIKE $5 THEN 2 
          WHEN u.mobile ILIKE $3 THEN 3
          WHEN u.name ILIKE $6 THEN 4 
          ELSE 5 
        END,
        u.id DESC
      LIMIT 10
    `, [containsTerm, containsTerm, digitTerm, prefixTerm, prefixTerm, containsTerm]);

    const sanitized = (result.rows || []).map(formatCustomerForClient);
    res.json(sanitized);
  } catch (err) {
    console.error("Route Error:", err);
    res.status(500).json({ success: false, error: err.message, code: err.code || 'INTERNAL_ERROR', message: err.message });
  }
});

// GET /api/customers - list all customers
router.get('/', async (req, res) => {
  try {
    const { q } = req.query;
    let query = `
      SELECT 
        u.id, 
        u.name, 
        u.mobile, 
        u.sponsor_id, 
        s.name AS sponsor_name, 
        s.mobile AS sponsor_mobile,
        u.created_at,
        (SELECT COALESCE(SUM(balance_due), 0) FROM invoices WHERE user_id = u.id AND balance_due > 0) AS pending_balance
      FROM users u
      LEFT JOIN users s ON u.sponsor_id = s.id
    `;
    let params = [];

    if (q && q.trim()) {
      const raw = q.trim();
      const cleanDigits = raw.replace(/\D/g, '').replace(/^0+/, '');
      const term = `%${raw}%`;
      const digitTerm = cleanDigits ? `%${cleanDigits}%` : term;
      query += ` WHERE u.name ILIKE $1 OR u.mobile ILIKE $2 OR u.mobile ILIKE $3`;
      params = [term, term, digitTerm];
    }

    query += ` ORDER BY u.id DESC`;

    const result = await db.query(query, params);
    const sanitized = (result.rows || []).map(formatCustomerForClient);
    res.json(sanitized);
  } catch (err) {
    console.error("Route Error:", err);
    res.status(500).json({ success: false, error: err.message, code: err.code || 'INTERNAL_ERROR', message: err.message });
  }
});

// GET /api/customers/khata-list or /api/v1/customers/khata-list - List customers with outstanding Khata balances
router.get('/khata-list', async (req, res) => {
  try {
    const { q, search } = req.query;
    const term = (q || search || '').trim();

    let query = `
      SELECT 
        u.id, 
        u.name, 
        u.mobile, 
        COALESCE(SUM(i.balance_due), 0)::bigint AS pending_dues,
        COUNT(i.id)::int AS unpaid_invoices_count,
        MAX(i.created_at) AS last_invoice_date
      FROM users u
      JOIN invoices i ON i.user_id = u.id AND i.balance_due > 0
    `;
    let params = [];

    if (term) {
      const cleanDigits = term.replace(/\D/g, '').replace(/^0+/, '');
      const pattern = `%${term}%`;
      const digitPattern = cleanDigits ? `%${cleanDigits}%` : pattern;
      query += ` WHERE (u.name ILIKE $1 OR u.mobile ILIKE $1 OR u.mobile ILIKE $2) `;
      params = [pattern, digitPattern];
    }

    query += `
      GROUP BY u.id, u.name, u.mobile
      HAVING COALESCE(SUM(i.balance_due), 0) > 0
      ORDER BY pending_dues DESC
    `;

    const result = await db.query(query, params);
    const customers = (result.rows || []).map(r => ({
      id: r.id,
      name: r.name,
      mobile: r.mobile,
      pending_dues: parseInt(r.pending_dues || 0, 10),
      unpaid_invoices_count: parseInt(r.unpaid_invoices_count || 0, 10),
      last_invoice_date: r.last_invoice_date
    }));

    let totalOutstanding = 0;
    for (const c of customers) {
      totalOutstanding += c.pending_dues;
    }

    res.json({
      success: true,
      count: customers.length,
      total_outstanding_paise: totalOutstanding,
      total_outstanding_rupees: totalOutstanding / 100,
      customers: customers,
      data: customers
    });
  } catch (err) {
    console.error("Khata List Route Error:", err);
    res.status(500).json({ success: false, error: err.message, code: err.code || 'INTERNAL_ERROR', message: err.message });
  }
});

// GET /api/customers/mobile/:mobile - quick search by mobile
router.get('/mobile/:mobile', async (req, res) => {
  try {
    const mobile = req.params.mobile.trim();
    const result = await db.query(`
      SELECT 
        u.id, 
        u.name, 
        u.mobile, 
        u.sponsor_id, 
        s.name AS sponsor_name, 
        s.mobile AS sponsor_mobile,
        u.created_at,
        (SELECT COALESCE(SUM(balance_due), 0) FROM invoices WHERE user_id = u.id AND balance_due > 0) AS pending_balance
      FROM users u
      LEFT JOIN users s ON u.sponsor_id = s.id
      WHERE u.mobile = $1 OR u.name ILIKE $2
      ORDER BY CASE WHEN u.mobile = $1 THEN 1 ELSE 2 END
      LIMIT 1
    `, [mobile, `%${mobile}%`]);

    const rawCustomer = result.rows[0];

    if (!rawCustomer) {
      return res.status(404).json({ success: false, error: 'Customer not found', message: 'Customer not found' });
    }

    const customer = formatCustomerForClient(rawCustomer);
    res.json(customer);
  } catch (err) {
    console.error("Route Error:", err);
    res.status(500).json({ success: false, error: err.message, code: err.code || 'INTERNAL_ERROR', message: err.message });
  }
});

// GET /api/customers/:id - get single customer by ID
router.get('/:id', async (req, res) => {
  try {
    const customerId = Number(req.params.id);
    if (!customerId || isNaN(customerId) || customerId <= 0) {
      return res.status(400).json({ success: false, error: 'Invalid customer ID', message: 'Invalid customer ID' });
    }
    const result = await db.query(`
      SELECT 
        u.id, 
        u.name, 
        u.mobile, 
        u.sponsor_id, 
        s.name AS sponsor_name, 
        s.mobile AS sponsor_mobile,
        u.created_at,
        (SELECT COALESCE(SUM(balance_due), 0) FROM invoices WHERE user_id = u.id AND balance_due > 0) AS pending_balance
      FROM users u
      LEFT JOIN users s ON u.sponsor_id = s.id
      WHERE u.id = $1
    `, [customerId]);

    if (result.rows.length === 0) {
      return res.status(404).json({ success: false, error: 'Customer not found', message: 'Customer not found' });
    }

    const customer = formatCustomerForClient(result.rows[0]);

    res.json(customer);
  } catch (err) {
    console.error("Route Error:", err);
    res.status(500).json({ success: false, error: err.message, code: err.code || 'INTERNAL_ERROR', message: err.message });
  }
});

// GET /api/customers/:id/history/summary - Complete purchase and dues summary for a customer
router.get('/:id/history/summary', async (req, res) => {
  try {
    const customerId = Number(req.params.id);
    if (isNaN(customerId) || customerId <= 0) {
      return res.status(400).json({ success: false, error: 'Invalid customer ID', message: 'Invalid customer ID' });
    }

    const customerRes = await db.query(
      'SELECT id, name, mobile, created_at FROM users WHERE id = $1',
      [customerId]
    );

    if (customerRes.rows.length === 0) {
      return res.status(404).json({ success: false, error: 'Customer not found', message: 'Customer not found' });
    }

    const customer = customerRes.rows[0];

    const summaryRes = await db.query(`
      SELECT 
        COUNT(*) AS total_bills,
        COALESCE(SUM(final_total), 0) AS total_purchase_value,
        COALESCE(SUM(amount_paid), 0) AS total_paid,
        COALESCE(SUM(CASE WHEN balance_due > 0 THEN balance_due ELSE 0 END), 0) AS total_outstanding,
        COUNT(CASE WHEN balance_due > 0 THEN 1 END) AS total_pending_bills,
        MAX(created_at) AS last_purchase_date
      FROM invoices
      WHERE user_id = $1
    `, [customerId]);

    const row = summaryRes.rows[0] || {};
    const totalBills = parseInt(row.total_bills || 0, 10);
    const totalPurchaseValue = parseInt(row.total_purchase_value || 0, 10);
    const totalPaid = parseInt(row.total_paid || 0, 10);
    const totalOutstanding = parseInt(row.total_outstanding || 0, 10);
    const totalPendingBills = parseInt(row.total_pending_bills || 0, 10);
    const lastPurchaseDate = row.last_purchase_date || null;

    res.json({
      success: true,
      customer: {
        id: customer.id,
        name: customer.name,
        mobile: customer.mobile,
        created_at: customer.created_at
      },
      summary: {
        total_bills: totalBills,
        total_purchase_value: totalPurchaseValue,
        total_paid: totalPaid,
        total_outstanding: totalOutstanding,
        total_pending_bills: totalPendingBills,
        last_purchase_date: lastPurchaseDate
      }
    });
  } catch (err) {
    console.error("Customer History Summary Error:", err);
    res.status(500).json({ success: false, error: err.message, message: err.message });
  }
});

// GET /api/customers/:id/history/:invoiceId/payments - Payment history & reconciliation for a specific invoice
router.get('/:id/history/:invoiceId/payments', async (req, res) => {
  try {
    const customerId = Number(req.params.id);
    const invoiceId = Number(req.params.invoiceId);
    if (isNaN(customerId) || customerId <= 0 || isNaN(invoiceId) || invoiceId <= 0) {
      return res.status(400).json({ success: false, error: 'Invalid customer or invoice ID', message: 'Invalid customer or invoice ID' });
    }

    // Verify invoice belongs strictly to this customer
    const invRes = await db.query(
      'SELECT * FROM invoices WHERE id = $1 AND user_id = $2',
      [invoiceId, customerId]
    );

    if (invRes.rows.length === 0) {
      return res.status(404).json({
        success: false,
        error: 'Invoice not found for this customer',
        message: 'Invoice not found for this customer'
      });
    }

    const invoice = invRes.rows[0];
    const paymentsRes = await db.query(
      'SELECT * FROM invoice_payments WHERE invoice_id = $1 ORDER BY id ASC',
      [invoiceId]
    );
    const payments = paymentsRes.rows || [];

    const totalRecordedPayments = payments.reduce((sum, p) => sum + (Number(p.amount_received) || 0), 0);
    const isConsistent = totalRecordedPayments === Number(invoice.amount_paid);

    res.json({
      success: true,
      invoice: {
        id: invoice.id,
        invoice_no: invoice.invoice_no,
        created_at: invoice.created_at,
        final_total: Number(invoice.final_total),
        amount_paid: Number(invoice.amount_paid),
        balance_due: Number(invoice.balance_due),
        payment_status: invoice.payment_status
      },
      payments,
      reconciliation: {
        original_bill_total: Number(invoice.final_total),
        cumulative_payments: totalRecordedPayments,
        remaining_balance: Number(invoice.balance_due),
        is_consistent: isConsistent,
        flagged_for_investigation: !isConsistent && totalRecordedPayments !== Number(invoice.amount_paid)
      }
    });
  } catch (err) {
    console.error("Invoice Payments History Error:", err);
    res.status(500).json({ success: false, error: err.message, message: err.message });
  }
});

// GET /api/customers/:id/history/:invoiceId - Specific invoice with items and payments belonging to this customer
router.get('/:id/history/:invoiceId', async (req, res) => {
  try {
    const customerId = Number(req.params.id);
    const invoiceId = Number(req.params.invoiceId);
    if (isNaN(customerId) || customerId <= 0 || isNaN(invoiceId) || invoiceId <= 0) {
      return res.status(400).json({ success: false, error: 'Invalid customer or invoice ID', message: 'Invalid customer or invoice ID' });
    }

    // Verify invoice belongs strictly to this customer
    const invRes = await db.query(
      'SELECT * FROM invoices WHERE id = $1 AND user_id = $2',
      [invoiceId, customerId]
    );

    if (invRes.rows.length === 0) {
      return res.status(404).json({
        success: false,
        error: 'Invoice not found for this customer',
        message: 'Invoice not found for this customer'
      });
    }

    const invoice = invRes.rows[0];
    const itemsRes = await db.query(
      'SELECT * FROM invoice_items WHERE invoice_id = $1 ORDER BY id ASC',
      [invoiceId]
    );
    const paymentsRes = await db.query(
      'SELECT * FROM invoice_payments WHERE invoice_id = $1 ORDER BY id ASC',
      [invoiceId]
    );
    const custRes = await db.query(
      'SELECT id, name, mobile FROM users WHERE id = $1',
      [customerId]
    );

    res.json({
      success: true,
      invoice,
      items: itemsRes.rows || [],
      payments: paymentsRes.rows || [],
      customer: custRes.rows[0]
    });
  } catch (err) {
    console.error("Customer Invoice Detail Error:", err);
    res.status(500).json({ success: false, error: err.message, message: err.message });
  }
});

// GET /api/customers/:id/history - Filterable, paginated purchase history list
router.get('/:id/history', async (req, res) => {
  try {
    const customerId = Number(req.params.id);
    if (isNaN(customerId) || customerId <= 0) {
      return res.status(400).json({ success: false, error: 'Invalid customer ID', message: 'Invalid customer ID' });
    }

    const customerRes = await db.query(
      'SELECT id, name, mobile, created_at FROM users WHERE id = $1',
      [customerId]
    );

    if (customerRes.rows.length === 0) {
      return res.status(404).json({ success: false, error: 'Customer not found', message: 'Customer not found' });
    }

    const invoicesRes = await db.query(
      'SELECT * FROM invoices WHERE user_id = $1 ORDER BY id DESC',
      [customerId]
    );
    let allInvoices = invoicesRes.rows || [];

    // Filter by search (Invoice Number)
    const searchQuery = (req.query.search || req.query.q || '').trim().toLowerCase();
    if (searchQuery) {
      allInvoices = allInvoices.filter(inv => 
        (inv.invoice_no && inv.invoice_no.toLowerCase().includes(searchQuery))
      );
    }

    // Filter by status (PAID, PARTIAL, UNPAID)
    const statusFilter = (req.query.status || '').trim().toUpperCase();
    if (statusFilter && statusFilter !== 'ALL') {
      if (statusFilter === 'PAID') {
        allInvoices = allInvoices.filter(inv => inv.payment_status === 'PAID' || Number(inv.balance_due) <= 0);
      } else if (statusFilter === 'PARTIAL') {
        allInvoices = allInvoices.filter(inv => inv.payment_status === 'PARTIAL' || (Number(inv.balance_due) > 0 && Number(inv.amount_paid) > 0));
      } else if (statusFilter === 'UNPAID') {
        allInvoices = allInvoices.filter(inv => inv.payment_status === 'UNPAID' || (Number(inv.balance_due) > 0 && Number(inv.amount_paid) === 0));
      }
    }

    // Filter by date range (all, today, 7days, 30days, custom)
    const dateRange = (req.query.dateRange || '').trim().toLowerCase();
    const now = new Date();

    if (dateRange === 'today') {
      const startOfDay = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
      const endOfDay = startOfDay + 86400000;
      allInvoices = allInvoices.filter(inv => {
        const t = new Date(inv.created_at).getTime();
        return t >= startOfDay && t <= endOfDay;
      });
    } else if (dateRange === '7days') {
      const since = now.getTime() - (7 * 86400000);
      allInvoices = allInvoices.filter(inv => new Date(inv.created_at).getTime() >= since);
    } else if (dateRange === '30days') {
      const since = now.getTime() - (30 * 86400000);
      allInvoices = allInvoices.filter(inv => new Date(inv.created_at).getTime() >= since);
    } else if (dateRange === 'custom') {
      const startStr = req.query.startDate;
      const endStr = req.query.endDate;
      if (startStr && endStr) {
        const startTs = new Date(`${startStr}T00:00:00`).getTime();
        const endTs = new Date(`${endStr}T23:59:59.999`).getTime();
        allInvoices = allInvoices.filter(inv => {
          const t = new Date(inv.created_at).getTime();
          return t >= startTs && t <= endTs;
        });
      }
    }

    // Pagination
    const page = Math.max(1, parseInt(req.query.page, 10) || 1);
    const limit = Math.min(100, Math.max(1, parseInt(req.query.limit, 10) || 10));
    const totalCount = allInvoices.length;
    const totalPages = Math.ceil(totalCount / limit) || 1;
    const offset = (page - 1) * limit;
    const pageInvoices = allInvoices.slice(offset, offset + limit);

    // Fetch items summary for page invoices
    const invoicesWithItems = await Promise.all(pageInvoices.map(async (inv) => {
      const itemsRes = await db.query(
        'SELECT * FROM invoice_items WHERE invoice_id = $1 ORDER BY id ASC',
        [inv.id]
      );
      const items = itemsRes.rows || [];
      const itemCount = items.length;
      const totalQuantity = items.reduce((sum, it) => sum + (Number(it.quantity) || 0), 0);
      return {
        ...inv,
        item_count: itemCount,
        total_quantity: totalQuantity,
        items
      };
    }));

    res.json({
      success: true,
      customer: customerRes.rows[0],
      invoices: invoicesWithItems,
      pagination: {
        page,
        limit,
        total_count: totalCount,
        total_pages: totalPages,
        has_more: offset + limit < totalCount
      }
    });
  } catch (err) {
    console.error("Customer History Error:", err);
    res.status(500).json({ success: false, error: err.message, message: err.message });
  }
});

// GET /api/customers/:id/unpaid-invoices - get unpaid and partially paid bills for customer
router.get('/:id/unpaid-invoices', async (req, res) => {
  try {
    const customerId = req.params.id;
    const result = await db.query(`
      SELECT 
        id, invoice_no, final_total, amount_paid, balance_due, payment_status, created_at
      FROM invoices
      WHERE user_id = $1 AND balance_due > 0
      ORDER BY id ASC
    `, [customerId]);

    const invoices = (result.rows || []).filter(inv => parseInt(inv.balance_due || 0, 10) > 0);
    const total_pending_paise = invoices.reduce((sum, inv) => sum + parseInt(inv.balance_due || 0, 10), 0);
    const total_pending_rupees = parseFloat((total_pending_paise / 100).toFixed(2));

    res.json({
      success: true,
      invoices,
      total_pending_paise,
      total_pending_rupees
    });
  } catch (err) {
    console.error("Route Error:", err);
    res.status(500).json({ success: false, error: err.message, code: err.code || 'INTERNAL_ERROR', message: err.message });
  }
});

// Concurrency locks for dues payment processing
const activePaymentTxns = new Set();
const activeCustomerDuesLocks = new Set();

// POST /api/customers/:id/pay-dues or /api/v1/customers/:id/pay-dues - Collect pending dues (FIFO payment & MLM unlock)
router.post('/:id/pay-dues', async (req, res) => {
  const customerId = Number(req.params.id);
  if (isNaN(customerId) || customerId <= 0) {
    return res.status(400).json({ success: false, message: 'Invalid customer ID.' });
  }

  const { amount_received, payment_note, client_txn_id, payment_method } = req.body;

  if (!amount_received || isNaN(amount_received) || Number(amount_received) <= 0) {
    return res.status(400).json({ success: false, message: 'Amount received must be greater than 0.' });
  }

  // Validate payment method if provided
  const validPaymentMethods = ['CASH', 'UPI', 'CARD', 'BANK_TRANSFER', 'CHEQUE', 'KHATA_SETTLEMENT'];
  if (payment_method && !validPaymentMethods.includes(String(payment_method).trim().toUpperCase())) {
    return res.status(400).json({ 
      success: false, 
      message: `Invalid payment method: ${payment_method}. Allowed methods: ${validPaymentMethods.join(', ')}` 
    });
  }

  // Maintenance guard: reject new payments during active system update maintenance window
  if (financialCoordinator.isMaintenanceWindowActive()) {
    return res.status(503).json({
      success: false,
      error: 'MAINTENANCE_IN_PROGRESS',
      message: 'System update in progress. Payment collection is temporarily paused. Please retry shortly.'
    });
  }

  if (activeCustomerDuesLocks.has(customerId)) {
    return res.status(409).json({
      success: false,
      message: 'A payment for this customer is currently being processed. Please wait a moment.'
    });
  }

  if (client_txn_id && activePaymentTxns.has(client_txn_id)) {
    return res.status(409).json({
      success: false,
      message: 'This payment transaction is currently being processed.'
    });
  }

  // Cross-process persistent financial operation lock
  let financialLock = null;
  try {
    financialLock = await financialCoordinator.acquireFinancialLock('KHATA_DUES', customerId);
    if (!financialLock.acquired) {
      return res.status(503).json({
        success: false,
        error: financialLock.reason || 'MAINTENANCE_ACTIVE',
        message: financialLock.message || 'System update is finalizing. Please retry shortly.'
      });
    }
  } catch (lockErr) {
    console.warn('Notice acquiring cross-process financial lock:', lockErr.message);
  }

  activeCustomerDuesLocks.add(customerId);
  if (client_txn_id) activePaymentTxns.add(client_txn_id);

  const client = await db.getClient();
  try {
    const paymentPaise = Math.round(Number(amount_received) * 100);

    // Idempotency: If client_txn_id is provided, check if already recorded to avoid duplicate payments
    if (client_txn_id) {
      const existingPay = await client.query(
        'SELECT * FROM invoice_payments WHERE user_id = $1 AND payment_note LIKE $2 ORDER BY id DESC',
        [customerId, `%[TXN:${client_txn_id}]%`]
      );
      if (existingPay.rows && existingPay.rows.length > 0) {
        const currentDues = await client.query(
          'SELECT COALESCE(SUM(balance_due), 0) as total_due FROM invoices WHERE user_id = $1 AND balance_due > 0',
          [customerId]
        );
        const remainingPaise = parseInt(currentDues.rows[0]?.total_due ?? currentDues.rows[0]?.total_dues ?? 0, 10);
        return res.json({
          success: true,
          duplicate: true,
          message: 'Payment was already processed previously (Idempotent response).',
          data: {
            customer_id: Number(customerId),
            amount_collected_paise: existingPay.rows.reduce((sum, p) => sum + (Number(p.amount_received) || 0), 0),
            remaining_pending_paise: isNaN(remainingPaise) ? 0 : remainingPaise,
            settled_invoices: existingPay.rows.map(p => ({ invoice_id: p.invoice_id, amount_settled_paise: p.amount_received })),
            unlocked_commissions: []
          }
        });
      }
    }

    await client.query('BEGIN');

    const customerRes = await client.query('SELECT * FROM users WHERE id = $1', [customerId]);
    const customer = customerRes.rows[0];
    if (!customer) {
      throw new Error(`Customer with ID ${customerId} not found.`);
    }

    const unpaidRes = await client.query(`
      SELECT * FROM invoices 
      WHERE user_id = $1 AND balance_due > 0 
      ORDER BY id ASC
    `, [customerId]);

    const unpaidInvoices = (unpaidRes.rows || []).filter(inv => parseInt(inv.balance_due || 0, 10) > 0);

    if (unpaidInvoices.length === 0) {
      throw new Error('Customer does not have any pending unpaid bills.');
    }

    const totalOutstandingPaise = unpaidInvoices.reduce((sum, inv) => sum + parseInt(inv.balance_due || 0, 10), 0);
    if (paymentPaise > totalOutstandingPaise) {
      throw new Error(`Payment amount (₹${(paymentPaise / 100).toFixed(2)}) cannot exceed total outstanding debt (₹${(totalOutstandingPaise / 100).toFixed(2)}).`);
    }

    // Pre-calculate planned FIFO settlements and commission unlocks
    const plannedSettlements = [];
    let remainingToPlan = paymentPaise;

    for (const inv of unpaidInvoices) {
      if (remainingToPlan <= 0) break;

      const balanceDue = parseInt(inv.balance_due, 10);
      const amountPaid = parseInt(inv.amount_paid, 10);
      if (isNaN(balanceDue) || balanceDue <= 0) continue;

      const payForThisInvoice = Math.min(remainingToPlan, balanceDue);
      if (payForThisInvoice <= 0) continue;

      const newBalance = balanceDue - payForThisInvoice;
      const newPaid = amountPaid + payForThisInvoice;
      const newStatus = newBalance === 0 ? 'PAID' : 'PARTIAL';
      let commissionDists = null;

      if (isMlmEnabled() && newStatus === 'PAID' && inv.commission_paid === 0) {
        const itemRes = await client.query('SELECT * FROM invoice_items WHERE invoice_id = $1', [inv.id]);
        const items = itemRes.rows || [];
        const commissionResult = await calculateCommissions(client, customer.id, items, inv.discount_amount);
        commissionDists = commissionResult.distributions || [];
      }

      plannedSettlements.push({
        inv,
        payForThisInvoice,
        newBalance,
        newPaid,
        newStatus,
        commissionDists
      });

      remainingToPlan -= payForThisInvoice;
    }

    const effectiveNote = client_txn_id 
      ? `[TXN:${client_txn_id}] ${payment_note || 'Khata Dues Collection'}`
      : (payment_note || 'Khata Dues Collection');

    let remainingPayment = paymentPaise;
    const settledInvoices = [];
    const unlockedCommissions = [];

    for (const plan of plannedSettlements) {
      const { inv, payForThisInvoice, newBalance, newPaid, newStatus, commissionDists } = plan;

      // Record payment installment
      await client.query(`
        INSERT INTO invoice_payments (invoice_id, user_id, amount_received, payment_note)
        VALUES ($1, $2, $3, $4)
      `, [inv.id, customer.id, payForThisInvoice, effectiveNote]);

      let commissionPaid = inv.commission_paid;
      // MLM UNLOCK: When invoice becomes fully PAID, trigger delayed 5-generation commissions (if MLM enabled)
      if (isMlmEnabled() && commissionDists && commissionDists.length > 0) {
        for (const dist of commissionDists) {
          await client.query(`
            INSERT INTO commissions (
              invoice_id, user_id, generation_level, percentage, amount
            ) VALUES ($1, $2, $3, $4, $5)
          `, [inv.id, dist.user_id, dist.level, dist.percentage, dist.amount]);
        }

        commissionPaid = 1;
        unlockedCommissions.push({
          invoice_no: inv.invoice_no,
          distributions: commissionDists
        });
      }

      await client.query(`
        UPDATE invoices 
        SET amount_paid = $1, balance_due = $2, payment_status = $3, commission_paid = $4 
        WHERE id = $5
      `, [newPaid, newBalance, newStatus, commissionPaid, inv.id]);

      settledInvoices.push({
        invoice_id: inv.id,
        invoice_no: inv.invoice_no,
        amount_settled_paise: payForThisInvoice,
        remaining_balance_paise: newBalance,
        new_status: newStatus
      });

      remainingPayment -= payForThisInvoice;
    }

    // Calculate remaining total pending dues
    const pendingTotalRow = await client.query(`
      SELECT COALESCE(SUM(balance_due), 0) as total_due 
      FROM invoices 
      WHERE user_id = $1 AND balance_due > 0
    `, [customerId]);

    await client.query('COMMIT');

    const rawTotalDue = pendingTotalRow.rows[0]?.total_due ?? pendingTotalRow.rows[0]?.total_dues;
    const totalDueRemaining = rawTotalDue !== undefined
      ? parseInt(rawTotalDue, 10)
      : (totalOutstandingPaise - (paymentPaise - remainingPayment));

    res.json({
      success: true,
      message: 'Pending payment recorded successfully.',
      data: {
        customer_id: customer.id,
        amount_collected_paise: paymentPaise - remainingPayment,
        remaining_pending_paise: isNaN(totalDueRemaining) ? 0 : totalDueRemaining,
        settled_invoices: settledInvoices,
        unlocked_commissions: unlockedCommissions
      }
    });
  } catch (error) {
    console.error("Route Error:", error);
    await client.query('ROLLBACK');
    res.status(400).json({ success: false, message: error.message });
  } finally {
    activeCustomerDuesLocks.delete(customerId);
    if (client_txn_id) activePaymentTxns.delete(client_txn_id);
    if (financialLock && typeof financialLock.release === 'function') {
      try {
        await financialLock.release();
      } catch (relErr) {}
    }
    client.release();
  }
});

// POST /api/customers - register new customer (or auto-fetch existing)
router.post('/', async (req, res) => {
  try {
    const { name, mobile, sponsor_mobile, sponsor_id } = req.body;

    if (!name || !mobile) {
      return res.status(400).json({ success: false, message: 'Customer Name and Mobile Number are required.' });
    }

    const rawMobile = String(mobile).trim();
    const cleanDigits = rawMobile.replace(/\D/g, '').replace(/^0+/, '').slice(-10);
    const cleanMobile = cleanDigits || rawMobile;

    // Check if customer already exists by mobile
    const existing = await db.query(`
      SELECT 
        u.id, 
        u.name, 
        u.mobile, 
        u.sponsor_id, 
        s.name AS sponsor_name, 
        s.mobile AS sponsor_mobile,
        u.created_at,
        (SELECT COALESCE(SUM(balance_due), 0) FROM invoices WHERE user_id = u.id AND balance_due > 0) AS pending_balance
      FROM users u
      LEFT JOIN users s ON u.sponsor_id = s.id
      WHERE u.mobile = $1 OR u.mobile ILIKE $2
      LIMIT 1
    `, [rawMobile, `%${cleanMobile}%`]);

    if (existing.rows.length > 0) {
      const existingCustomer = formatCustomerForClient(existing.rows[0]);
      return res.status(200).json({
        success: true,
        customer: existingCustomer,
        message: `Customer "${existingCustomer.name}" loaded successfully.`
      });
    }

    let resolvedSponsorId = null;
    if (isCustomerNetworkEnabled()) {
      const rawSponsor = (sponsor_mobile || req.body.sponsor || req.body.sponsor_name || '').trim();

      if (sponsor_id) {
        try {
          const sp = await db.query('SELECT id, name, mobile FROM users WHERE id = $1', [sponsor_id]);
          if (sp.rows.length > 0) {
            resolvedSponsorId = sp.rows[0].id;
          }
        } catch (err) {}
      } else if (rawSponsor) {
        try {
          const sp = await db.query(
            'SELECT id, name, mobile FROM users WHERE mobile = $1 OR mobile ILIKE $2 OR name ILIKE $3',
            [rawSponsor, `%${rawSponsor.replace(/\D/g, '')}%`, `%${rawSponsor}%`]
          );
          if (sp.rows.length > 0) {
            resolvedSponsorId = sp.rows[0].id;
          }
        } catch (err) {}
      }
    }

    let insertRes;
    try {
      insertRes = await db.query(`
        INSERT INTO users (name, mobile, sponsor_id)
        VALUES ($1, $2, $3)
        RETURNING id
      `, [name.trim(), cleanMobile, resolvedSponsorId]);
    } catch (insertErr) {
      // If unique constraint violation or duplicate key on users_mobile_key:
      if (insertErr.message && (insertErr.message.includes('unique constraint') || insertErr.message.includes('duplicate key') || insertErr.code === '23505')) {
        const fallbackRes = await db.query(`
          SELECT 
            u.id, 
            u.name, 
            u.mobile, 
            u.sponsor_id, 
            s.name AS sponsor_name, 
            s.mobile AS sponsor_mobile,
            u.created_at,
            (SELECT COALESCE(SUM(balance_due), 0) FROM invoices WHERE user_id = u.id AND balance_due > 0) AS pending_balance
          FROM users u
          LEFT JOIN users s ON u.sponsor_id = s.id
          WHERE u.mobile = $1 OR u.mobile ILIKE $2
          LIMIT 1
        `, [rawMobile, `%${cleanMobile}%`]);

        if (fallbackRes.rows.length > 0) {
          const loadedCust = formatCustomerForClient(fallbackRes.rows[0]);
          return res.status(200).json({
            success: true,
            customer: loadedCust,
            message: `Customer "${loadedCust.name}" loaded successfully.`
          });
        }
      }
      throw insertErr;
    }

    const newCustomerId = insertRes.rows[0].id;
    const newCustomerRes = await db.query(`
      SELECT 
        u.id, 
        u.name, 
        u.mobile, 
        u.sponsor_id, 
        s.name AS sponsor_name, 
        s.mobile AS sponsor_mobile,
        u.created_at,
        0 AS pending_balance
      FROM users u
      LEFT JOIN users s ON u.sponsor_id = s.id
      WHERE u.id = $1
    `, [newCustomerId]);

    res.status(201).json({ success: true, customer: formatCustomerForClient(newCustomerRes.rows[0]), message: 'Customer registered successfully' });
  } catch (err) {
    console.error("Route Error:", err);
    res.status(500).json({ success: false, error: err.message, code: err.code || 'INTERNAL_ERROR', message: err.message });
  }
});

// GET /api/customers/:id/lineage - get sponsor tree
router.get('/:id/lineage', async (req, res) => {
  if (!isCustomerNetworkEnabled()) {
    return res.status(403).json({
      success: false,
      code: 'FEATURE_DISABLED',
      error: 'Customer Network Features are currently disabled in Settings.',
      message: 'Customer Network Features are currently disabled in Settings.'
    });
  }
  try {
    const customerId = req.params.id;
    const lineage = await getSponsorLineage(db, customerId);
    res.json({ success: true, lineage });
  } catch (err) {
    console.error("Route Error:", err);
    res.status(500).json({ success: false, error: err.message, code: err.code || 'INTERNAL_ERROR', message: err.message });
  }
});

// GET /api/customers/:id/commissions - get commission logs for a customer
router.get('/:id/commissions', async (req, res) => {
  if (!isMlmEnabled()) {
    return res.status(403).json({
      success: false,
      code: 'FEATURE_DISABLED',
      error: 'Five-Level MLM System is currently disabled in Settings.',
      message: 'Five-Level MLM System is currently disabled in Settings.'
    });
  }
  try {
    const customerId = req.params.id;
    const result = await db.query(`
      SELECT 
        c.*, 
        i.invoice_no,
        i.created_at AS invoice_date
      FROM commissions c
      JOIN invoices i ON c.invoice_id = i.id
      WHERE c.user_id = $1
      ORDER BY c.id DESC
    `, [customerId]);

    res.json(result.rows);
  } catch (err) {
    console.error("Route Error:", err);
    res.status(500).json({ success: false, error: err.message, code: err.code || 'INTERNAL_ERROR', message: err.message });
  }
});

// GET /api/customers/:id/khata-risk - Evaluate Customer AI Default Risk
router.get('/:id/khata-risk', async (req, res) => {
  try {
    const customerId = req.params.id;
    const requestedCreditPaise = Math.max(0, Math.round(Number(req.query.requested_credit || 0) * 100));
    
    const customerInput = await AIKhataRiskEngine.fetchCustomerRiskInput(db, customerId);
    const riskAssessment = AIKhataRiskEngine.evaluateRisk(customerInput, requestedCreditPaise);

    res.json(riskAssessment);
  } catch (err) {
    console.error("AI Khata Risk Assessment Route Error:", err);
    res.status(500).json({ success: false, error: err.message, message: err.message });
  }
});

// POST /api/customers/:id/khata-risk-assessment - Dynamic credit risk assessment with custom exposure
router.post('/:id/khata-risk-assessment', async (req, res) => {
  try {
    const customerId = req.params.id;
    const { requested_credit_rupees, cart_total_rupees } = req.body;
    
    const creditAmount = requested_credit_rupees || cart_total_rupees || 0;
    const requestedCreditPaise = Math.max(0, Math.round(Number(creditAmount) * 100));

    const customerInput = await AIKhataRiskEngine.fetchCustomerRiskInput(db, customerId);
    const riskAssessment = AIKhataRiskEngine.evaluateRisk(customerInput, requestedCreditPaise);

    res.json(riskAssessment);
  } catch (err) {
    console.error("AI Khata Risk Assessment Route Error:", err);
    res.status(500).json({ success: false, error: err.message, message: err.message });
  }
});

router.activeCustomerDuesLocks = activeCustomerDuesLocks;

module.exports = router;
