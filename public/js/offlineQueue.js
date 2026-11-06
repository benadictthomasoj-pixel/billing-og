/**
 * Local Data Queue (IndexedDB) for Offline POS Transactions & Customer Registrations
 * Database: RetailPOS_OfflineDB (v2)
 * Stores: 
 *   - pending_bills (keyPath: local_id, autoIncrement: true)
 *   - pending_customers (keyPath: local_id, autoIncrement: true)
 */

const OfflineQueue = {
  dbName: 'RetailPOS_OfflineDB',
  dbVersion: 2,
  db: null,

  async init() {
    if (this.db) return this.db;

    return new Promise((resolve, reject) => {
      if (!window.indexedDB) {
        console.warn('IndexedDB not supported in this browser. Falling back to in-memory/localStorage.');
        resolve(null);
        return;
      }

      const request = indexedDB.open(this.dbName, this.dbVersion);

      request.onupgradeneeded = (event) => {
        const db = event.target.result;
        // 1. Pending bills store
        if (!db.objectStoreNames.contains('pending_bills')) {
          const billStore = db.createObjectStore('pending_bills', {
            keyPath: 'local_id',
            autoIncrement: true
          });
          billStore.createIndex('created_at', 'created_at', { unique: false });
          billStore.createIndex('client_txn_id', 'client_txn_id', { unique: true });
        }
        // 2. Pending customers store
        if (!db.objectStoreNames.contains('pending_customers')) {
          const custStore = db.createObjectStore('pending_customers', {
            keyPath: 'local_id',
            autoIncrement: true
          });
          custStore.createIndex('created_at', 'created_at', { unique: false });
          custStore.createIndex('mobile', 'mobile', { unique: false });
          custStore.createIndex('client_temp_id', 'client_temp_id', { unique: true });
        }
      };

      request.onsuccess = (event) => {
        this.db = event.target.result;
        resolve(this.db);
      };

      request.onerror = (event) => {
        console.error('IndexedDB Error:', event.target.error);
        reject(event.target.error);
      };
    });
  },

  // =========================================================================
  // OFFLINE CUSTOMER QUEUE MANAGEMENT
  // =========================================================================

  async savePendingCustomer({ name, mobile, sponsor_mobile }) {
    await this.init();

    const tempId = `temp_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`;
    const offlineCustomer = {
      id: tempId,
      name: name.trim(),
      mobile: mobile.trim(),
      sponsor_mobile: sponsor_mobile ? sponsor_mobile.trim() : null,
      wallet_balance: 0,
      pending_balance: 0,
      is_offline: true,
      created_at: new Date().toISOString()
    };

    const record = {
      client_temp_id: tempId,
      mobile: offlineCustomer.mobile,
      payload: {
        name: offlineCustomer.name,
        mobile: offlineCustomer.mobile,
        sponsor_mobile: offlineCustomer.sponsor_mobile
      },
      offline_customer: offlineCustomer,
      created_at: offlineCustomer.created_at,
      status: 'PENDING',
      attempts: 0
    };

    if (this.db) {
      return new Promise((resolve, reject) => {
        const tx = this.db.transaction('pending_customers', 'readwrite');
        const store = tx.objectStore('pending_customers');
        const req = store.add(record);

        req.onsuccess = (e) => {
          record.local_id = e.target.result;
          offlineCustomer.local_id = e.target.result;
          resolve(offlineCustomer);
        };

        req.onerror = (e) => reject(e.target.error);
      });
    } else {
      // Fallback to localStorage
      const queue = JSON.parse(localStorage.getItem('pos_pending_customers') || '[]');
      record.local_id = Date.now();
      offlineCustomer.local_id = record.local_id;
      queue.push(record);
      localStorage.setItem('pos_pending_customers', JSON.stringify(queue));
      return offlineCustomer;
    }
  },

  async getPendingCustomers() {
    await this.init();
    if (this.db) {
      return new Promise((resolve, reject) => {
        const tx = this.db.transaction('pending_customers', 'readonly');
        const store = tx.objectStore('pending_customers');
        const req = store.getAll();

        req.onsuccess = () => resolve(req.result || []);
        req.onerror = (e) => reject(e.target.error);
      });
    } else {
      return JSON.parse(localStorage.getItem('pos_pending_customers') || '[]');
    }
  },

  async removePendingCustomer(local_id) {
    await this.init();
    if (this.db) {
      return new Promise((resolve, reject) => {
        const tx = this.db.transaction('pending_customers', 'readwrite');
        const store = tx.objectStore('pending_customers');
        const req = store.delete(local_id);

        req.onsuccess = () => resolve(true);
        req.onerror = (e) => reject(e.target.error);
      });
    } else {
      let queue = JSON.parse(localStorage.getItem('pos_pending_customers') || '[]');
      queue = queue.filter(item => item.local_id !== local_id);
      localStorage.setItem('pos_pending_customers', JSON.stringify(queue));
      return true;
    }
  },

  // =========================================================================
  // OFFLINE BILL QUEUE MANAGEMENT
  // =========================================================================

  async savePendingBill(payload, customer, cartItems) {
    await this.init();

    const clientTxnId = `TXN-${Date.now()}-${Math.random().toString(36).substring(2, 7).toUpperCase()}`;
    const offlineInvoiceNo = `OFF-${Date.now().toString().slice(-6)}`;

    // Build synthetic offline invoice representation for instant receipt printing
    let subtotal = 0;
    let gst_total = 0;
    let gross_profit = 0;

    const preparedItems = cartItems.map(item => {
      const itemSubtotal = item.product.selling_price * item.quantity;
      const itemGst = Math.round((itemSubtotal * item.product.gst_rate) / 100);
      const itemTotal = itemSubtotal + itemGst;
      const profit = (item.product.selling_price - item.product.purchase_price) * item.quantity;

      subtotal += itemSubtotal;
      gst_total += itemGst;
      gross_profit += profit;

      return {
        product_id: item.product.id,
        product_name: item.product.name,
        sku: item.product.sku,
        hsn_code: item.product.hsn_code || 'N/A',
        quantity: item.quantity,
        purchase_price: item.product.purchase_price,
        selling_price: item.product.selling_price,
        gst_rate: item.product.gst_rate,
        item_subtotal: itemSubtotal,
        item_gst: itemGst,
        item_total: itemTotal
      };
    });

    const discountPaise = Math.max(0, Math.round(Number(payload.discount_amount || 0) * 100));
    const grossAfterDiscount = Math.max(0, subtotal + gst_total - discountPaise);

    let walletDeducted = 0;
    if (payload.redeem_wallet && customer && customer.wallet_balance > 0) {
      walletDeducted = Math.min(customer.wallet_balance, grossAfterDiscount);
    }

    const finalTotal = Math.max(0, grossAfterDiscount - walletDeducted);
    const amountPaidPaise = payload.amount_paid !== undefined
      ? Math.round(Number(payload.amount_paid) * 100)
      : finalTotal;
    const balanceDuePaise = Math.max(0, finalTotal - amountPaidPaise);
    const paymentStatus = balanceDuePaise === 0 ? 'PAID' : (amountPaidPaise <= 0 ? 'UNPAID' : 'PARTIAL');

    const netProfit = Math.max(0, gross_profit - discountPaise);
    const dividendPool = Math.floor(netProfit * 0.35);

    const offlineInvoice = {
      id: `local_${Date.now()}`,
      invoiceId: `local_${Date.now()}`,
      invoice_no: offlineInvoiceNo,
      client_txn_id: clientTxnId,
      is_offline: true,
      created_at: new Date().toISOString(),
      customer: customer ? {
        id: customer.id,
        name: customer.name,
        mobile: customer.mobile,
        wallet_balance: Math.max(0, (customer.wallet_balance || 0) - walletDeducted),
        pending_balance: (customer.pending_balance || 0) + balanceDuePaise
      } : null,
      subtotal,
      gst_total,
      discount_amount: discountPaise,
      final_total: finalTotal,
      wallet_deducted: walletDeducted,
      gross_profit,
      net_profit: netProfit,
      dividend_pool: dividendPool,
      payment_status: paymentStatus,
      amount_paid: amountPaidPaise,
      balance_due: balanceDuePaise,
      items: preparedItems,
      distributions: []
    };

    const record = {
      client_txn_id: clientTxnId,
      payload: {
        ...payload,
        client_txn_id: clientTxnId,
        offline_created_at: offlineInvoice.created_at,
        customer_mobile: customer ? customer.mobile : null
      },
      offline_invoice: offlineInvoice,
      created_at: offlineInvoice.created_at,
      status: 'PENDING',
      attempts: 0
    };

    if (this.db) {
      return new Promise((resolve, reject) => {
        const tx = this.db.transaction('pending_bills', 'readwrite');
        const store = tx.objectStore('pending_bills');
        const req = store.add(record);

        req.onsuccess = (e) => {
          record.local_id = e.target.result;
          offlineInvoice.local_id = e.target.result;
          resolve(offlineInvoice);
        };

        req.onerror = (e) => reject(e.target.error);
      });
    } else {
      // Fallback to localStorage
      const queue = JSON.parse(localStorage.getItem('pos_pending_bills') || '[]');
      record.local_id = Date.now();
      offlineInvoice.local_id = record.local_id;
      queue.push(record);
      localStorage.setItem('pos_pending_bills', JSON.stringify(queue));
      return offlineInvoice;
    }
  },

  async getPendingBills() {
    await this.init();
    if (this.db) {
      return new Promise((resolve, reject) => {
        const tx = this.db.transaction('pending_bills', 'readonly');
        const store = tx.objectStore('pending_bills');
        const req = store.getAll();

        req.onsuccess = () => resolve(req.result || []);
        req.onerror = (e) => reject(e.target.error);
      });
    } else {
      return JSON.parse(localStorage.getItem('pos_pending_bills') || '[]');
    }
  },

  async updatePendingBillsCustomerId(tempId, realId) {
    await this.init();
    if (this.db) {
      return new Promise((resolve, reject) => {
        const tx = this.db.transaction('pending_bills', 'readwrite');
        const store = tx.objectStore('pending_bills');
        const req = store.openCursor();

        req.onsuccess = (e) => {
          const cursor = e.target.result;
          if (cursor) {
            const bill = cursor.value;
            let updated = false;
            if (bill.payload && (bill.payload.user_id === tempId || String(bill.payload.user_id) === String(tempId))) {
              bill.payload.user_id = realId;
              updated = true;
            }
            if (bill.offline_invoice && bill.offline_invoice.customer && (bill.offline_invoice.customer.id === tempId || String(bill.offline_invoice.customer.id) === String(tempId))) {
              bill.offline_invoice.customer.id = realId;
              updated = true;
            }
            if (updated) {
              cursor.update(bill);
            }
            cursor.continue();
          } else {
            resolve(true);
          }
        };

        req.onerror = (e) => reject(e.target.error);
      });
    } else {
      let queue = JSON.parse(localStorage.getItem('pos_pending_bills') || '[]');
      queue = queue.map(bill => {
        if (bill.payload && (bill.payload.user_id === tempId || String(bill.payload.user_id) === String(tempId))) {
          bill.payload.user_id = realId;
        }
        if (bill.offline_invoice && bill.offline_invoice.customer && (bill.offline_invoice.customer.id === tempId || String(bill.offline_invoice.customer.id) === String(tempId))) {
          bill.offline_invoice.customer.id = realId;
        }
        return bill;
      });
      localStorage.setItem('pos_pending_bills', JSON.stringify(queue));
      return true;
    }
  },

  async getPendingCount() {
    const [bills, customers] = await Promise.all([
      this.getPendingBills(),
      this.getPendingCustomers()
    ]);
    return (bills ? bills.length : 0) + (customers ? customers.length : 0);
  },

  async removeBill(local_id) {
    await this.init();
    if (this.db) {
      return new Promise((resolve, reject) => {
        const tx = this.db.transaction('pending_bills', 'readwrite');
        const store = tx.objectStore('pending_bills');
        const req = store.delete(local_id);

        req.onsuccess = () => resolve(true);
        req.onerror = (e) => reject(e.target.error);
      });
    } else {
      let queue = JSON.parse(localStorage.getItem('pos_pending_bills') || '[]');
      queue = queue.filter(item => item.local_id !== local_id);
      localStorage.setItem('pos_pending_bills', JSON.stringify(queue));
      return true;
    }
  }
};

window.OfflineQueue = OfflineQueue;
