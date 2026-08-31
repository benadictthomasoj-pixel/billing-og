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

// POST /api/billing/checkout - Atomic POS Checkout & Commission Distribution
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

    // 1. Validate Customer
    const customerRes = await client.query('SELECT id, name, mobile, sponsor_id, wallet_balance FROM users WHERE id = $1', [user_id]);
    const customer = customerRes.rows[0];
    if (!customer) {
      throw new Error(`Customer with ID ${user_id} does not exist.`);
    }

    // 2. Validate and lock products & stock
    const preparedItems = [];
    let subtotal = 0;
    let gst_total = 0;

    for (const item of items) {
      const qty = parseInt(item.quantity, 10);
      if (!qty || qty <= 0) {
        throw new Error(`Invalid quantity for item ID ${item.product_id}`);
      }

      const prodRes = await client.query('SELECT * FROM products WHERE id = $1', [item.product_id]);
      const product = prodRes.rows[0];
      if (!product) {
        throw new Error(`Product with ID ${item.product_id} not found.`);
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
      await client.query('UPDATE users SET wallet_balance = $1 WHERE id = $2', [currentCustomerWallet, customer.id]);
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

    // 4. Calculate Net Profit & MLM Dividend Distributions (with Discount deducted from profit)
    const commissionResult = await calculateCommissions(client, customer.id, preparedItems, discount_amount_paise);
    const { grossProfit, netProfit, dividendPool, distributions, companyRetained } = commissionResult;

    // 5. Deduct Product Stock
    for (const item of preparedItems) {
      await client.query('UPDATE products SET stock = stock - $1 WHERE id = $2', [item.quantity, item.product_id]);
    }

    // 6. Generate Invoice
    const invoice_no = await generateInvoiceNo(client);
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

    // 7. Insert Invoice Items
    for (const item of preparedItems) {
      await client.query(`
        INSERT INTO invoice_items (
          invoice_id, product_id, product_name, sku, quantity,
          purchase_price, selling_price, gst_rate, item_subtotal, item_gst, item_total
        ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)
      `, [
        invoiceId,
        item.product_id,
        item.product_name,
        item.sku,
        item.quantity,
        item.purchase_price,
        item.selling_price,
        item.gst_rate,
        item_subtotal,
        item_gst,
        item_total
      ]);
    }

    // 8. Record initial payment installment if any cash/payment was received
    if (amount_paid_paise > 0) {
      await client.query(`
        INSERT INTO invoice_payments (invoice_id, user_id, amount_received, payment_note)
        VALUES ($1, $2, $3, $4)
      `, [invoiceId, customer.id, amount_paid_paise, 'Initial Checkout Payment']);
    }

    // 9. CRITICAL MLM GUARD: Distribute Commissions & Credit Wallets ONLY IF INVOICE IS FULLY 'PAID'
    let executedDistributions = [];
    if (payment_status === 'PAID') {
      for (const dist of distributions) {
        await client.query(`
          INSERT INTO commissions (
            invoice_id, user_id, generation_level, percentage, amount
          ) VALUES ($1, $2, $3, $4, $5)
        `, [invoiceId, dist.user_id, dist.level, dist.percentage, dist.amount]);

        await client.query(`
          UPDATE users 
          SET wallet_balance = wallet_balance + $1 
          WHERE id = $2
        `, [dist.amount, dist.user_id]);
      }
      executedDistributions = distributions;
    }

    // 10. Fetch updated customer wallet
    const updatedCustomerRes = await client.query('SELECT * FROM users WHERE id = $1', [customer.id]);

    await client.query('COMMIT');

    res.status(201).json({
      success: true,
      message: 'Checkout completed successfully',
      invoice: {
        invoiceId,
        invoice_no,
        customer: updatedCustomerRes.rows[0],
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
