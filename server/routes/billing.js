const express = require('express');
const router = express.Router();
const db = require('../db');
const { calculateCommissions, getSponsorLineage } = require('../commissionEngine');

// Generate unique invoice number: INV-YYYYMMDD-XXXX
function generateInvoiceNo() {
  const date = new Date();
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  const datePrefix = `INV-${y}${m}${d}`;

  const lastInv = db.prepare(`
    SELECT invoice_no FROM invoices 
    WHERE invoice_no LIKE ? 
    ORDER BY id DESC LIMIT 1
  `).get(`${datePrefix}-%`);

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
router.post('/checkout', (req, res) => {
  try {
    const { user_id, items, redeem_wallet } = req.body;

    if (!user_id) {
      return res.status(400).json({ success: false, message: 'Customer selection is required.' });
    }

    if (!items || !Array.isArray(items) || items.length === 0) {
      return res.status(400).json({ success: false, message: 'Cart cannot be empty.' });
    }

    // Atomic Transaction Execution
    const executeCheckout = db.transaction(() => {
      // 1. Validate Customer
      const customer = db.prepare('SELECT id, name, mobile, sponsor_id, wallet_balance FROM users WHERE id = ?').get(user_id);
      if (!customer) {
        throw new Error(`Customer with ID ${user_id} does not exist.`);
      }

      // 2. Validate and lock products & stock
      const getProductStmt = db.prepare('SELECT * FROM products WHERE id = ?');
      const preparedItems = [];
      let subtotal = 0;
      let gst_total = 0;

      for (const item of items) {
        const qty = parseInt(item.quantity, 10);
        if (!qty || qty <= 0) {
          throw new Error(`Invalid quantity for item ID ${item.product_id}`);
        }

        const product = getProductStmt.get(item.product_id);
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
        db.prepare('UPDATE users SET wallet_balance = ? WHERE id = ?').run(currentCustomerWallet, customer.id);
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
      const commissionResult = calculateCommissions(db, customer.id, preparedItems, discount_amount_paise);
      const { grossProfit, netProfit, dividendPool, distributions, companyRetained } = commissionResult;

      // 5. Deduct Product Stock
      const updateStockStmt = db.prepare('UPDATE products SET stock = stock - ? WHERE id = ?');
      for (const item of preparedItems) {
        updateStockStmt.run(item.quantity, item.product_id);
      }

      // 6. Generate Invoice
      const invoice_no = generateInvoiceNo();
      const commission_paid = payment_status === 'PAID' ? 1 : 0;

      const insertInvoiceStmt = db.prepare(`
        INSERT INTO invoices (
          invoice_no, user_id, subtotal, gst_total, discount_amount, final_total, 
          wallet_deducted, net_profit, dividend_pool, payment_status, amount_paid, balance_due, commission_paid
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `);

      const invoiceRes = insertInvoiceStmt.run(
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
      );
      const invoiceId = invoiceRes.lastInsertRowid;

      // 7. Insert Invoice Items
      const insertItemStmt = db.prepare(`
        INSERT INTO invoice_items (
          invoice_id, product_id, product_name, sku, quantity,
          purchase_price, selling_price, gst_rate, item_subtotal, item_gst, item_total
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `);

      for (const item of preparedItems) {
        insertItemStmt.run(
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

      // 8. Record initial payment installment if any cash/payment was received
      if (amount_paid_paise > 0) {
        db.prepare(`
          INSERT INTO invoice_payments (invoice_id, user_id, amount_received, payment_note)
          VALUES (?, ?, ?, ?)
        `).run(invoiceId, customer.id, amount_paid_paise, 'Initial Checkout Payment');
      }

      // 9. CRITICAL MLM GUARD: Distribute Commissions & Credit Wallets ONLY IF INVOICE IS FULLY 'PAID'
      let executedDistributions = [];
      if (payment_status === 'PAID') {
        const insertCommissionStmt = db.prepare(`
          INSERT INTO commissions (
            invoice_id, user_id, generation_level, percentage, amount
          ) VALUES (?, ?, ?, ?, ?)
        `);

        const creditWalletStmt = db.prepare(`
          UPDATE users 
          SET wallet_balance = wallet_balance + ? 
          WHERE id = ?
        `);

        for (const dist of distributions) {
          insertCommissionStmt.run(
            invoiceId,
            dist.user_id,
            dist.level,
            dist.percentage,
            dist.amount
          );
          creditWalletStmt.run(dist.amount, dist.user_id);
        }
        executedDistributions = distributions;
      }

      // 10. Fetch updated customer wallet
      const updatedCustomer = db.prepare('SELECT * FROM users WHERE id = ?').get(customer.id);

      return {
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
      };
    });

    const result = executeCheckout();
    res.status(201).json({
      success: true,
      message: 'Checkout completed successfully',
      invoice: result
    });
  } catch (error) {
    res.status(400).json({ success: false, message: error.message });
  }
});

// GET /api/billing/invoices - list recent invoices
router.get('/invoices', (req, res) => {
  try {
    const invoices = db.prepare(`
      SELECT 
        i.*,
        u.name AS customer_name,
        u.mobile AS customer_mobile
      FROM invoices i
      JOIN users u ON i.user_id = u.id
      ORDER BY i.id DESC
      LIMIT 100
    `).all();

    res.json({ success: true, invoices });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
});

// GET /api/billing/invoices/:id - full invoice details
router.get('/invoices/:id', (req, res) => {
  try {
    const invoiceId = req.params.id;
    const invoice = db.prepare(`
      SELECT 
        i.*,
        u.name AS customer_name,
        u.mobile AS customer_mobile,
        u.wallet_balance AS current_wallet_balance
      FROM invoices i
      JOIN users u ON i.user_id = u.id
      WHERE i.id = ?
    `).get(invoiceId);

    if (!invoice) {
      return res.status(404).json({ success: false, message: 'Invoice not found' });
    }

    const items = db.prepare('SELECT * FROM invoice_items WHERE invoice_id = ?').all(invoiceId);
    const commissions = db.prepare(`
      SELECT 
        c.*,
        u.name AS beneficiary_name,
        u.mobile AS beneficiary_mobile
      FROM commissions c
      JOIN users u ON c.user_id = u.id
      WHERE c.invoice_id = ?
      ORDER BY c.generation_level ASC
    `).all(invoiceId);

    res.json({
      success: true,
      invoice: {
        ...invoice,
        items,
        commissions
      }
    });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
});

module.exports = router;
