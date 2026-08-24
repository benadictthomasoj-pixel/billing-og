const express = require('express');
const router = express.Router();
const db = require('../db');
const { getSponsorLineage } = require('../commissionEngine');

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
        u.created_at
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
        u.created_at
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
        u.created_at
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
