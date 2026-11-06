const fs = require('fs');
const path = require('path');
const ExcelJS = require('exceljs');
const cron = require('node-cron');
const db = require('./db');
const { getSupabaseClient } = require('./supabaseAdapter');
const { getBackupDir } = require('./dataPath');

const BACKUP_DIR = getBackupDir();

// Ensure backups directory exists
if (!fs.existsSync(BACKUP_DIR)) {
  fs.mkdirSync(BACKUP_DIR, { recursive: true });
}

// Convert integer paise to decimal rupees number
function paiseToRupeeNum(paise) {
  return Number(((paise || 0) / 100).toFixed(2));
}

// Format timestamp: YYYYMMDD_HHmmss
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

/**
 * Generates full JSON dump of all database tables for cloud backups / migrations.
 * @returns {Promise<{ filename: string, filepath: string, sizeBytes: number, counts: object }>}
 */
async function generateJsonDump() {
  const timestamp = getTimestamp();
  const filename = `database_dump_${timestamp}.json`;
  const filepath = path.join(BACKUP_DIR, filename);

  const users = (await db.query('SELECT * FROM users ORDER BY id ASC')).rows;
  const products = (await db.query('SELECT * FROM products ORDER BY id ASC')).rows;
  const invoices = (await db.query('SELECT * FROM invoices ORDER BY id ASC')).rows;
  const invoice_items = (await db.query('SELECT * FROM invoice_items ORDER BY id ASC')).rows;
  const commissions = (await db.query('SELECT * FROM commissions ORDER BY id ASC')).rows;

  const dumpPayload = {
    metadata: {
      app_name: 'Retail POS & 5-Gen MLM Engine',
      database_type: 'PostgreSQL',
      export_timestamp: new Date().toISOString(),
      currency_storage_unit: 'paise_integer',
      total_tables: 5,
      record_counts: {
        users: users.length,
        products: products.length,
        invoices: invoices.length,
        invoice_items: invoice_items.length,
        commissions: commissions.length
      }
    },
    tables: {
      users,
      products,
      invoices,
      invoice_items,
      commissions
    }
  };

  fs.writeFileSync(filepath, JSON.stringify(dumpPayload, null, 2), 'utf-8');
  const stats = fs.statSync(filepath);

  return {
    filename,
    filepath,
    sizeBytes: stats.size,
    counts: dumpPayload.metadata.record_counts
  };
}

/**
 * Generates professional multi-sheet Excel accounting workbook with converted decimal currency (Rupees).
 * @returns {Promise<{ filename: string, filepath: string, sizeBytes: number }>}
 */
