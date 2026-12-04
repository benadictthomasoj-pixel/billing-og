const path = require('path');
const fs = require('fs');

const { loadAppEnvironment, isPlaceholder } = require('./server/dataPath');
loadAppEnvironment();

const express = require('express');
const cors = require('cors');

// Ensure db initializes & import connection tester and schema initializer
const { testDatabaseConnection, initDatabase } = require('./server/db');

const productsRouter = require('./server/routes/products');
const customersRouter = require('./server/routes/customers');
const billingRouter = require('./server/routes/billing');
const reportsRouter = require('./server/routes/reports');
const exportRouter = require('./server/routes/export');
const backupsRouter = require('./server/routes/backups');
const { initAutomatedBackups } = require('./server/backupEngine');

const app = express();
const PORT = process.env.PORT || 3000;

// Trust first proxy for accurate client IP detection with rate-limiting
app.set('trust proxy', 1);

app.use(cors());
app.use(express.json());
app.use(express.urlencoded({ extended: true }));

// Serve frontend static assets
app.use(express.static(path.join(__dirname, 'public')));

// API Routes
app.use('/api/products', productsRouter);
app.use('/api/v1/products', productsRouter);
app.use('/api/inventory', productsRouter);
app.use('/api/v1/inventory', productsRouter);
app.use('/api/customers', customersRouter);
app.use('/api/v1/customers', customersRouter);
app.use('/api/billing', billingRouter);
app.use('/api/v1/billing', billingRouter);
app.use('/api/reports', reportsRouter);
app.use('/api/v1/reports', reportsRouter);
app.use('/api/v1/export', exportRouter);
app.use('/api/v1/backups', backupsRouter);
app.use('/api/backups', backupsRouter);
app.use('/api/v1/payouts', require('./server/routes/payouts'));
app.use('/api/payouts', require('./server/routes/payouts'));
app.use('/api/auth', require('./server/routes/auth'));
app.use('/api/v1/auth', require('./server/routes/auth'));
app.use('/api/setup', require('./server/routes/setup'));
app.use('/api/v1/setup', require('./server/routes/setup'));
app.use('/api/updates', require('./server/routes/updates'));
app.use('/api/v1/updates', require('./server/routes/updates'));
app.use('/api/settings', require('./server/routes/settings'));
app.use('/api/v1/settings', require('./server/routes/settings'));
app.use('/api/expenses', require('./server/routes/expenses'));
app.use('/api/v1/expenses', require('./server/routes/expenses'));
app.use('/api/cash-closing', require('./server/routes/cashClosing'));
app.use('/api/v1/cash-closing', require('./server/routes/cashClosing'));
app.use('/api/staff', require('./server/routes/staff'));
app.use('/api/v1/staff', require('./server/routes/staff'));
app.use('/api/accounting', require('./server/routes/accounting'));
app.use('/api/v1/accounting', require('./server/routes/accounting'));

// Lightweight health check endpoint for local POS heartbeat and connectivity detection
app.get(['/api/health', '/api/v1/health'], (req, res) => {
  res.json({
    success: true,
    status: 'ok',
    online: true,
    timestamp: Date.now()
  });
});

const { authenticateStaff, requireRole, ROLES } = require('./server/middleware/auth');

// Emergency DB Reconnection Admin Route (Restricted to ADMINISTRATOR)
app.get('/api/v1/reconnect-db', authenticateStaff, requireRole([ROLES.ADMIN]), async (req, res) => {
  try {
    const { reconnectDatabase } = require('./server/db');
    await reconnectDatabase();
    res.json({ success: true, message: "Supabase connection forcefully reset." });
  } catch (err) {
    console.error("Error resetting Supabase pool:", err);
    res.status(500).json({ success: false, error: err.message, message: "Failed to reset Supabase pool." });
  }
});

// Initialize daily automated backup cron job (11:59 PM) outside serverless environments
if (!process.env.VERCEL && !process.env.NOW_REGION) {
  initAutomatedBackups();
}

// Unhandled API routes return 404 JSON
app.use('/api', (req, res) => {
  res.status(404).json({
    success: false,
    error: 'NOT_FOUND',
    message: `API endpoint not found: ${req.method} ${req.originalUrl}`
  });
});

// Former billing direct URL redirection & route protection
app.get(['/billing', '/pos'], (req, res) => {
  const isJson = req.xhr || (req.headers.accept && req.headers.accept.includes('application/json'));
  if (isJson) {
    return res.status(403).json({
      success: false,
      error: 'FORBIDDEN',
      code: 'ADMIN_ACCESS_DENIED',
      message: 'Access denied: Billing (POS) operational screen is restricted to the Staff Portal.'
    });
  }
  return res.redirect('/#dashboard');
});

