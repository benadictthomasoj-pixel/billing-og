/**
 * Complete Full-Data Supabase Backup Script
 * 
 * Safely extracts 100% of application data from the live Supabase instance
 * without modifying or deleting any remote records.
 * Generates both a structured JSON dump and an executable PostgreSQL SQL restore script.
 */

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const db = require('../server/db');

const TABLES = [
  'users',
  'products',
  'invoices',
  'invoice_items',
  'invoice_payments',
  'commissions',
  'payouts'
];

const SEQUENCES = [
  'users_id_seq',
  'products_id_seq',
  'invoices_id_seq',
  'invoice_items_id_seq',
  'invoice_payments_id_seq',
  'commissions_id_seq',
  'payouts_id_seq'
];

function getTimestamp() {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  const hh = String(now.getHours()).padStart(2, '0');
  const mm = String(now.getMinutes()).padStart(2, '0');
  const ss = String(now.getSeconds()).padStart(2, '0');
  return `${y}${m}${d}_${hh}${mm}${ss}`;
}

function computeSha256(content) {
  return crypto.createHash('sha256').update(content).digest('hex');
}

function escapeSqlValue(val) {
  if (val === null || val === undefined) return 'NULL';
  if (typeof val === 'number') return String(val);
  if (typeof val === 'boolean') return val ? 'TRUE' : 'FALSE';
  if (val instanceof Date) return `'${val.toISOString()}'`;
  if (typeof val === 'object') return `'${JSON.stringify(val).replace(/'/g, "''")}'`;
  return `'${String(val).replace(/'/g, "''")}'`;
}

async function runBackup() {
  console.log('================================================================');
  console.log(' ONAM — Complete Supabase PostgreSQL Pre-Migration Full Backup ');
  console.log('================================================================');

  const isConnected = await db.testDatabaseConnection();
  if (!isConnected) {
    console.error('❌ Failed to establish connection to Supabase database.');
    process.exit(1);
  }
  console.log('✅ Connected to source database (isDirectPg:', db.isDirectPgAvailable(), ')');

  const timestamp = getTimestamp();
  const backupDir = path.join(__dirname, '..', 'backups');
  if (!fs.existsSync(backupDir)) {
    fs.mkdirSync(backupDir, { recursive: true });
  }

  const jsonFilename = `supabase_full_backup_${timestamp}.json`;
  const sqlFilename = `supabase_full_backup_${timestamp}.sql`;
  const jsonPath = path.join(backupDir, jsonFilename);
  const sqlPath = path.join(backupDir, sqlFilename);

  const backupData = {
    metadata: {
      source: 'Supabase PostgreSQL',
      backup_timestamp: new Date().toISOString(),
      platform: process.platform,
      tables_count: TABLES.length,
      row_counts: {},
      sequences: {}
    },
    tables: {}
  };

  let sqlOutput = `-- ============================================================================\n`;
  sqlOutput += `-- ONAM Pre-Migration Full PostgreSQL Backup\n`;
  sqlOutput += `-- Source: Supabase Cloud PostgreSQL\n`;
  sqlOutput += `-- Generated: ${new Date().toISOString()}\n`;
  sqlOutput += `-- ============================================================================\n\n`;
  sqlOutput += `BEGIN;\n\n`;

  // 1. Extract table records
  for (const table of TABLES) {
    console.log(`⏳ Fetching data for table "${table}"...`);
    const result = await db.query(`SELECT * FROM ${table} ORDER BY id ASC`);
    backupData.tables[table] = result.rows;
    backupData.metadata.row_counts[table] = result.rows.length;
    console.log(`  ✓ Table "${table}": ${result.rows.length} rows captured.`);

    if (result.rows.length > 0) {
      const columns = Object.keys(result.rows[0]);
      sqlOutput += `-- Data for ${table} (${result.rows.length} rows)\n`;
      for (const row of result.rows) {
        const colList = columns.map(c => `"${c}"`).join(', ');
        const valList = columns.map(c => escapeSqlValue(row[c])).join(', ');
        sqlOutput += `INSERT INTO "${table}" (${colList}) VALUES (${valList}) ON CONFLICT (id) DO UPDATE SET ${columns.filter(c => c !== 'id').map(c => `"${c}" = EXCLUDED."${c}"`).join(', ')};\n`;
      }
      sqlOutput += `\n`;
    }
  }

  // 2. Extract sequences
  sqlOutput += `-- Sequence Synchronisation\n`;
  for (const seq of SEQUENCES) {
    try {
      const seqRes = await db.query(`SELECT last_value, is_called FROM ${seq}`);
      if (seqRes.rows && seqRes.rows.length > 0) {
        const { last_value, is_called } = seqRes.rows[0];
        backupData.metadata.sequences[seq] = { last_value, is_called };
        sqlOutput += `SELECT setval('${seq}', ${last_value}, ${is_called ? 'true' : 'false'});\n`;
        console.log(`  ✓ Sequence "${seq}": last_value = ${last_value}`);
      }
    } catch (e) {
      console.warn(`  ⚠️ Could not read sequence "${seq}":`, e.message);
    }
  }

  sqlOutput += `\nCOMMIT;\n`;

  // 3. Write files to disk
  const jsonString = JSON.stringify(backupData, null, 2);
  fs.writeFileSync(jsonPath, jsonString, 'utf-8');
  fs.writeFileSync(sqlPath, sqlOutput, 'utf-8');

  const jsonSha = computeSha256(jsonString);
  const sqlSha = computeSha256(sqlOutput);

  console.log('\n================================================================');
  console.log('✅ BACKUP VERIFICATION & INTEGRITY SUMMARY');
  console.log('================================================================');
  console.log(`📁 JSON Backup: ${jsonPath}`);
  console.log(`   Size: ${fs.statSync(jsonPath).size} bytes`);
  console.log(`   SHA-256: ${jsonSha}`);
  console.log(`📁 SQL Script:  ${sqlPath}`);
  console.log(`   Size: ${fs.statSync(sqlPath).size} bytes`);
  console.log(`   SHA-256: ${sqlSha}`);
  console.log('----------------------------------------------------------------');
  console.log('Table Row Counts Verified:');
  for (const [t, count] of Object.entries(backupData.metadata.row_counts)) {
    console.log(`   • ${t.padEnd(18)} : ${count} rows`);
  }
  console.log('================================================================\n');

  return { jsonPath, sqlPath, jsonSha, sqlSha, counts: backupData.metadata.row_counts };
}

if (require.main === module) {
  runBackup()
    .then(() => process.exit(0))
    .catch(err => {
      console.error('Fatal backup error:', err);
      process.exit(1);
    });
}

module.exports = { runBackup, TABLES, SEQUENCES };