async function generateExcelReport() {
  const timestamp = getTimestamp();
  const filename = `accounting_report_${timestamp}.xlsx`;
  const filepath = path.join(BACKUP_DIR, filename);

  const workbook = new ExcelJS.Workbook();
  workbook.creator = 'Retail POS System';
  workbook.lastModifiedBy = 'Auto Backup Engine';
  workbook.created = new Date();
  workbook.modified = new Date();

  // Style definitions
  const headerFill = {
    type: 'pattern',
    pattern: 'solid',
    fgColor: { argb: 'FF1E3A8A' } // Deep Blue
  };
  const headerFont = {
    name: 'Arial',
    size: 11,
    bold: true,
    color: { argb: 'FFFFFFFF' }
  };
  const currencyFormat = '₹#,##0.00';

  // -------------------------------------------------------------
  // Sheet 1: Sales Invoices
  // -------------------------------------------------------------
  const invoiceSheet = workbook.addWorksheet('Sales Invoices', {
    views: [{ showGridLines: true }]
  });

  invoiceSheet.columns = [
    { header: 'Invoice #', key: 'invoice_no', width: 22 },
    { header: 'Date & Time', key: 'created_at', width: 22 },
    { header: 'Customer Name', key: 'customer_name', width: 24 },
    { header: 'Mobile Number', key: 'customer_mobile', width: 16 },
    { header: 'Subtotal (₹)', key: 'subtotal', width: 16, style: { numFmt: currencyFormat } },
    { header: 'GST Total (₹)', key: 'gst_total', width: 16, style: { numFmt: currencyFormat } },
    { header: 'Wallet Redeemed (₹)', key: 'wallet_deducted', width: 20, style: { numFmt: currencyFormat } },
    { header: 'Final Paid Total (₹)', key: 'final_total', width: 20, style: { numFmt: currencyFormat } },
    { header: 'Net Profit (₹)', key: 'net_profit', width: 16, style: { numFmt: currencyFormat } },
    { header: '35% Dividend Pool (₹)', key: 'dividend_pool', width: 22, style: { numFmt: currencyFormat } }
  ];

  const invRes = await db.query(`
    SELECT 
      i.*,
      u.name AS customer_name,
      u.mobile AS customer_mobile
    FROM invoices i
    JOIN users u ON i.user_id = u.id
    ORDER BY i.id DESC
  `);
  const invoices = invRes.rows;

  invoices.forEach(inv => {
    invoiceSheet.addRow({
      invoice_no: inv.invoice_no,
      created_at: inv.created_at,
      customer_name: inv.customer_name,
      customer_mobile: inv.customer_mobile,
      subtotal: paiseToRupeeNum(inv.subtotal),
      gst_total: paiseToRupeeNum(inv.gst_total),
      wallet_deducted: paiseToRupeeNum(inv.wallet_deducted),
      final_total: paiseToRupeeNum(inv.final_total),
      net_profit: paiseToRupeeNum(inv.net_profit),
      dividend_pool: paiseToRupeeNum(inv.dividend_pool)
    });
  });

  // -------------------------------------------------------------
  // Sheet 2: Inventory Stock
  // -------------------------------------------------------------
  const inventorySheet = workbook.addWorksheet('Inventory Stock', {
    views: [{ showGridLines: true }]
  });

  inventorySheet.columns = [
    { header: 'ID', key: 'id', width: 8 },
    { header: 'Product Name', key: 'name', width: 32 },
    { header: 'Barcode / SKU', key: 'sku', width: 20 },
    { header: 'Stock Qty', key: 'stock', width: 14 },
    { header: 'Purchase Cost (₹)', key: 'purchase_price', width: 18, style: { numFmt: currencyFormat } },
    { header: 'MRP (₹)', key: 'mrp', width: 16, style: { numFmt: currencyFormat } },
    { header: 'Selling Price (₹)', key: 'selling_price', width: 18, style: { numFmt: currencyFormat } },
    { header: 'GST Rate (%)', key: 'gst_rate', width: 14 },
    { header: 'Unit Margin (₹)', key: 'unit_margin', width: 16, style: { numFmt: currencyFormat } }
  ];

  const prodRes = await db.query('SELECT * FROM products ORDER BY name ASC');
  const products = prodRes.rows;

  products.forEach(p => {
    const margin = p.selling_price - p.purchase_price;
    inventorySheet.addRow({
      id: p.id,
      name: p.name,
      sku: p.sku,
      stock: p.stock,
      purchase_price: paiseToRupeeNum(p.purchase_price),
      mrp: paiseToRupeeNum(p.mrp),
      selling_price: paiseToRupeeNum(p.selling_price),
      gst_rate: `${p.gst_rate}%`,
      unit_margin: paiseToRupeeNum(margin)
    });
  });

  // -------------------------------------------------------------
  // Sheet 3: Commission Payouts
  // -------------------------------------------------------------
  const commissionSheet = workbook.addWorksheet('Commission Payouts', {
    views: [{ showGridLines: true }]
  });

  commissionSheet.columns = [
    { header: 'ID', key: 'id', width: 8 },
    { header: 'Invoice #', key: 'invoice_no', width: 22 },
    { header: 'Beneficiary Name', key: 'beneficiary_name', width: 26 },
    { header: 'Beneficiary Mobile', key: 'beneficiary_mobile', width: 18 },
    { header: 'Tier / Level', key: 'tier_label', width: 24 },
    { header: 'Pool Share (%)', key: 'percentage', width: 15 },
    { header: 'Amount Credited (₹)', key: 'amount', width: 20, style: { numFmt: currencyFormat } },
    { header: 'Source Customer', key: 'customer_name', width: 24 },
    { header: 'Source Mobile', key: 'customer_mobile', width: 16 },
    { header: 'Timestamp', key: 'created_at', width: 22 }
  ];

  const commRes = await db.query(`
    SELECT 
      c.*,
      i.invoice_no,
      u.name AS beneficiary_name,
      u.mobile AS beneficiary_mobile,
      cu.name AS customer_name,
      cu.mobile AS customer_mobile
    FROM commissions c
    JOIN invoices i ON c.invoice_id = i.id
    JOIN users u ON c.user_id = u.id
    JOIN users cu ON i.user_id = cu.id
    ORDER BY c.id DESC
  `);
  const commissions = commRes.rows;

  commissions.forEach(c => {
    const tier = c.generation_level === 0 ? 'Customer Cashback (30%)' : `Gen ${c.generation_level} Upline (${c.percentage}%)`;
    commissionSheet.addRow({
      id: c.id,
      invoice_no: c.invoice_no,
      beneficiary_name: c.beneficiary_name,
      beneficiary_mobile: c.beneficiary_mobile,
      tier_label: tier,
      percentage: `${c.percentage}%`,
      amount: paiseToRupeeNum(c.amount),
      customer_name: c.customer_name,
      customer_mobile: c.customer_mobile,
      created_at: c.created_at
    });
  });

  // -------------------------------------------------------------
  // Sheet 4: Customer Directory
  // -------------------------------------------------------------
  const customerSheet = workbook.addWorksheet('Customer Directory', {
    views: [{ showGridLines: true }]
  });

  customerSheet.columns = [
    { header: 'ID', key: 'id', width: 8 },
    { header: 'Customer Name', key: 'name', width: 26 },
    { header: 'Mobile Number', key: 'mobile', width: 18 },
    { header: 'Sponsor Name', key: 'sponsor_name', width: 24 },
    { header: 'Sponsor Mobile', key: 'sponsor_mobile', width: 18 },
    { header: 'Current Wallet Balance (₹)', key: 'wallet_balance', width: 24, style: { numFmt: currencyFormat } },
    { header: 'Registration Date', key: 'created_at', width: 22 }
  ];

  const custRes = await db.query(`
    SELECT 
      u.*,
      s.name AS sponsor_name,
      s.mobile AS sponsor_mobile
    FROM users u
    LEFT JOIN users s ON u.sponsor_id = s.id
    ORDER BY u.id ASC
  `);
  const customers = custRes.rows;

  customers.forEach(cust => {
    customerSheet.addRow({
      id: cust.id,
      name: cust.name,
      mobile: cust.mobile,
      sponsor_name: cust.sponsor_name || 'Root / None',
      sponsor_mobile: cust.sponsor_mobile || '-',
      wallet_balance: paiseToRupeeNum(cust.wallet_balance),
      created_at: cust.created_at
    });
  });

  // Apply styled headers across all sheets
  [invoiceSheet, inventorySheet, commissionSheet, customerSheet].forEach(sheet => {
    sheet.getRow(1).eachCell(cell => {
      cell.fill = headerFill;
      cell.font = headerFont;
      cell.alignment = { vertical: 'middle', horizontal: 'center' };
    });
    sheet.getRow(1).height = 26;
  });

  await workbook.xlsx.writeFile(filepath);
  const stats = fs.statSync(filepath);

  return {
    filename,
    filepath,
    sizeBytes: stats.size
  };
}

