const express = require('express');
const router = express.Router();
const db = require('../db');
const { calculateCommissions, getSponsorLineage } = require('../commissionEngine');
const AIKhataRiskEngine = require('../aiKhataRiskEngine');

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
        u.wallet_balance, 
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

    res.json(result.rows);
  } catch (err) {
    console.error("Route Error:", err);
    res.status(500).json({ success: false, error: err.message, message: err.message });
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
        u.wallet_balance, 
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
    res.json(result.rows);
  } catch (err) {
    console.error("Route Error:", err);
    res.status(500).json({ success: false, error: err.message, message: err.message });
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
        u.wallet_balance, 
        u.created_at,
        (SELECT COALESCE(SUM(balance_due), 0) FROM invoices WHERE user_id = u.id AND balance_due > 0) AS pending_balance
      FROM users u
      LEFT JOIN users s ON u.sponsor_id = s.id
      WHERE u.mobile = $1 OR u.name ILIKE $2
      ORDER BY CASE WHEN u.mobile = $1 THEN 1 ELSE 2 END
      LIMIT 1
    `, [mobile, `%${mobile}%`]);

    const customer = result.rows[0];

    if (!customer) {
      return res.status(404).json({ success: false, error: 'Customer not found', message: 'Customer not found' });
    }

    res.json(result.rows[0]);
  } catch (err) {
    console.error("Route Error:", err);
    res.status(500).json({ success: false, error: err.message, message: err.message });
  }
});

// GET /api/customers/:id - get single customer by ID
router.get('/:id', async (req, res) => {
  try {
    const customerId = req.params.id;
    const result = await db.query(`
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
      WHERE u.id = $1
    `, [customerId]);

    if (result.rows.length === 0) {
      return res.status(404).json({ success: false, error: 'Customer not found', message: 'Customer not found' });
    }

    res.json(result.rows[0]);
  } catch (err) {
    console.error("Route Error:", err);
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

    const invoices = result.rows || [];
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
    res.status(500).json({ success: false, error: err.message, message: err.message });
  }
});

// POST /api/customers/:id/pay-dues or /api/v1/customers/:id/pay-dues - Collect pending dues (FIFO payment & MLM unlock)
router.post('/:id/pay-dues', async (req, res) => {
  const client = await db.getClient();
  try {
    const customerId = req.params.id;
    const { amount_received, payment_note } = req.body;

    if (!amount_received || isNaN(amount_received) || Number(amount_received) <= 0) {
      return res.status(400).json({ success: false, message: 'Amount received must be greater than 0.' });
    }

    const paymentPaise = Math.round(Number(amount_received) * 100);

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

    const unpaidInvoices = unpaidRes.rows;

    if (unpaidInvoices.length === 0) {
      throw new Error('Customer does not have any pending unpaid bills.');
    }

    let remainingPayment = paymentPaise;
    const settledInvoices = [];
    const unlockedCommissions = [];

    for (const inv of unpaidInvoices) {
      if (remainingPayment <= 0) break;

      const balanceDue = parseInt(inv.balance_due, 10);
      const amountPaid = parseInt(inv.amount_paid, 10);
      const payForThisInvoice = Math.min(remainingPayment, balanceDue);
      const newBalance = balanceDue - payForThisInvoice;
      const newPaid = amountPaid + payForThisInvoice;
      const newStatus = newBalance === 0 ? 'PAID' : 'PARTIAL';
      let commissionPaid = inv.commission_paid;

      // Record payment installment
      await client.query(`
        INSERT INTO invoice_payments (invoice_id, user_id, amount_received, payment_note)
        VALUES ($1, $2, $3, $4)
      `, [inv.id, customer.id, payForThisInvoice, payment_note || 'Khata Dues Collection']);

      // MLM UNLOCK: When invoice becomes fully PAID, trigger delayed 5-generation commissions!
      if (newStatus === 'PAID' && inv.commission_paid === 0) {
        const itemRes = await client.query('SELECT * FROM invoice_items WHERE invoice_id = $1', [inv.id]);
        const items = itemRes.rows;
        const commissionResult = await calculateCommissions(client, customer.id, items, inv.discount_amount);
        
        for (const dist of commissionResult.distributions) {
          await client.query(`
            INSERT INTO commissions (
              invoice_id, user_id, generation_level, percentage, amount
            ) VALUES ($1, $2, $3, $4, $5)
          `, [inv.id, dist.user_id, dist.level, dist.percentage, dist.amount]);

          await client.query(`
            UPDATE users 
            SET wallet_balance = wallet_balance + $1 
            WHERE id = $2
          `, [dist.amount, dist.user_id]);
        }

        commissionPaid = 1;
        unlockedCommissions.push({
          invoice_no: inv.invoice_no,
          distributions: commissionResult.distributions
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

    res.json({
      success: true,
      message: 'Pending payment recorded successfully.',
      data: {
        customer_id: customer.id,
        amount_collected_paise: paymentPaise - remainingPayment,
        remaining_pending_paise: parseInt(pendingTotalRow.rows[0].total_due, 10),
        settled_invoices: settledInvoices,
        unlocked_commissions: unlockedCommissions
      }
    });
  } catch (error) {
    console.error("Route Error:", error);
    await client.query('ROLLBACK');
    res.status(400).json({ success: false, message: error.message });
  } finally {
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
        u.wallet_balance, 
        u.created_at,
        (SELECT COALESCE(SUM(balance_due), 0) FROM invoices WHERE user_id = u.id AND balance_due > 0) AS pending_balance
      FROM users u
      LEFT JOIN users s ON u.sponsor_id = s.id
      WHERE u.mobile = $1 OR u.mobile ILIKE $2
      LIMIT 1
    `, [rawMobile, `%${cleanMobile}%`]);

    if (existing.rows.length > 0) {
      const existingCustomer = existing.rows[0];
      return res.status(200).json({
        success: true,
        customer: existingCustomer,
        message: `Customer "${existingCustomer.name}" loaded successfully.`
      });
    }

    let resolvedSponsorId = null;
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

    let insertRes;
    try {
      insertRes = await db.query(`
        INSERT INTO users (name, mobile, sponsor_id, wallet_balance)
        VALUES ($1, $2, $3, 0)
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
            u.wallet_balance, 
            u.created_at,
            (SELECT COALESCE(SUM(balance_due), 0) FROM invoices WHERE user_id = u.id AND balance_due > 0) AS pending_balance
          FROM users u
          LEFT JOIN users s ON u.sponsor_id = s.id
          WHERE u.mobile = $1 OR u.mobile ILIKE $2
          LIMIT 1
        `, [rawMobile, `%${cleanMobile}%`]);

        if (fallbackRes.rows.length > 0) {
          return res.status(200).json({
            success: true,
            customer: fallbackRes.rows[0],
            message: `Customer "${fallbackRes.rows[0].name}" loaded successfully.`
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
        u.wallet_balance, 
        u.created_at,
        0 AS pending_balance
      FROM users u
      LEFT JOIN users s ON u.sponsor_id = s.id
      WHERE u.id = $1
    `, [newCustomerId]);

    res.status(201).json({ success: true, customer: newCustomerRes.rows[0], message: 'Customer registered successfully' });
  } catch (err) {
    console.error("Route Error:", err);
    res.status(500).json({ success: false, error: err.message, message: err.message });
  }
});

// GET /api/customers/:id/lineage - get sponsor tree
router.get('/:id/lineage', async (req, res) => {
  try {
    const customerId = req.params.id;
    const lineage = await getSponsorLineage(db, customerId);
    res.json({ success: true, lineage });
  } catch (err) {
    console.error("Route Error:", err);
    res.status(500).json({ success: false, error: err.message, message: err.message });
  }
});

// GET /api/customers/:id/commissions - get commission logs for a customer
router.get('/:id/commissions', async (req, res) => {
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
    res.status(500).json({ success: false, error: err.message, message: err.message });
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

module.exports = router;
