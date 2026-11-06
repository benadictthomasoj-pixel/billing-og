const express = require('express');
const router = express.Router();
const db = require('../db');
const { calculateCommissions, getSponsorLineage } = require('../commissionEngine');
const { authenticateStaff, requireRole, ROLES } = require('../middleware/auth');
const financialCoordinator = require('../financialCoordinator');
const { isMlmEnabled } = require('../featureFlags');

// Helper to validate positive integer IDs
function parsePositiveInt(val) {
  const parsed = parseInt(val, 10);
  if (!parsed || isNaN(parsed) || parsed <= 0) return null;
  return parsed;
}

// Generate unique invoice number: INV-YYYYMMDD-XXXX
async function generateInvoiceNo(clientOrDb) {
  const date = new Date();
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  const datePrefix = `INV-${y}${m}${d}`;

  const lastInvRes = await clientOrDb.query(`
    SELECT invoice_no FROM invoices 
    WHERE invoice_no LIKE $1 
    ORDER BY id DESC LIMIT 1
  `, [`${datePrefix}-%`]);

  const lastInv = lastInvRes.rows[0];

  let nextSeq = 1;
  if (lastInv && lastInv.invoice_no) {
    const parts = lastInv.invoice_no.split('-');
    if (parts.length === 3) {
      nextSeq = parseInt(parts[2], 10) + 1;
    }
  }

  return `${datePrefix}-${String(nextSeq).padStart(4, '0')}`;
}

// Helper to insert invoice items in batch
async function batchInsertInvoiceItems(client, invoiceId, items) {
  if (!items || items.length === 0) return;
  const values = [];
  const params = [];
  let idx = 1;
  for (const item of items) {
    values.push(`($${idx++}, $${idx++}, $${idx++}, $${idx++}, $${idx++}, $${idx++}, $${idx++}, $${idx++}, $${idx++}, $${idx++}, $${idx++})`);
    params.push(
      invoiceId,
      item.product_id,
      item.product_name,
      item.sku,
      item.quantity,
      item.purchase_price,
      item.selling_price,
      item.gst_rate,
      item.item_subtotal,
      item.item_gst,
      item.item_total
    );
  }
  const sql = `
    INSERT INTO invoice_items (
      invoice_id, product_id, product_name, sku, quantity,
      purchase_price, selling_price, gst_rate, item_subtotal, item_gst, item_total
    ) VALUES ${values.join(', ')}
  `;
  return client.query(sql, params);
}

// Helper to insert commissions in batch
async function batchInsertCommissions(client, invoiceId, distributions) {
  if (!distributions || distributions.length === 0) return;
  const values = [];
  const params = [];
  let idx = 1;
  for (const dist of distributions) {
    values.push(`($${idx++}, $${idx++}, $${idx++}, $${idx++}, $${idx++})`);
    params.push(
      invoiceId,
      dist.user_id,
      dist.level,
      dist.percentage,
      dist.amount
    );
  }
  const sql = `
    INSERT INTO commissions (
      invoice_id, user_id, generation_level, percentage, amount
    ) VALUES ${values.join(', ')}
  `;
  return client.query(sql, params);
}

// In-flight concurrency lock to serialize concurrent checkouts by client_txn_id in-process
const activeCheckoutTxns = new Set();

// Cache indicator of whether invoices table has client_txn_id column
let _invoiceHasTxnIdCol = null;
async function hasInvoiceTxnIdColumn(clientOrDb) {
  if (_invoiceHasTxnIdCol !== null) return _invoiceHasTxnIdCol;
  try {
    await clientOrDb.query('SELECT client_txn_id FROM invoices LIMIT 0');
    _invoiceHasTxnIdCol = true;
  } catch (e) {
    _invoiceHasTxnIdCol = false;
  }
  return _invoiceHasTxnIdCol;
}

function _setInvoiceTxnIdColCache(val) {
  _invoiceHasTxnIdCol = val;
}