/**
 * List all existing backup files in /backups
 */
function listBackups() {
  if (!fs.existsSync(BACKUP_DIR)) return [];

  const files = fs.readdirSync(BACKUP_DIR);
  const backups = [];

  for (const f of files) {
    if (f.startsWith('.')) continue;
    const fullPath = path.join(BACKUP_DIR, f);
    const stat = fs.statSync(fullPath);
    const ext = path.extname(f).toLowerCase();

    backups.push({
      filename: f,
      type: ext === '.xlsx' ? 'excel' : (ext === '.json' ? 'json' : 'other'),
      size_bytes: stat.size,
      size_formatted: `${(stat.size / 1024).toFixed(1)} KB`,
      created_at: stat.mtime.toISOString(),
      download_url: `/api/v1/export/download/${encodeURIComponent(f)}`
    });
  }

  // Sort newest first
  return backups.sort((a, b) => new Date(b.created_at) - new Date(a.created_at));
}

/**
 * Initialize automated daily backup at 23:59 (11:59 PM)
 */
function initAutomatedBackups() {
  // Cron expression: minute 59, hour 23 (11:59 PM daily)
  cron.schedule('59 23 * * *', async () => {
    console.log('[Auto-Backup] Executing scheduled daily database backup at 11:59 PM...');
    try {
      const jsonRes = await generateJsonDump();
      const excelRes = await generateExcelReport();
      console.log(`[Auto-Backup] Success: Created ${jsonRes.filename} and ${excelRes.filename}`);
    } catch (err) {
      console.error('[Auto-Backup] Error during automated backup:', err.message);
    }
  });

  console.log('✓ Automated Daily Backup Worker Scheduled for 11:59 PM daily.');
}

module.exports = {
  BACKUP_DIR,
  generateJsonDump,
  generateExcelReport,
  listBackups,
  initAutomatedBackups
};

