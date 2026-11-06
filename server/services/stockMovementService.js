/**
 * Stock Movement & Inventory Audit Service
 *
 * Records and tracks stock additions, purchases, adjustments, and sales.
 * Preserves audit trail: product ID, product name, quantity added, supplier info,
 * purchase price, timestamp, previous stock, new stock, and user who performed the operation.
 */

const fs = require('fs');
const path = require('path');
const { getDataDir } = require('../dataPath');

function getStoragePath() {
  return path.join(getDataDir(), 'stock_movements_store.json');
}

function readLocalStore() {
  const filePath = getStoragePath();
  if (fs.existsSync(filePath)) {
    try {
      const data = JSON.parse(fs.readFileSync(filePath, 'utf8'));
      if (data && Array.isArray(data.movements)) {
        return data;
      }
    } catch (err) {
      console.warn('[StockMovementService] Warning reading stock_movements_store.json:', err.message);
    }
  }

  const defaultStore = { nextId: 1, movements: [] };
  try {
    const dir = path.dirname(filePath);
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(filePath, JSON.stringify(defaultStore, null, 2), 'utf8');
  } catch (_) {}
  return defaultStore;
}

function writeLocalStore(store) {
  const filePath = getStoragePath();
  const dir = path.dirname(filePath);
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
  const tmp = `${filePath}.tmp.${Date.now()}`;
  fs.writeFileSync(tmp, JSON.stringify(store, null, 2), 'utf8');
  fs.renameSync(tmp, filePath);
}

/**
 * Records a stock movement event.
 */
async function recordMovement({
  productId,
  productName,
  movementType = 'ADDITION',
  quantityChanged,
  previousStock,
  newStock,
  purchasePrice = 0,
  supplierName = '',
  notes = '',
  user
}) {
  const store = readLocalStore();
  const entry = {
    id: store.nextId++,
    product_id: Number(productId),
    product_name: String(productName || 'Product'),
    movement_type: String(movementType).toUpperCase(),
    quantity_changed: Number(quantityChanged),
    quantity: Number(quantityChanged),
    previous_stock: Number(previousStock),
    new_stock: Number(newStock),
    purchase_price: Number(purchasePrice || 0),
    supplier_name: supplierName ? String(supplierName).trim() : null,
    notes: notes ? String(notes).trim() : null,
    created_by: user?.userId || user?.id || 1,
    created_by_name: user?.name || user?.username || 'Staff',
    created_at: new Date().toISOString()
  };

  store.movements.unshift(entry);
  writeLocalStore(store);
  return entry;
}

/**
 * Lists stock movement history.
 */
async function listMovements(filters = {}) {
  const store = readLocalStore();
  let list = [...store.movements];

  if (filters.productId) {
    list = list.filter(m => m.product_id === Number(filters.productId));
  }
  if (filters.movementType) {
    list = list.filter(m => m.movement_type === filters.movementType.toUpperCase());
  }
  if (filters.createdBy) {
    list = list.filter(m => Number(m.created_by) === Number(filters.createdBy));
  }
  if (filters.limit) {
    list = list.slice(0, Number(filters.limit));
  }

  return list;
}

module.exports = {
  recordMovement,
  listMovements,
  getMovements: (productId) => listMovements({ productId }),
  readLocalStore
};
