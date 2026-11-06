const fs = require('fs');
const path = require('path');
const { getOfflineQueueDir } = require('../dataPath');

const QUEUE_FILE = path.join(getOfflineQueueDir(), 'offline_queue.json');
const REPLAYED_HISTORY_FILE = path.join(getOfflineQueueDir(), 'replayed_transactions.json');

/**
 * Reads persistent offline transactions from disk.
 */
function getOfflineQueue() {
  if (!fs.existsSync(QUEUE_FILE)) {
    return [];
  }
  try {
    const raw = fs.readFileSync(QUEUE_FILE, 'utf8');
    if (!raw || !raw.trim()) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch (err) {
    console.warn('[OfflineQueueManager] Notice reading offline queue:', err.message);
    return [];
  }
}

/**
 * Saves offline transactions queue atomically.
 */
function saveOfflineQueue(queue) {
  const tmp = `${QUEUE_FILE}.tmp.${process.pid}.${Date.now()}`;
  try {
    fs.writeFileSync(tmp, JSON.stringify(queue, null, 2), 'utf8');
    fs.renameSync(tmp, QUEUE_FILE);
    return true;
  } catch (e) {
    try { if (fs.existsSync(tmp)) fs.unlinkSync(tmp); } catch (_) {}
    return false;
  }
}

/**
 * Enqueues an offline transaction idempotently.
 */
function enqueueOfflineTransaction(transaction) {
  if (!transaction || !transaction.client_txn_id) {
    throw new Error('Transaction must have client_txn_id');
  }

  const queue = getOfflineQueue();
  const exists = queue.some(t => t.client_txn_id === transaction.client_txn_id);
  if (exists) {
    return { enqueued: false, duplicate: true, client_txn_id: transaction.client_txn_id };
  }

  const entry = {
    ...transaction,
    enqueued_at: new Date().toISOString(),
    status: 'QUEUED',
    retry_count: 0
  };

  queue.push(entry);
  saveOfflineQueue(queue);
  return { enqueued: true, duplicate: false, client_txn_id: transaction.client_txn_id };
}

/**
 * Records a transaction as replayed to prevent double replay.
 */
function recordReplayedTransaction(client_txn_id, invoiceId) {
  let history = [];
  if (fs.existsSync(REPLAYED_HISTORY_FILE)) {
    try {
      history = JSON.parse(fs.readFileSync(REPLAYED_HISTORY_FILE, 'utf8'));
    } catch (e) {
      history = [];
    }
  }

  history.push({
    client_txn_id,
    invoice_id: invoiceId,
    replayed_at: new Date().toISOString()
  });

  // Keep last 1000 replayed transactions
  const trimmed = history.slice(-1000);
  const tmp = `${REPLAYED_HISTORY_FILE}.tmp.${process.pid}.${Date.now()}`;
  try {
    fs.writeFileSync(tmp, JSON.stringify(trimmed, null, 2), 'utf8');
    fs.renameSync(tmp, REPLAYED_HISTORY_FILE);
  } catch (e) {}

  // Remove from active queue
  const queue = getOfflineQueue();
  const filtered = queue.filter(t => t.client_txn_id !== client_txn_id);
  saveOfflineQueue(filtered);
}

/**
 * Checks if a transaction has already been replayed.
 */
function isTransactionReplayed(client_txn_id) {
  if (!fs.existsSync(REPLAYED_HISTORY_FILE)) return false;
  try {
    const history = JSON.parse(fs.readFileSync(REPLAYED_HISTORY_FILE, 'utf8'));
    return history.some(h => h.client_txn_id === client_txn_id);
  } catch (e) {
    return false;
  }
}

module.exports = {
  getOfflineQueue,
  saveOfflineQueue,
  enqueueOfflineTransaction,
  recordReplayedTransaction,
  isTransactionReplayed
};

