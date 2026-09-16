const express = require('express');
const router = express.Router();
const db = require('../db');
const { calculateCommissions, getSponsorLineage } = require('../commissionEngine');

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

// POST /api/billing/checkout - High-Speed Atomic POS Checkout & Commission Distribution
router.post('/checkout', async (req, res) => {
  const client = await db.getClient();
  try {
    const { user_id, items, redeem_wallet } = req.body;

    if (!user_id) {
      return res.status(400).json({ success: false, message: 'Customer selection is required.' });
    }

    if (!items || !Array.isArray(items) || items.length === 0) {
      return res.status(400).json({ success: false, message: 'Cart cannot be empty.' });
    }

    await client.query('BEGIN');

    // 1. Fetch Customer (by ID or mobile fallback) and all Cart Products
    const productIds = [...new Set(items.map(i => Number(i.product_id)).filter(id => !isNaN(id)))];
    
    let customer = null;
    const isNumericId = typeof user_id === 'number' || (typeof user_id === 'string' && /^\d+$/.test(user_id));
    
    if (isNumericId) {
      const [customerRes, productsRes] = await Promise.all([
        client.query('SELECT id, name, mobile, sponsor_id, wallet_balance FROM users WHERE id = $1', [parseInt(user_id, 10)]),
        client.query('SELECT * FROM products WHERE id = ANY($1)', [productIds])
      ]);
      customer = customerRes.rows[0];
      var productsRows = productsRes.rows;
    } else {
      const productsRes = await client.query('SELECT * FROM products WHERE id = ANY($1)', [productIds]);
      var productsRows = productsRes.rows;
      if (req.body.customer_mobile) {
        const cleanMob = String(req.body.customer_mobile).replace(/\D/g, '').slice(-10);
        const customerRes = await client.query('SELECT id, name, mobile, sponsor_id, wallet_balance FROM users WHERE mobile = $1', [cleanMob]);
        customer = customerRes.rows[0];
      }
    }

    if (!customer && req.body.customer_mobile) {
      const cleanMob = String(req.body.customer_mobile).replace(/\D/g, '').slice(-10);
      const customerRes = await client.query('SELECT id, name, mobile, sponsor_id, wallet_balance FROM users WHERE mobile = $1', [cleanMob]);
      customer = customerRes.rows[0];
    }

    if (!customer) {
      throw new Error(`Customer with ID ${user_id} does not exist.`);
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

    // 3. Handle Wallet Redemption
    let wallet_deducted = 0;
    let currentCustomerWallet = customer.wallet_balance;

    if (redeem_wallet && currentCustomerWallet > 0) {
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

    // 4. Fast Net Profit & MLM Dividend Distributions (with customer lineage optimized)
    const commissionResult = await calculateCommissions(client, customer.id, preparedItems, discount_amount_paise, customer);
    const { grossProfit, netProfit, dividendPool, distributions, companyRetained } = commissionResult;

    // 5. Parallel Stock Deductions, Wallet deduction (if any), and Invoice No generation
    const parallelOps = [
      generateInvoiceNo(client)
    ];

    if (wallet_deducted > 0) {
      parallelOps.push(client.query('UPDATE users SET wallet_balance = $1 WHERE id = $2', [currentCustomerWallet, customer.id]));
    }

    for (const item of preparedItems) {
      parallelOps.push(client.query('UPDATE products SET stock = stock - $1 WHERE id = $2', [item.quantity, item.product_id]));
    }

    const [invoice_no] = await Promise.all(parallelOps);

    // 6. Generate Invoice
    const commission_paid = payment_status === 'PAID' ? 1 : 0;

    const invoiceRes = await client.query(`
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
    const invoiceId = invoiceRes.rows[0].id;

    // 7. Parallel Batch Insert: Invoice Items, Payments, Commissions, and Wallet Credits
    const postInvoiceOps = [];

    // Batch insert invoice items
    postInvoiceOps.push(batchInsertInvoiceItems(client, invoiceId, preparedItems));

    // Record initial payment installment if any cash/payment was received
    if (amount_paid_paise > 0) {
      postInvoiceOps.push(client.query(`
        INSERT INTO invoice_payments (invoice_id, user_id, amount_received, payment_note)
        VALUES ($1, $2, $3, $4)
      `, [invoiceId, customer.id, amount_paid_paise, 'Initial Checkout Payment']));
    }

    // Distribute Commissions & Credit Wallets ONLY IF INVOICE IS FULLY 'PAID'
    let executedDistributions = [];
    if (payment_status === 'PAID' && distributions.length > 0) {
      postInvoiceOps.push(batchInsertCommissions(client, invoiceId, distributions));

      for (const dist of distributions) {
        postInvoiceOps.push(client.query(`
          UPDATE users 
          SET wallet_balance = wallet_balance + $1 
          WHERE id = $2
        `, [dist.amount, dist.user_id]));
      }
      executedDistributions = distributions;
    }

    await Promise.all(postInvoiceOps);

    await client.query('COMMIT');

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
    await client.query('ROLLBACK');
    res.status(400).json({ success: false, message: error.message });
  } finally {
    client.release();
  }
});

// GET /api/billing/invoices - list recent invoices
router.get('/invoices', async (req, res) => {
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
router.get('/invoices/:id', async (req, res) => {
  try {
    const invoiceId = req.params.id;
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

module.exports = router;