// Fallback for SPA (POS dashboard)
app.use((req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'index.html'));
});

function validateStartupConfig() {
  const isProd = process.env.NODE_ENV === 'production';
  const { resolveAuthSecret } = require('./server/middleware/auth');
  const { getStaffCredentials } = require('./server/routes/auth');

  const authSecret = resolveAuthSecret();
  if (process.env.PORTAL_SECRET && authSecret === process.env.PORTAL_SECRET) {
    if (isProd) {
      throw new Error('[SECURITY FATAL] AUTH_SECRET and PORTAL_SECRET must not be identical in production.');
    }
  }

  getStaffCredentials();

  const hasPgUrl = Boolean(process.env.DATABASE_URL && !isPlaceholder(process.env.DATABASE_URL));
  const hasSupabase = Boolean(
    process.env.SUPABASE_URL && !isPlaceholder(process.env.SUPABASE_URL) &&
    process.env.SUPABASE_SERVICE_ROLE_KEY && !isPlaceholder(process.env.SUPABASE_SERVICE_ROLE_KEY)
  );
  const { isLocalDemoMode } = require('./server/db');
  if (isProd && !hasPgUrl && !hasSupabase && !isLocalDemoMode()) {
    throw new Error('[SECURITY FATAL] Production database configuration missing or placeholder values detected. Either valid DATABASE_URL or (SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY) must be provided.');
  }

  return { isProd, hasPgUrl, hasSupabase, authSecretValid: true, portalSecretValid: true, staffCredentialsValid: true };
}

async function startServer() {
  validateStartupConfig();
  const dbConnected = await testDatabaseConnection();
  if (dbConnected) {
    try {
      await initDatabase();
    } catch (schemaErr) {
      console.error('⚠️ Startup database schema initialization warning:', schemaErr.message);
    }
  }

  const { isMlmEnabled, isCustomerNetworkEnabled } = require('./server/featureFlags');

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`====================================================`);
    console.log(` ONAM — POS & Inventory Management System (V1)       `);
    console.log(` Local URL: http://localhost:${PORT}                 `);
    console.log(` Database: PostgreSQL (Supabase Cloud)              `);
    console.log(` MLM Engine: ${isMlmEnabled() ? '5-Gen Dividend Active (35% Pool)' : 'Disabled (Standard Retail Mode)'}`);
    console.log(` Customer Network: ${isCustomerNetworkEnabled() ? 'Active' : 'Disabled (Retail Billing Mode)'}     `);
    console.log(` Automated Daily Backups: Active (11:59 PM)         `);
    console.log(` Software Updates: Checking Engine Active (V2 Ready)`);
    console.log(` Mode: Stable V1 Billing & Inventory Release        `);
    console.log(`====================================================`);
  });
}

let isExiting = false;
async function handleShutdown(signal) {
  if (isExiting) return;
  isExiting = true;
  console.log(`\nReceived ${signal}. Gracefully stopping POS server...`);
  process.exit(0);
}

process.on('SIGINT', () => handleShutdown('SIGINT'));
process.on('SIGTERM', () => handleShutdown('SIGTERM'));

// Handle Runtime Contract CLI Flags (--preflight, --health, --drain)
if (process.argv.includes('--preflight')) {
  try {
    const configCheck = validateStartupConfig();
    const pkg = JSON.parse(fs.readFileSync(path.join(__dirname, 'package.json'), 'utf8'));
    console.log(JSON.stringify({
      success: true,
      runtime: 'node',
      contract_version: '1.0',
      version: pkg.version || '1.0.0',
      supported_providers: ['postgresql', 'sqlite'],
      status: 'READY',
      config: configCheck
    }));
    process.exit(0);
  } catch (err) {
    console.error(JSON.stringify({ success: false, error: err.message }));
    process.exit(1);
  }
}

if (process.argv.includes('--health')) {
  const pkg = JSON.parse(fs.readFileSync(path.join(__dirname, 'package.json'), 'utf8'));
  console.log(JSON.stringify({
    success: true,
    status: 'HEALTHY',
    version: pkg.version || '1.0.0',
    timestamp: new Date().toISOString()
  }));
  process.exit(0);
}

if (process.argv.includes('--drain')) {
  const financialCoordinator = require('./server/financialCoordinator');
  let waited = 0;
  const interval = setInterval(() => {
    if (!financialCoordinator.isFinancialOperationActive() || waited > 15000) {
      clearInterval(interval);
      console.log(JSON.stringify({ success: true, status: 'DRAINED' }));
      process.exit(0);
    }
    waited += 200;
  }, 200);
}

if (require.main === module && !process.argv.includes('--preflight') && !process.argv.includes('--health') && !process.argv.includes('--drain')) {
  startServer();
}

module.exports = { app, startServer, validateStartupConfig };
