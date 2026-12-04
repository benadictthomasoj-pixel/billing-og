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
    values.push(`($${idx++}, $${idx++}, $${idx++}, $${idx++}, $${idx++}, $${idx++}, $${idx++}, $${idx++}, $${idx++}, $${idx++}, $${idx++}, $${idx++}, $${idx++}, $${idx++}, $${idx++}, $${idx++}, $${idx++})`);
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
      item.item_total,
      item.default_selling_price || item.selling_price,
      Boolean(item.is_price_overridden),
      item.price_override_reason || null,
      item.cgst || 0,
      item.sgst || 0,
      item.igst || 0
    );
  }
  const sql = `
    INSERT INTO invoice_items (
      invoice_id, product_id, product_name, sku, quantity,
      purchase_price, selling_price, gst_rate, item_subtotal, item_gst, item_total,
      default_selling_price, is_price_overridden, price_override_reason, cgst, sgst, igst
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
  const { user_id, items, client_txn_id } = req.body;
  const effectiveUserId = user_id !== undefined && user_id !== null ? user_id : req.body.customer_id;

  // Role & Workspace Restriction: Admin Portal is restricted from executing checkouts
  if ((req.headers['x-workspace'] || '').toUpperCase() === 'ADMIN') {
    return res.status(403).json({
      success: false,
      error: 'FORBIDDEN',
      code: 'ADMIN_CHECKOUT_RESTRICTED',
      message: 'Access denied: Checkout actions are restricted to the Staff Portal. Please switch to ONAM Staff to execute bills.'
    });
  }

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
          const custRes = await client.query('SELECT id, name, mobile, sponsor_id FROM users WHERE id = $1', [invRes.rows[0].user_id]);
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
        ? client.query('SELECT id, name, mobile, sponsor_id FROM users WHERE id = $1', [parseInt(effectiveUserId, 10)])
        : (req.body.customer_mobile
            ? client.query('SELECT id, name, mobile, sponsor_id FROM users WHERE mobile = $1', [String(req.body.customer_mobile).replace(/\D/g, '').slice(-10)])
            : Promise.resolve({ rows: [] })),
      client.query('SELECT * FROM products WHERE id = ANY($1)', [productIds]),
      generateInvoiceNo(client)
    ]);

    let customer = customerRes.rows[0];
    const productsRows = productsRes.rows;

    if (!customer && req.body.customer_mobile) {
      const cleanMob = String(req.body.customer_mobile).replace(/\D/g, '').slice(-10);
      const custFallback = await client.query('SELECT id, name, mobile, sponsor_id FROM users WHERE mobile = $1', [cleanMob]);
      customer = custFallback.rows[0];
    }

    if (!customer) {
      throw new Error(`Customer with ID ${effectiveUserId} does not exist.`);
    }

    const productMap = new Map((productsRows || []).map(p => [p.id, p]));

    // 2. Validate and prepare items in memory with flexible pricing & authoritative GST
    const preparedItems = [];
    let subtotal = 0; // Taxable value (revenue excluding GST)
    let gst_total = 0; // Total GST
    let cgst_total = 0;
    let sgst_total = 0;
    let igst_total = 0;
    let totalCogs = 0;
    let totalInclusivePayable = 0;

    const userRole = req.user ? (req.user.role || '').toUpperCase() : '';
    const isAdmin = userRole === ROLES.ADMIN || userRole === ROLES.STORE_MANAGER;

    // Place of Supply Determination
    let storeStateCode = '32';
    try {
      const { getConfigPath } = require('../dataPath');
      const fs = require('fs');
      const cfgPath = getConfigPath();
      if (fs.existsSync(cfgPath)) {
        const cfg = JSON.parse(fs.readFileSync(cfgPath, 'utf8'));
        const gstin = cfg?.billDesign?.gstin_number || cfg?.gstin || '';
        if (gstin && gstin.length >= 2 && /^\d{2}/.test(gstin)) {
          storeStateCode = gstin.slice(0, 2);
        }
      }
    } catch (_) {}

    const supplyTypeParam = (req.body.supply_type || req.body.place_of_supply || '').toUpperCase();
    const isInterState = supplyTypeParam === 'INTER_STATE' || 
                         (req.body.customer_state_code && String(req.body.customer_state_code) !== storeStateCode);
    const placeOfSupply = isInterState ? 'INTER_STATE' : 'INTRA_STATE';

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

      // Flexible selling price: Check if custom selling price provided for this invoice
      let actualSellingPrice = product.selling_price;
      let isOverridden = false;
      let overrideReason = null;

      if (item.selling_price !== undefined && item.selling_price !== null && item.selling_price !== '') {
        const parsedOverride = Math.round(Number(item.selling_price));
        if (!isNaN(parsedOverride) && parsedOverride >= 0 && parsedOverride !== product.selling_price) {
          // Verify price override permissions
          if (!isAdmin) {
            // Price below acquisition cost requires Admin authorization
            if (parsedOverride < product.purchase_price) {
              if (!req.body.authorized_by && !req.body.admin_override_token) {
                throw new Error(`Price override below purchase cost (₹${(parsedOverride/100).toFixed(2)} < ₹${(product.purchase_price/100).toFixed(2)}) requires Admin authorization.`);
              }
              overrideReason = `Cashier override below cost authorized by ${req.body.authorized_by || 'Admin'}`;
            } else {
              overrideReason = 'Cashier flexible price override for this bill';
            }
          } else {
            overrideReason = 'Admin flexible price override for this bill';
          }
          actualSellingPrice = parsedOverride;
          isOverridden = true;
        }
      }

      // GST Calculation Mode (defaults to INCLUSIVE as requested)
      const gstMode = (product.gst_mode || 'INCLUSIVE').toUpperCase();
      const gstRate = Number(product.gst_rate || 0);

      let lineTotalPaise = 0;
      let lineTaxablePaise = 0;
      let lineGstPaise = 0;

      if (gstMode === 'INCLUSIVE') {
        // Formula: taxableValue = inclusivePrice / (1 + gstRate / 100); totalGST = inclusivePrice - taxableValue;
        lineTotalPaise = actualSellingPrice * qty;
        lineTaxablePaise = gstRate > 0 ? Math.round(lineTotalPaise / (1 + (gstRate / 100))) : lineTotalPaise;
        lineGstPaise = lineTotalPaise - lineTaxablePaise;
      } else {
        // Exclusive mode
        lineTaxablePaise = actualSellingPrice * qty;
        lineGstPaise = gstRate > 0 ? Math.round((lineTaxablePaise * gstRate) / 100) : 0;
        lineTotalPaise = lineTaxablePaise + lineGstPaise;
      }

      // Tax split based on place of supply
      let itemCgst = 0;
      let itemSgst = 0;
      let itemIgst = 0;

      if (isInterState) {
        itemIgst = lineGstPaise;
      } else {
        itemCgst = Math.floor(lineGstPaise / 2);
        itemSgst = lineGstPaise - itemCgst;
      }

      subtotal += lineTaxablePaise;
      gst_total += lineGstPaise;
      cgst_total += itemCgst;
      sgst_total += itemSgst;
      igst_total += itemIgst;
      totalCogs += product.purchase_price * qty;
      totalInclusivePayable += lineTotalPaise;

      // Format variant description with pack size and unit (e.g. "Basmati Rice - 1 KG")
      const packSizeNum = product.pack_size ? parseFloat(Number(product.pack_size).toFixed(4)) : null;
      const packUnitStr = (product.measurement_unit || '').trim();
      const variantDesc = packSizeNum ? `${packSizeNum} ${packUnitStr}`.trim() : '';
      const resolvedProductName = variantDesc && !product.name.toLowerCase().includes(variantDesc.toLowerCase())
        ? `${product.name} - ${variantDesc}`
        : product.name;

      preparedItems.push({
        product_id: product.id,
        product_name: resolvedProductName,
        sku: product.sku,
        hsn_code: product.hsn_code || 'N/A',
        quantity: qty,
        purchase_price: product.purchase_price,
        selling_price: actualSellingPrice,
        default_selling_price: product.selling_price,
        is_price_overridden: isOverridden,
        price_override_reason: overrideReason,
        gst_rate: gstRate,
        item_subtotal: lineTaxablePaise,
        item_gst: lineGstPaise,
        item_total: lineTotalPaise,
        cgst: itemCgst,
        sgst: itemSgst,
        igst: itemIgst
      });
    }

    const discount_amount_paise = Math.max(0, Math.round(Number(req.body.discount_amount || 0) * 100));
    const gross_after_discount = Math.max(0, totalInclusivePayable - discount_amount_paise);
    const final_total = gross_after_discount;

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

    // 4. Net Profit & MLM Dividend Distributions
    // Standard Accounting: Gross Profit = Net Revenue (excluding GST) - COGS
    let grossProfit = Math.max(0, subtotal - totalCogs);
    let netProfit = Math.max(0, grossProfit - discount_amount_paise);
    let dividendPool = 0;
    let distributions = [];
    let companyRetained = netProfit;

    if (isMlmEnabled()) {
      const commissionResult = await calculateCommissions(client, customer.id, preparedItems, discount_amount_paise, customer);
      grossProfit = commissionResult.grossProfit;
      netProfit = commissionResult.netProfit;
      dividendPool = commissionResult.dividendPool;
      distributions = commissionResult.distributions || [];
      companyRetained = commissionResult.companyRetained;
    }

    // 5. Parallel Stock Deductions
    const updatePromises = [];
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
          net_profit, dividend_pool, payment_status, amount_paid, balance_due, commission_paid, client_txn_id,
          place_of_supply, cgst_total, sgst_total, igst_total
        ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17)
        RETURNING id
      `, [
        invoice_no,
        customer.id,
        subtotal,
        gst_total,
        discount_amount_paise,
        final_total,
        netProfit,
        dividendPool,
        payment_status,
        amount_paid_paise,
        balance_due_paise,
        commission_paid,
        client_txn_id,
        placeOfSupply,
        cgst_total,
        sgst_total,
        igst_total
      ]);
    } else {
      invoiceRes = await client.query(`
        INSERT INTO invoices (
          invoice_no, user_id, subtotal, gst_total, discount_amount, final_total, 
          net_profit, dividend_pool, payment_status, amount_paid, balance_due, commission_paid,
          place_of_supply, cgst_total, sgst_total, igst_total
        ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16)
        RETURNING id
      `, [
        invoice_no,
        customer.id,
        subtotal,
        gst_total,
        discount_amount_paise,
        final_total,
        netProfit,
        dividendPool,
        payment_status,
        amount_paid_paise,
        balance_due_paise,
        commission_paid,
        placeOfSupply,
        cgst_total,
        sgst_total,
        igst_total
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

    // Distribute Commissions ONLY IF INVOICE IS FULLY 'PAID' AND MLM IS ENABLED
    let executedDistributions = [];
    if (isMlmEnabled() && payment_status === 'PAID' && distributions.length > 0) {
      await batchInsertCommissions(client, invoiceId, distributions);
      executedDistributions = distributions;
    }

    await client.query('COMMIT');
    inTransaction = false;

    res.status(201).json({
      success: true,
      message: 'Checkout completed successfully',
      invoice: {
        invoiceId,
        invoice_no,
        customer,
        subtotal,
        gst_total,
        discount_amount: discount_amount_paise,
        final_total,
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
              const custRes = await recoveryClient.query('SELECT id, name, mobile, sponsor_id FROM users WHERE id = $1', [existingInv.rows[0].user_id]);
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
        u.mobile AS customer_mobile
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
