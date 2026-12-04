/**
 * Root Express Entrypoint for Vercel Zero-Config Express Preset
 * Exports a standard Express application instance while preserving server.js exports.
 */
const path = require('path');
const fs = require('fs');
const express = require('express');
const { app: coreApp } = require('./server');
const { testDatabaseConnection, initDatabase } = require('./server/db');

// Hint bundler to retain config template when packaged
const ROOT_CONFIG_TEMPLATE = path.join(__dirname, 'config.json');

const app = express();
let dbInitPromise = null;

async function ensureDatabaseReady() {
  if (!dbInitPromise) {
    dbInitPromise = (async () => {
      try {
        if (fs.existsSync(ROOT_CONFIG_TEMPLATE)) {
          require('./server/dataPath').getConfigPath();
        }
        const connected = await testDatabaseConnection();
        if (connected) {
          await initDatabase();
        }
      } catch (err) {
        console.warn('[Vercel Express] Database initialization warning:', err.message);
      }
    })();
  }
  return dbInitPromise;
}

app.use(async (req, res, next) => {
  await ensureDatabaseReady();
  next();
});

app.use(coreApp);

module.exports = app;
