/**
 * Vercel Serverless API Entrypoint
 * Wraps the Express application exported by server.js for Vercel deployment.
 */
const { app } = require('../server');
const { testDatabaseConnection, initDatabase } = require('../server/db');

let dbInitPromise = null;

async function ensureDatabaseReady() {
  if (!dbInitPromise) {
    dbInitPromise = (async () => {
      try {
        const connected = await testDatabaseConnection();
        if (connected) {
          await initDatabase();
        }
      } catch (err) {
        console.warn('[Vercel API] Database initialization warning:', err.message);
      }
    })();
  }
  return dbInitPromise;
}

module.exports = async (req, res) => {
  await ensureDatabaseReady();
  return app(req, res);
};