// POST /api/billing/checkout - High-Speed Atomic POS Checkout & Commission Distribution
router.post('/checkout', authenticateStaff, requireRole([ROLES.CASHIER, ROLES.STORE_MANAGER, ROLES.ADMIN]), async (req, res) => {
  const { user_id, items, redeem_wallet, client_txn_id } = req.body;
  const effectiveUserId = user_id !== undefined && user_id !== null ? user_id : req.body.customer_id;

  // Maintenance guard: reject new checkouts during active system update maintenance window
  if (financialCoordinator.isMaintenanceWindowActive()) {
    return res.status(503).json({
      success: false,
      error: 'MAINTENANCE_IN_PROGRESS',
      message: 'System update in progress. Checkout is temporarily paused. Please retry in a few moments.'
    });
  }

  // Concurrency guard: reject simultaneous in-flight requests with the exact same client_txn_id
  if (client_txn_id && activeCheckoutTxns.has(client_txn_id)) {
    return res.status(409).json({
      success: false,
      message: 'Checkout transaction is currently being processed. Please wait.'
    });
  }

  // Cross-process persistent financial operation lock
  let financialLock = null;
  try {
    financialLock = await financialCoordinator.acquireFinancialLock('CHECKOUT', client_txn_id || `checkout_${Date.now()}`);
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

  if (client_txn_id) {
    activeCheckoutTxns.add(client_txn_id);
  }

  let client = null;
  let inTransaction = false;

  try {
    if (!effectiveUserId) {
      return res.status(400).json({ success: false, message: 'Customer selection is required.' });
    }

    if (!items || !Array.isArray(items) || items.length === 0) {
      return res.status(400).json({ success: false, message: 'Cart cannot be empty.' });
    }

    // Safely acquire client inside try block so failures clean up activeCheckoutTxns
    client = await db.getClient();

    // Idempotency: Prevent duplicate submissions and double-stock deductions on network retries
    if (client_txn_id) {
      let existingInvoiceId = null;

      // 1. Check if invoice-level client_txn_id column exists and has record
      const hasCol = await hasInvoiceTxnIdColumn(client);
      if (hasCol) {
        const invCheck = await client.query(
          'SELECT id FROM invoices WHERE client_txn_id = $1 LIMIT 1',
          [client_txn_id]
        );
        if (invCheck.rows && invCheck.rows.length > 0) {
          existingInvoiceId = invCheck.rows[0].id;
        }
      }

      // 2. Check invoice_payments payment_note fallback
      if (!existingInvoiceId) {
        const existingPayment = await client.query(
          'SELECT invoice_id FROM invoice_payments WHERE payment_note LIKE $1 ORDER BY id DESC LIMIT 1',
          [`%[TXN:${client_txn_id}]%`]
        );
        if (existingPayment.rows && existingPayment.rows.length > 0) {
          existingInvoiceId = existingPayment.rows[0].invoice_id;
        }
      }

      if (existingInvoiceId) {
        const invRes = await client.query('SELECT * FROM invoices WHERE id = $1', [existingInvoiceId]);
        if (invRes.rows && invRes.rows.length > 0) {
          const itemsRes = await client.query('SELECT * FROM invoice_items WHERE invoice_id = $1', [existingInvoiceId]);
          const custRes = await client.query('SELECT id, name, mobile, sponsor_id, wallet_balance FROM users WHERE id = $1', [invRes.rows[0].user_id]);
          return res.status(200).json({
            success: true,
            duplicate: true,
            message: 'Invoice was already processed previously (Idempotent response).',
            invoice: {
              ...invRes.rows[0],
              items: itemsRes.rows || [],
              customer: custRes.rows[0] || null
            }
          });
        }
      }
    }

    await client.query('BEGIN');
    inTransaction = true;

    // 1. Fetch Customer, Cart Products, and Invoice Number in parallel
    const productIds = [...new Set(items.map(i => Number(i.product_id)).filter(id => !isNaN(id)))];
    const isNumericId = typeof effectiveUserId === 'number' || (typeof effectiveUserId === 'string' && /^\d+$/.test(effectiveUserId));

    const [customerRes, productsRes, invoice_no] = await Promise.all([
      isNumericId
        ? client.query('SELECT id, name, mobile, sponsor_id, wallet_balance FROM users WHERE id = $1', [parseInt(effectiveUserId, 10)])
        : (req.body.customer_mobile
            ? client.query('SELECT id, name, mobile, sponsor_id, wallet_balance FROM users WHERE mobile = $1', [String(req.body.customer_mobile).replace(/\D/g, '').slice(-10)])
            : Promise.resolve({ rows: [] })),
      client.query('SELECT * FROM products WHERE id = ANY($1)', [productIds]),
      generateInvoiceNo(client)
    ]);

    let customer = customerRes.rows[0];
    const productsRows = productsRes.rows;

    if (!customer && req.body.customer_mobile) {
      const cleanMob = String(req.body.customer_mobile).replace(/\D/g, '').slice(-10);
      const custFallback = await client.query('SELECT id, name, mobile, sponsor_id, wallet_balance FROM users WHERE mobile = $1', [cleanMob]);
      customer = custFallback.rows[0];
    }

    if (!customer) {
      throw new Error(`Customer with ID ${effectiveUserId} does not exist.`);
    }

    const productMap = new Map((productsRows || []).map(p => [p.id, p]));

    // 2. Validate and prepare items in memory
    const preparedItems = [];
    let subtotal = 0;
    let gst_total = 0;

    for (const item of items) {
      const prodId = Number(item.product_id);
      const qty = parseInt(item.quantity, 10);
      if (!qty || qty <= 0) {
        throw new Error(`Invalid quantity for item ID ${prodId}`);
      }

      const product = productMap.get(prodId);
      if (!product) {
        throw new Error(`Product with ID ${prodId} not found.`);
      }

      if (product.stock < qty) {
        throw new Error(`Insufficient stock for "${product.name}". Available: ${product.stock}, Requested: ${qty}`);
      }

      const item_subtotal = product.selling_price * qty;
      const item_gst = Math.round((item_subtotal * product.gst_rate) / 100);
      const item_total = item_subtotal + item_gst;

      subtotal += item_subtotal;
      gst_total += item_gst;

      preparedItems.push({
        product_id: product.id,
        product_name: product.name,
        sku: product.sku,
        hsn_code: product.hsn_code || 'N/A',
        quantity: qty,
        purchase_price: product.purchase_price,
        selling_price: product.selling_price,
        gst_rate: product.gst_rate,
        item_subtotal,
        item_gst,
        item_total
      });
    }

    const discount_amount_paise = Math.max(0, Math.round(Number(req.body.discount_amount || 0) * 100));
    const gross_after_discount = Math.max(0, subtotal + gst_total - discount_amount_paise);

    // 3. Handle Wallet Redemption (Available only when Five-Level MLM System is enabled)
    let wallet_deducted = 0;
    let currentCustomerWallet = customer.wallet_balance;

    if (isMlmEnabled() && redeem_wallet && currentCustomerWallet > 0) {
      wallet_deducted = Math.min(currentCustomerWallet, gross_after_discount);
      currentCustomerWallet -= wallet_deducted;
    }

    const final_total = Math.max(0, gross_after_discount - wallet_deducted);

    // Determine Amount Paid & Balance Due (Khata Pending Balance)
    let amount_paid_paise = final_total;
    if (req.body.amount_paid !== undefined && req.body.amount_paid !== null && req.body.amount_paid !== '') {
      const parsedPaid = Math.round(Number(req.body.amount_paid) * 100);
      amount_paid_paise = Math.min(final_total, Math.max(0, parsedPaid));
    }
    const balance_due_paise = final_total - amount_paid_paise;

    let payment_status = 'PAID';
    if (balance_due_paise > 0) {
      payment_status = amount_paid_paise === 0 ? 'UNPAID' : 'PARTIAL';
    }

    // 4. Net Profit & MLM Dividend Distributions (Standard Retail mode vs 5-Gen MLM mode)
    let grossProfit = 0;
    let netProfit = 0;
    let dividendPool = 0;
    let distributions = [];
    let companyRetained = 0;

    if (isMlmEnabled()) {
      const commissionResult = await calculateCommissions(client, customer.id, preparedItems, discount_amount_paise, customer);
      grossProfit = commissionResult.grossProfit;
      netProfit = commissionResult.netProfit;
      dividendPool = commissionResult.dividendPool;
      distributions = commissionResult.distributions || [];
      companyRetained = commissionResult.companyRetained;
    } else {
      for (const item of preparedItems) {
        grossProfit += (item.selling_price - item.purchase_price) * item.quantity;
      }
      netProfit = Math.max(0, grossProfit - discount_amount_paise);
      dividendPool = 0;
      distributions = [];
      companyRetained = netProfit;
    }

    // 5. Parallel Stock Deductions and Wallet deduction
    const updatePromises = [];
    if (wallet_deducted > 0) {
      updatePromises.push(
        client.query('UPDATE users SET wallet_balance = $1 WHERE id = $2', [currentCustomerWallet, customer.id])
      );
    }

    for (const item of preparedItems) {
      updatePromises.push(
        client.query('UPDATE products SET stock = stock - $1 WHERE id = $2', [item.quantity, item.product_id])
      );
    }
    await Promise.all(updatePromises);

    // 6. Generate Invoice
    const commission_paid = (isMlmEnabled() && payment_status === 'PAID') ? 1 : 0;
    const hasCol = await hasInvoiceTxnIdColumn(client);

    let invoiceRes;
    if (hasCol && client_txn_id) {
      invoiceRes = await client.query(`
        INSERT INTO invoices (
          invoice_no, user_id, subtotal, gst_total, discount_amount, final_total, 
          wallet_deducted, net_profit, dividend_pool, payment_status, amount_paid, balance_due, commission_paid, client_txn_id
        ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14)
        RETURNING id
      `, [
        invoice_no,
        customer.id,
        subtotal,
        gst_total,
        discount_amount_paise,
        final_total,
        wallet_deducted,
        netProfit,
        dividendPool,
        payment_status,
        amount_paid_paise,
        balance_due_paise,
        commission_paid,
        client_txn_id
      ]);
    } else {
      invoiceRes = await client.query(`
        INSERT INTO invoices (
          invoice_no, user_id, subtotal, gst_total, discount_amount, final_total, 
          wallet_deducted, net_profit, dividend_pool, payment_status, amount_paid, balance_due, commission_paid
        ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13)
        RETURNING id
      `, [
        invoice_no,
        customer.id,
        subtotal,
        gst_total,
        discount_amount_paise,
        final_total,
        wallet_deducted,
        netProfit,
        dividendPool,
        payment_status,
        amount_paid_paise,
        balance_due_paise,
        commission_paid
      ]);
    }
    const invoiceId = invoiceRes.rows[0].id;

    // 7. Insert Invoice Items, Payments in parallel
    const paymentNote = client_txn_id
      ? `[TXN:${client_txn_id}] Initial Checkout Payment`
      : 'Initial Checkout Payment';

    const postInvoiceInserts = [
      batchInsertInvoiceItems(client, invoiceId, preparedItems)
    ];

    if (amount_paid_paise > 0) {
      postInvoiceInserts.push(
        client.query(`
          INSERT INTO invoice_payments (invoice_id, user_id, amount_received, payment_note)
          VALUES ($1, $2, $3, $4)
        `, [invoiceId, customer.id, amount_paid_paise, paymentNote])
      );
    } else if (client_txn_id && !hasCol) {
      // In schemas lacking invoice-level client_txn_id column, record idempotency key
      // in payment note for zero-down-payment Khata invoices so retries remain idempotent
      postInvoiceInserts.push(
        client.query(`
          INSERT INTO invoice_payments (invoice_id, user_id, amount_received, payment_note)
          VALUES ($1, $2, $3, $4)
        `, [invoiceId, customer.id, 0, `[TXN:${client_txn_id}] Initial Checkout (Khata Credit)`])
      );
    }

    await Promise.all(postInvoiceInserts);

    // Distribute Commissions & Credit Wallets ONLY IF INVOICE IS FULLY 'PAID' AND MLM IS ENABLED
    let executedDistributions = [];
    if (isMlmEnabled() && payment_status === 'PAID' && distributions.length > 0) {
      await batchInsertCommissions(client, invoiceId, distributions);

      await Promise.all(distributions.map(dist =>
        client.query(`
          UPDATE users 
          SET wallet_balance = wallet_balance + $1 
          WHERE id = $2
        `, [dist.amount, dist.user_id])
      ));
      executedDistributions = distributions;
    }

    await client.query('COMMIT');
    inTransaction = false;

    // Calculate final customer wallet in memory
    const selfReward = executedDistributions.find(d => d.user_id === customer.id)?.amount || 0;
    const finalCustomerWallet = currentCustomerWallet + selfReward;
    const updatedCustomer = {
      ...customer,
      wallet_balance: finalCustomerWallet
    };

    res.status(201).json({
      success: true,
      message: 'Checkout completed successfully',
      invoice: {
        invoiceId,
        invoice_no,
        customer: updatedCustomer,
        subtotal,
        gst_total,
        discount_amount: discount_amount_paise,
        final_total,
        wallet_deducted,
        gross_profit: grossProfit,
        net_profit: netProfit,
        dividend_pool: dividendPool,
        company_retained: companyRetained,
        payment_status,
        amount_paid: amount_paid_paise,
        balance_due: balance_due_paise,
        commission_paid,
        items: preparedItems,
        distributions: executedDistributions
      }
    });
  } catch (error) {
    if (client && inTransaction) {
      try {
        await client.query('ROLLBACK');
      } catch (rbErr) {}
    }
    // If concurrent race condition triggered a unique constraint violation on client_txn_id:
    if (client_txn_id && (error.code === '23505' || (error.message && error.message.includes('client_txn_id')))) {
      try {
        const recoveryClient = await db.getClient();
        try {
          let existingInvId = null;
          const hasCol = await hasInvoiceTxnIdColumn(recoveryClient);
          if (hasCol) {
            const existingInv = await recoveryClient.query(
              'SELECT id FROM invoices WHERE client_txn_id = $1 LIMIT 1',
              [client_txn_id]
            );
            if (existingInv.rows && existingInv.rows.length > 0) {
              existingInvId = existingInv.rows[0].id;
            }
          }
          if (!existingInvId) {
            const existingPayment = await recoveryClient.query(
              'SELECT invoice_id FROM invoice_payments WHERE payment_note LIKE $1 ORDER BY id DESC LIMIT 1',
              [`%[TXN:${client_txn_id}]%`]
            );
            if (existingPayment.rows && existingPayment.rows.length > 0) {
              existingInvId = existingPayment.rows[0].invoice_id;
            }
          }
          if (existingInvId) {
            const existingInv = await recoveryClient.query(
              'SELECT * FROM invoices WHERE id = $1',
              [existingInvId]
            );
            if (existingInv.rows && existingInv.rows.length > 0) {
              const itemsRes = await recoveryClient.query('SELECT * FROM invoice_items WHERE invoice_id = $1', [existingInvId]);
              const custRes = await recoveryClient.query('SELECT id, name, mobile, sponsor_id, wallet_balance FROM users WHERE id = $1', [existingInv.rows[0].user_id]);
              return res.status(200).json({
                success: true,
                duplicate: true,
                message: 'Invoice was already processed previously (Idempotent response).',
                invoice: {
                  ...existingInv.rows[0],
                  items: itemsRes.rows || [],
                  customer: custRes.rows[0] || null
                }
              });
            }
          }
        } finally {
          if (recoveryClient && typeof recoveryClient.release === 'function') {
            try { recoveryClient.release(); } catch (_) {}
          }
        }
      } catch (recoveryErr) {
        // Fall through to 400
      }
    }
    res.status(400).json({ success: false, message: error.message });
  } finally {
    if (client_txn_id) {
      activeCheckoutTxns.delete(client_txn_id);
    }
    if (financialLock && typeof financialLock.release === 'function') {
      try {
        await financialLock.release();
      } catch (relErr) {}
    }
    if (client && typeof client.release === 'function') {
      try {
        client.release();
      } catch (relErr) {}
    }
  }
});

// GET /api/billing/invoices - list recent invoices
router.get('/invoices', authenticateStaff, requireRole([ROLES.CASHIER, ROLES.STORE_MANAGER, ROLES.ADMIN]), async (req, res) => {
  try {
    const result = await db.query(`
      SELECT 
        i.*,
        u.name AS customer_name,
        u.mobile AS customer_mobile
      FROM invoices i
      JOIN users u ON i.user_id = u.id
      ORDER BY i.id DESC
      LIMIT 100
    `);

    res.json({ success: true, invoices: result.rows });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
});

// GET /api/billing/invoices/:id - full invoice details
router.get('/invoices/:id', authenticateStaff, requireRole([ROLES.CASHIER, ROLES.STORE_MANAGER, ROLES.ADMIN]), async (req, res) => {
  try {
    const invoiceId = parsePositiveInt(req.params.id);
    if (!invoiceId) {
      return res.status(400).json({ success: false, message: 'Valid numeric invoice ID is required.' });
    }
    const invResult = await db.query(`
      SELECT 
        i.*,
        u.name AS customer_name,
        u.mobile AS customer_mobile,
        u.wallet_balance AS current_wallet_balance
      FROM invoices i
      JOIN users u ON i.user_id = u.id
      WHERE i.id = $1
    `, [invoiceId]);

    const invoice = invResult.rows[0];

    if (!invoice) {
      return res.status(404).json({ success: false, message: 'Invoice not found' });
    }

    const itemsResult = await db.query('SELECT * FROM invoice_items WHERE invoice_id = $1', [invoiceId]);
    const commissionsResult = await db.query(`
      SELECT 
        c.*,
        u.name AS beneficiary_name,
        u.mobile AS beneficiary_mobile
      FROM commissions c
      JOIN users u ON c.user_id = u.id
      WHERE c.invoice_id = $1
      ORDER BY c.generation_level ASC
    `, [invoiceId]);

    res.json({
      success: true,
      invoice: {
        ...invoice,
        items: itemsResult.rows,
        commissions: commissionsResult.rows
      }
    });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
});

router.activeCheckoutTxns = activeCheckoutTxns;
router.hasInvoiceTxnIdColumn = hasInvoiceTxnIdColumn;
router._setInvoiceTxnIdColCache = _setInvoiceTxnIdColCache;

module.exports = router;
