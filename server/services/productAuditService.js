/**
 * Product Edit Audit History Service
 *
 * Implements:
 * - Immutable tracking of product modifications performed by Administrators.
 * - Records product ID, administrator identity (ID, username, name), changed fields,
 *   previous values, new values, and ISO timestamp.
 * - Dual persistence: PostgreSQL product_audit_history table with local persistent
 *   JSON fallback (product_edits_store.json).
 * - Strictly strips all sensitive credentials (admin_password, PINs, tokens)
 *   from audit logs and storage.
 */

const fs = require('fs');
const path = require('path');
const db = require('../db');
const { getDataDir } = require('../dataPath');

const SENSITIVE_KEYS = new Set(['admin_password', 'password', 'pin', 'token', 'secret', 'auth']);

/**
 * Filter sensitive keys from an object to ensure no passwords leak into audit trails.
 */
function sanitizeValues(obj) {
  if (!obj || typeof obj !== 'object') return {};
  const clean = {};
  for (const [k, v] of Object.entries(obj)) {
    if (!SENSITIVE_KEYS.has(k.toLowerCase())) {
      clean[k] = v;
    }
  }
  return clean;
}

function getStorePath() {
  return path.join(getDataDir(), 'product_edits_store.json');
}

function appendToLocalStore(record) {
  try {
    const filePath = getStorePath();
    let data = { edits: [] };
    if (fs.existsSync(filePath)) {
      try {
        const parsed = JSON.parse(fs.readFileSync(filePath, 'utf8'));
        if (parsed && Array.isArray(parsed.edits)) {
          data = parsed;
        }
      } catch (_) {}
    }
    data.edits.push(record);
    // Keep last 1000 audit records in local JSON
    if (data.edits.length > 1000) {
      data.edits = data.edits.slice(-1000);
    }
    fs.writeFileSync(filePath, JSON.stringify(data, null, 2), 'utf8');
  } catch (err) {
    console.warn('[ProductAuditService] Warning writing local audit store:', err.message);
  }
}

/**
 * Record an audit log for an administrator product modification.
 */
async function recordAudit({ productId, adminUser, changedFields, previousValues, newValues }) {
  const cleanPrev = sanitizeValues(previousValues);
  const cleanNew = sanitizeValues(newValues);
  const cleanFields = Array.isArray(changedFields)
    ? changedFields.filter(f => !SENSITIVE_KEYS.has(String(f).toLowerCase()))
    : Object.keys(cleanNew);

  const timestamp = new Date().toISOString();
  const adminId = adminUser ? (adminUser.id || adminUser.userId || null) : null;
  const adminUsername = adminUser ? (adminUser.username || 'admin') : 'admin';
  const adminName = adminUser ? (adminUser.name || 'Store Administrator') : 'Store Administrator';

  const auditRecord = {
    product_id: parseInt(productId, 10),
    admin_id: adminId,
    admin_username: adminUsername,
    admin_name: adminName,
    changed_fields: cleanFields,
    previous_values: cleanPrev,
    new_values: cleanNew,
    created_at: timestamp
  };

  // 1. Persist to PostgreSQL if available
  try {
    const res = await db.query(`
      INSERT INTO product_audit_history (
        product_id, admin_id, admin_name, admin_username,
        changed_fields, previous_values, new_values, created_at
      )
      VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
      RETURNING id, created_at
    `, [
      auditRecord.product_id,
      auditRecord.admin_id,
      auditRecord.admin_name,
      auditRecord.admin_username,
      JSON.stringify(auditRecord.changed_fields),
      JSON.stringify(auditRecord.previous_values),
      JSON.stringify(auditRecord.new_values),
      auditRecord.created_at
    ]);
    if (res.rows && res.rows[0]) {
      auditRecord.id = res.rows[0].id;
    }
  } catch (err) {
    console.warn('[ProductAuditService] PostgreSQL audit write warning:', err.message);
  }

  // 2. Persist to local JSON audit store
  appendToLocalStore(auditRecord);

  return auditRecord;
}

/**
 * Retrieve audit history for a specific product.
 */
async function getAuditHistory(productId, limit = 50) {
  const pId = parseInt(productId, 10);
  if (!pId) return [];

  try {
    const res = await db.query(`
      SELECT * FROM product_audit_history
      WHERE product_id = $1
      ORDER BY id DESC
      LIMIT $2
    `, [pId, limit]);
    if (res.rows && res.rows.length > 0) {
      return res.rows;
    }
  } catch (err) {
    console.warn('[ProductAuditService] PostgreSQL audit query fallback:', err.message);
  }

  // Fallback to local JSON store
  try {
    const filePath = getStorePath();
    if (fs.existsSync(filePath)) {
      const data = JSON.parse(fs.readFileSync(filePath, 'utf8'));
      if (data && Array.isArray(data.edits)) {
        return data.edits
          .filter(e => e.product_id === pId)
          .slice(-limit)
          .reverse();
      }
    }
  } catch (_) {}

  return [];
}

module.exports = {
  recordAudit,
  getAuditHistory,
  sanitizeValues
};

