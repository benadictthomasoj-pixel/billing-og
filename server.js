require('dotenv').config();
const express = require('express');
const path = require('path');
const cors = require('cors');

// Ensure db initializes & import connection tester
const { testDatabaseConnection } = require('./server/db');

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
app.use('/api/v1/reports', reportsRouter);
app.use('/api/v1/export', exportRouter);
app.use('/api/v1/backups', exportRouter);
app.use('/api/v1/portal', require('./server/routes/portalAPI'));
app.use('/api/v1/payouts', require('./server/routes/payouts'));
app.use('/api/payouts', require('./server/routes/payouts'));
app.use('/api/otp', require('./server/routes/otp'));
app.use('/api/v1/otp', require('./server/routes/otp'));
app.use('/api/auth', require('./server/routes/auth'));
app.use('/api/v1/auth', require('./server/routes/auth'));

// Emergency DB Reconnection Admin Route
app.get('/api/v1/reconnect-db', async (req, res) => {
  try {
    const { reconnectDatabase } = require('./server/db');
    await reconnectDatabase();
    res.json({ success: true, message: "Supabase connection forcefully reset." });
  } catch (err) {
    console.error("Error resetting Supabase pool:", err);
    res.status(500).json({ success: false, error: err.message, message: "Failed to reset Supabase pool." });
  }
});

// Initialize daily automated backup cron job (11:59 PM)
initAutomatedBackups();

// Fallback for SPA (POS dashboard or Portal)
app.use((req, res) => {
  if (req.path.startsWith('/portal')) {
    return res.sendFile(path.join(__dirname, 'public_portal', 'index.html'));
  }
  res.sendFile(path.join(__dirname, 'public', 'index.html'));
});

async function startServer() {
  await testDatabaseConnection();

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`====================================================`);
    console.log(` Retail POS & Inventory Management System Running `);
    console.log(` Local URL: http://localhost:${PORT}                 `);
    console.log(` Mobile Network URL: http://172.20.107.146:${PORT}/portal`);
    console.log(` Database: PostgreSQL (Supabase Cloud)              `);
    console.log(` MLM Engine: 5-Generation Dividend Active (35% Pool)`);
    console.log(` Backup Engine: Local /backups & Auto 11:59PM Active`);
    console.log(`====================================================`);
  });
}

startServer();
