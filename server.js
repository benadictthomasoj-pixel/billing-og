const express = require('express');
const path = require('path');
const cors = require('cors');

// Ensure db initializes
require('./server/db');

const productsRouter = require('./server/routes/products');
const customersRouter = require('./server/routes/customers');
const billingRouter = require('./server/routes/billing');
const reportsRouter = require('./server/routes/reports');
const exportRouter = require('./server/routes/export');
const { initAutomatedBackups } = require('./server/backupEngine');

const app = express();
const PORT = process.env.PORT || 3000;

app.use(cors());
app.use(express.json());
app.use(express.urlencoded({ extended: true }));

// Serve frontend static assets
app.use(express.static(path.join(__dirname, 'public')));
app.use('/portal', express.static(path.join(__dirname, 'public_portal')));

// API Routes
app.use('/api/products', productsRouter);
app.use('/api/v1/products', productsRouter);
app.use('/api/inventory', productsRouter);
app.use('/api/v1/inventory', productsRouter);
app.use('/api/customers', customersRouter);
app.use('/api/v1/customers', customersRouter);
app.use('/api/billing', billingRouter);
app.use('/api/reports', reportsRouter);
app.use('/api/v1/export', exportRouter);
app.use('/api/v1/backups', exportRouter);
app.use('/api/v1/portal', require('./server/routes/portalAPI'));
app.use('/api/v1/payouts', require('./server/routes/payouts'));
app.use('/api/payouts', require('./server/routes/payouts'));

// Initialize daily automated backup cron job (11:59 PM)
initAutomatedBackups();

// Fallback for SPA (POS dashboard or Portal)
app.use((req, res) => {
  if (req.path.startsWith('/portal')) {
    return res.sendFile(path.join(__dirname, 'public_portal', 'index.html'));
  }
  res.sendFile(path.join(__dirname, 'public', 'index.html'));
});

app.listen(PORT, () => {
  console.log(`====================================================`);
  console.log(` Retail POS & Inventory Management System Running `);
  console.log(` Local URL: http://localhost:${PORT}                 `);
  console.log(` SQLite DB: pos_store.db (Zero-latency offline)     `);
  console.log(` MLM Engine: 5-Generation Dividend Active (35% Pool)`);
  console.log(` Backup Engine: Local /backups & Auto 11:59PM Active`);
  console.log(`====================================================`);
});
