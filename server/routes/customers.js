const express = require('express');
const router = express.Router();
const db = require('../db');
const { calculateCommissions, getSponsorLineage } = require('../commissionEngine');

function maskMobile(mobile) {
  if (!mobile) return '+91 ******0000';
  const clean = mobile.replace(/\D/g, '');
  if (clean.length >= 4) {
    return `+91 ******${clean.slice(-4)}`;
  }
  return `+91 ******`;
}

// GET /api/customers/search or /api/v1/customers/search - Predictive search by name or mobile
router.get('/search', (req, res) => {
  try {
    const { q } = req.query;
    if (!q || !q.trim()) {
      return res.json({ success: true, count: 0, customers: [] });
    }

    const term = `%${q.trim()}%`;
    const users = db.prepare(`
      SELECT 
        u.id, 
        u.name, 
        u.mobile, 
        u.sponsor_id, 
        s.name AS sponsor_name, 
        s.mobile AS sponsor_mobile,
        u.wallet_balance, 
        u.created_at,
        (SELECT COALESCE(SUM(balance_due), 0) FROM invoices WHERE user_id = u.id AND balance_due > 0) AS pending_balance
      FROM users u
      LEFT JOIN users s ON u.sponsor_id = s.id
      WHERE u.name LIKE ? OR u.mobile LIKE ?
      ORDER BY u.id DESC
      LIMIT 15
    `).all(term, term);

    const maskedCustomers = users.map(u => ({
      id: u.id,
      name: u.name,
      mobile: u.mobile,
      masked_mobile: maskMobile(u.mobile),
      last4: u.mobile ? u.mobile.slice(-4) : '',
      wallet_balance: u.wallet_balance,
      wallet_balance_rupees: Number(((u.wallet_balance || 0) / 100).toFixed(2)),
      pending_balance: u.pending_balance || 0,
      pending_balance_rupees: Number(((u.pending_balance || 0) / 100).toFixed(2)),
      sponsor_id: u.sponsor_id,
      sponsor_name: u.sponsor_name || 'None',
      created_at: u.created_at
    }));

    res.json({ success: true, count: maskedCustomers.length, customers: maskedCustomers });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
});

// GET /api/customers - list all customers
router.get('/', (req, res) => {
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
        u.wallet_balance, 
        u.created_at,
        (SELECT COALESCE(SUM(balance_due), 0) FROM invoices WHERE user_id = u.id AND balance_due > 0) AS pending_balance
      FROM users u
      LEFT JOIN users s ON u.sponsor_id = s.id
    `;
    let params = [];

    if (q && q.trim()) {
      query += ` WHERE u.name LIKE ? OR u.mobile LIKE ?`;
      const term = `%${q.trim()}%`;
      params = [term, term];
    }

    query += ` ORDER BY u.id DESC`;

    const customers = db.prepare(query).all(...params);
    res.json({ success: true, customers });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
});

// GET /api/customers/mobile/:mobile - quick search by mobile
router.get('/mobile/:mobile', (req, res) => {
  try {
    const mobile = req.params.mobile.trim();
    const customer = db.prepare(`
      SELECT 
        u.id, 
        u.name, 
        u.mobile, 
        u.sponsor_id, 
        s.name AS sponsor_name, 
        s.mobile AS sponsor_mobile,
        u.wallet_balance, 
        u.created_at,
        (SELECT COALESCE(SUM(balance_due), 0) FROM invoices WHERE user_id = u.id AND balance_due > 0) AS pending_balance
      FROM users u
      LEFT JOIN users s ON u.sponsor_id = s.id
      WHERE u.mobile = ?
    `).get(mobile);

    if (!customer) {
      return res.status(404).json({ success: false, message: 'Customer not found' });
    }

    // Also get 5-gen lineage
    let lineage = [];
    try {
      lineage = getSponsorLineage(db, customer.id);
    } catch (e) {
      lineage = [];
    }

    res.json({ success: true, customer, lineage });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
});

// GET /api/customers/:id/unpaid-invoices - get unpaid and partially paid bills for customer
router.get('/:id/unpaid-invoices', (req, res) => {
  try {
    const customerId = req.params.id;
    const unpaidInvoices = db.prepare(`
      SELECT 
        id, invoice_no, final_total, amount_paid, balance_due, payment_status, created_at
      FROM invoices
      WHERE user_id = ? AND balance_due > 0
      ORDER BY id ASC
    `).all(customerId);

    const totalDue = unpaidInvoices.reduce((acc, inv) => acc + inv.balance_due, 0);

    res.json({
      success: true,
      invoices: unpaidInvoices,
      total_pending_paise: totalDue,
      total_pending_rupees: Number((totalDue / 100).toFixed(2))
    });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
});

// POST /api/customers/:id/pay-dues or /api/v1/customers/:id/pay-dues - Collect pending dues (FIFO payment & MLM unlock)
router.post('/:id/pay-dues', (req, res) => {
  try {
    const customerId = req.params.id;
    const { amount_received, payment_note } = req.body;

    if (!amount_received || isNaN(amount_received) || Number(amount_received) <= 0) {
      return res.status(400).json({ success: false, message: 'Amount received must be greater than 0.' });
    }

    const paymentPaise = Math.round(Number(amount_received) * 100);

    // Atomic transaction for FIFO dues deduction and MLM commission triggering
    const executePayment = db.transaction(() => {
      const customer = db.prepare('SELECT * FROM users WHERE id = ?').get(customerId);
      if (!customer) {
        throw new Error(`Customer with ID ${customerId} not found.`);
      }

      const unpaidInvoices = db.prepare(`
        SELECT * FROM invoices 
        WHERE user_id = ? AND balance_due > 0 
        ORDER BY id ASC
      `).all(customerId);

      if (unpaidInvoices.length === 0) {
        throw new Error('Customer does not have any pending unpaid bills.');
      }

      let remainingPayment = paymentPaise;
      const settledInvoices = [];
      const unlockedCommissions = [];

      const updateInvoiceStmt = db.prepare(`
        UPDATE invoices 
        SET amount_paid = ?, balance_due = ?, payment_status = ?, commission_paid = ? 
        WHERE id = ?
      `);

      const insertPaymentRecordStmt = db.prepare(`
        INSERT INTO invoice_payments (invoice_id, user_id, amount_received, payment_note)
        VALUES (?, ?, ?, ?)
      `);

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

      const getItemStmt = db.prepare('SELECT * FROM invoice_items WHERE invoice_id = ?');

      for (const inv of unpaidInvoices) {
        if (remainingPayment <= 0) break;

        const payForThisInvoice = Math.min(remainingPayment, inv.balance_due);
        const newBalance = inv.balance_due - payForThisInvoice;
        const newPaid = inv.amount_paid + payForThisInvoice;
        const newStatus = newBalance === 0 ? 'PAID' : 'PARTIAL';
        let commissionPaid = inv.commission_paid;

        // Record payment installment
        insertPaymentRecordStmt.run(
          inv.id,
          customer.id,
          payForThisInvoice,
          payment_note || 'Khata Dues Collection'
        );

        // MLM UNLOCK: When invoice becomes fully PAID, trigger delayed 5-generation commissions!
        if (newStatus === 'PAID' && inv.commission_paid === 0) {
          const items = getItemStmt.all(inv.id);
          const commissionResult = calculateCommissions(db, customer.id, items, inv.discount_amount);
          
          for (const dist of commissionResult.distributions) {
            insertCommissionStmt.run(
              inv.id,
              dist.user_id,
              dist.level,
              dist.percentage,
              dist.amount
            );
            creditWalletStmt.run(dist.amount, dist.user_id);
          }

          commissionPaid = 1;
          unlockedCommissions.push({
            invoice_no: inv.invoice_no,
            distributions: commissionResult.distributions
          });
        }

        updateInvoiceStmt.run(newPaid, newBalance, newStatus, commissionPaid, inv.id);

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
      const pendingTotalRow = db.prepare(`
        SELECT COALESCE(SUM(balance_due), 0) as total_due 
        FROM invoices 
        WHERE user_id = ? AND balance_due > 0
      `).get(customerId);

      return {
        customer_id: customer.id,
        amount_collected_paise: paymentPaise - remainingPayment,
        remaining_pending_paise: pendingTotalRow.total_due,
        settled_invoices: settledInvoices,
        unlocked_commissions: unlockedCommissions
      };
    });

    const result = executePayment();
    res.json({
      success: true,
      message: 'Pending payment recorded successfully.',
      data: result
    });
  } catch (error) {
    res.status(400).json({ success: false, message: error.message });
  }
});

// POST /api/customers - register new customer
router.post('/', (req, res) => {
  try {
    const { name, mobile, sponsor_mobile, sponsor_id } = req.body;

    if (!name || !mobile) {
      return res.status(400).json({ success: false, message: 'Customer Name and Mobile Number are required.' });
    }

    const cleanMobile = mobile.trim();
    const existing = db.prepare('SELECT id FROM users WHERE mobile = ?').get(cleanMobile);
    if (existing) {
      return res.status(400).json({ success: false, message: `Customer with mobile ${cleanMobile} already exists.` });
    }

    let resolvedSponsorId = null;

    if (sponsor_id) {
      const sp = db.prepare('SELECT id FROM users WHERE id = ?').get(sponsor_id);
      if (sp) resolvedSponsorId = sp.id;
    } else if (sponsor_mobile && sponsor_mobile.trim()) {
      const sp = db.prepare('SELECT id FROM users WHERE mobile = ?').get(sponsor_mobile.trim());
      if (!sp) {
        return res.status(400).json({ success: false, message: `Sponsor with mobile '${sponsor_mobile.trim()}' was not found.` });
      }
      resolvedSponsorId = sp.id;
    }

    const insertStmt = db.prepare(`
      INSERT INTO users (name, mobile, sponsor_id, wallet_balance)
      VALUES (?, ?, ?, 0)
    `);

    const result = insertStmt.run(name.trim(), cleanMobile, resolvedSponsorId);
    const newCustomer = db.prepare(`
      SELECT 
        u.id, 
        u.name, 
        u.mobile, 
        u.sponsor_id, 
        s.name AS sponsor_name, 
        s.mobile AS sponsor_mobile,
        u.wallet_balance, 
        u.created_at
      FROM users u
      LEFT JOIN users s ON u.sponsor_id = s.id
      WHERE u.id = ?
    `).get(result.lastInsertRowid);

    res.status(201).json({ success: true, customer: newCustomer, message: 'Customer registered successfully' });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
});

// GET /api/customers/:id/lineage - get sponsor tree
router.get('/:id/lineage', (req, res) => {
  try {
    const customerId = req.params.id;
    const lineage = getSponsorLineage(db, customerId);
    res.json({ success: true, lineage });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
});

// GET /api/customers/:id/commissions - get commission logs for a customer
router.get('/:id/commissions', (req, res) => {
  try {
    const customerId = req.params.id;
    const commissions = db.prepare(`
      SELECT 
        c.*, 
        i.invoice_no,
        i.created_at AS invoice_date
      FROM commissions c
      JOIN invoices i ON c.invoice_id = i.id
      WHERE c.user_id = ?
      ORDER BY c.id DESC
    `).all(customerId);

    res.json({ success: true, commissions });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
});

module.exports = router;
