/**
 * Building-Wide Network State Monitor & Automated Background Auto-Sync Engine
 * Monitors window online/offline events + periodic heartbeat
 * Iterates through pending_bills queue in FIFO order
 * Uploads data to Supabase and deletes local entry upon strict HTTP 201 response
 */

const OfflineSync = {
  isOnline: typeof navigator !== 'undefined' ? navigator.onLine : true,
  isSyncing: false,
  heartbeatInterval: null,

  async init() {
    // 1. Initialize local IndexedDB Queue
    if (window.OfflineQueue) {
      await OfflineQueue.init();
    }

    // 2. Attach Network Listeners
    window.addEventListener('online', () => {
      console.log('⚡ Network Online Event Detected');
      this.handleConnectionChange(true);
    });

    window.addEventListener('offline', () => {
      console.log('⚠️ Network Offline Event Detected');
      this.handleConnectionChange(false);
    });

    // 3. Periodic Heartbeat & Health Check (every 10s)
    this.startHeartbeat();

    // 4. Initial UI Update
    await this.updateUI();

    // 5. If online and pending bills exist, attempt sync
    if (this.isOnline) {
      setTimeout(() => this.syncPendingBills(), 1000);
    }
  },

  startHeartbeat() {
    if (this.heartbeatInterval) clearInterval(this.heartbeatInterval);

    this.heartbeatInterval = setInterval(async () => {
      try {
        const controller = new AbortController();
        const timeoutId = setTimeout(() => controller.abort(), 4000);
        let res;
        try {
          res = await fetch('/api/health', { signal: controller.signal });
        } catch (hErr) {
          // Fallback to products if /api/health isn't available
          const token = (window.API && API.getStaffToken) ? API.getStaffToken() : localStorage.getItem('staff_token');
          res = await fetch('/api/products?limit=1', {
            headers: token ? { 'Authorization': `Bearer ${token}` } : {},
            signal: controller.signal
          });
        }
        clearTimeout(timeoutId);

        if (res.ok) {
          if (!this.isOnline) {
            this.handleConnectionChange(true);
          }
        } else {
          if (this.isOnline) {
            this.handleConnectionChange(false);
          }
        }
      } catch (err) {
        if (this.isOnline) {
          this.handleConnectionChange(false);
        }
      }
    }, 10000);
  },

  async handleConnectionChange(onlineStatus) {
    const prevStatus = this.isOnline;
    this.isOnline = onlineStatus;
    await this.updateUI();

    if (onlineStatus && !prevStatus) {
      if (window.POS) {
        POS.showToast('📶 Internet Restored: Starting background auto-sync...', 'success');
      }
      this.syncPendingBills();
    } else if (!onlineStatus && prevStatus) {
      if (window.POS) {
        POS.showToast('⚠️ Internet Disconnected: Offline Mode Active. Bills will save locally.', 'warning');
      }
    }
  },

  async updateUI() {
    const pendingCount = window.OfflineQueue ? await OfflineQueue.getPendingCount() : 0;

    // Topbar elements
    const badge = document.getElementById('topbar-network-badge');
    const badgeText = document.getElementById('topbar-network-text');
    const syncBtn = document.getElementById('topbar-offline-sync-btn');
    const pendingSpan = document.getElementById('topbar-pending-count');

    // POS Banner elements
    const banner = document.getElementById('pos-offline-banner');
    const bannerCount = document.getElementById('pos-offline-pending-count');

    if (pendingSpan) pendingSpan.textContent = pendingCount;
    if (bannerCount) bannerCount.textContent = pendingCount;

    if (this.isOnline) {
      if (badge) {
        badge.className = 'badge-offline bg-emerald-50 dark:bg-emerald-950/40 text-emerald-600 dark:text-emerald-400 border-emerald-300 dark:border-emerald-800 text-xs py-1 px-2.5 flex items-center gap-2';
      }
      if (badgeText) {
        badgeText.textContent = pendingCount > 0 
          ? `Online • ${pendingCount} Syncing...` 
          : 'Online • Cloud Sync Active';
      }
      if (banner) {
        if (pendingCount > 0) {
          banner.classList.remove('hidden');
          banner.className = 'p-3 bg-blue-50 dark:bg-blue-950/60 border border-blue-300 dark:border-blue-700 text-blue-900 dark:text-blue-200 rounded-xl text-xs flex items-center justify-between shadow-sm';
          banner.querySelector('span').innerHTML = `<i class="fa-solid fa-cloud-arrow-up text-blue-500 mr-1.5"></i><strong>Online Auto-Syncing:</strong> Uploading <strong class="font-mono text-sm">${pendingCount}</strong> queued offline bill(s) to Cloud...`;
        } else {
          banner.classList.add('hidden');
        }
      }
      if (syncBtn) {
        if (pendingCount > 0) {
          syncBtn.classList.remove('hidden');
        } else {
          syncBtn.classList.add('hidden');
        }
      }
    } else {
      if (badge) {
        badge.className = 'badge-offline bg-amber-50 dark:bg-amber-950/60 text-amber-700 dark:text-amber-300 border-amber-300 dark:border-amber-700 text-xs py-1 px-2.5 flex items-center gap-2';
      }
      if (badgeText) {
        badgeText.textContent = `Offline • ${pendingCount} Saved Locally`;
      }
      if (banner) {
        banner.classList.remove('hidden');
        banner.className = 'p-3 bg-amber-50 dark:bg-amber-950/60 border border-amber-300 dark:border-amber-700 text-amber-900 dark:text-amber-200 rounded-xl text-xs flex items-center justify-between shadow-sm animate-pulse';
        banner.querySelector('span').innerHTML = `<i class="fa-solid fa-wifi-slash text-amber-600 dark:text-amber-400 mr-1.5 text-sm"></i><strong>Offline Mode:</strong> Bills are saving locally (<strong id="pos-offline-pending-count" class="font-mono text-sm">${pendingCount}</strong> pending).`;
      }
      if (syncBtn) {
        syncBtn.classList.remove('hidden');
      }
    }
  },

  async syncPendingBills() {
    if (this.isSyncing) return;
    if (!this.isOnline) {
      if (window.POS) POS.showToast('Cannot sync while offline. Waiting for network...', 'warning');
      return;
    }

    const [pendingCustomers, pendingBills] = await Promise.all([
      window.OfflineQueue ? OfflineQueue.getPendingCustomers() : [],
      window.OfflineQueue ? OfflineQueue.getPendingBills() : []
    ]);

    if ((!pendingCustomers || pendingCustomers.length === 0) && (!pendingBills || pendingBills.length === 0)) {
      await this.updateUI();
      return;
    }

    this.isSyncing = true;
    console.log(`🚀 Starting Auto-Sync of ${(pendingCustomers || []).length} offline customer(s) & ${(pendingBills || []).length} pending offline bill(s)...`);
    
    let customerSuccessCount = 0;
    let billSuccessCount = 0;
    let failedCount = 0;

    const syncBtn = document.getElementById('topbar-offline-sync-btn');
    if (syncBtn) {
      syncBtn.disabled = true;
      syncBtn.innerHTML = '<i class="fa-solid fa-spinner fa-spin text-xs"></i> <span>Syncing...</span>';
    }

    try {
      const token = (window.API && API.getStaffToken) ? API.getStaffToken() : localStorage.getItem('staff_token');
      const authHeaders = {
        'Content-Type': 'application/json',
        ...(token ? { 'Authorization': `Bearer ${token}` } : {})
      };

      // 1. STEP 1: Sync all offline-registered customers first to resolve real Cloud IDs
      if (pendingCustomers && pendingCustomers.length > 0) {
        for (const cust of pendingCustomers) {
          try {
            const res = await fetch('/api/customers', {
              method: 'POST',
              headers: authHeaders,
              body: JSON.stringify(cust.payload)
            });

            const data = await res.json();
            if ((res.status === 201 || res.status === 200) && (data.success || data.customer || data.id)) {
              const realCustomer = data.customer || data;
              const realId = realCustomer.id;

              // Link this real customer ID to any pending offline bills created during disconnected session
              await OfflineQueue.updatePendingBillsCustomerId(cust.offline_customer.id, realId);

              // If this customer is currently active in POS session, link real ID
              if (window.POS && window.POS.customer && (window.POS.customer.id === cust.offline_customer.id || window.POS.customer.mobile === cust.mobile)) {
                window.POS.customer.id = realId;
                window.POS.customer.is_offline = false;
              }

              // Remove from pending customers store
              await OfflineQueue.removePendingCustomer(cust.local_id);
              customerSuccessCount++;
              console.log(`✓ Synced offline customer "${cust.payload.name}" -> Cloud User #${realId}`);
            } else if (data.message && data.message.includes('already exists')) {
              // Customer already in cloud DB, fetch real record
              try {
                const getRes = await fetch(`/api/customers/mobile/${encodeURIComponent(cust.mobile)}`, {
                  headers: token ? { 'Authorization': `Bearer ${token}` } : {}
                });
                const existingData = await getRes.json();
                if (existingData && existingData.id) {
                  await OfflineQueue.updatePendingBillsCustomerId(cust.offline_customer.id, existingData.id);
                  if (window.POS && window.POS.customer && (window.POS.customer.id === cust.offline_customer.id || window.POS.customer.mobile === cust.mobile)) {
                    window.POS.customer.id = existingData.id;
                    window.POS.customer.is_offline = false;
                  }
                  await OfflineQueue.removePendingCustomer(cust.local_id);
                  customerSuccessCount++;
                }
              } catch (lookupErr) {
                console.warn('Customer already existed but lookup failed:', lookupErr);
              }
            } else {
              failedCount++;
              console.warn(`⚠️ Failed to sync customer [Local ID: ${cust.local_id}]:`, data.message);
            }
          } catch (custErr) {
            failedCount++;
            console.error(`Network error syncing customer [Local ID: ${cust.local_id}]:`, custErr);
            this.isOnline = false;
            break;
          }
        }
      }

      // 2. STEP 2: Fetch latest refreshed pending bills (with updated customer IDs) and sync
      if (this.isOnline) {
        const latestPendingBills = window.OfflineQueue ? await OfflineQueue.getPendingBills() : [];
        for (const bill of latestPendingBills) {
          try {
            // Attempt POST to Supabase cloud via billing checkout
            const res = await fetch('/api/billing/checkout', {
              method: 'POST',
              headers: authHeaders,
              body: JSON.stringify(bill.payload)
            });

            const data = await res.json();

            // STRICT CHECK: Require HTTP 201/200 and data.success === true before deleting local copy
            if ((res.status === 201 || res.status === 200) && data.success) {
              await OfflineQueue.removeBill(bill.local_id);
              billSuccessCount++;
              console.log(`✓ Synced offline bill [Local ID: ${bill.local_id}] -> Cloud Invoice #${data.invoice?.invoice_no}`);
            } else {
              failedCount++;
              console.warn(`⚠️ Failed to sync bill [Local ID: ${bill.local_id}]:`, data.message);
            }
          } catch (itemErr) {
            failedCount++;
            console.error(`Network error syncing bill [Local ID: ${bill.local_id}]:`, itemErr);
            // If network failed mid-sync, halt further iteration until online event re-fires
            this.isOnline = false;
            break;
          }
        }
      }

      const totalSynced = customerSuccessCount + billSuccessCount;
      if (totalSynced > 0) {
        let msg = `🎉 Auto-Sync Complete: `;
        const parts = [];
        if (customerSuccessCount > 0) parts.push(`${customerSuccessCount} customer(s)`);
        if (billSuccessCount > 0) parts.push(`${billSuccessCount} bill(s)`);
        msg += `${parts.join(' & ')} successfully uploaded to Cloud!`;

        if (window.POS) {
          POS.showToast(msg, 'success');
        }

        // Immediately refresh all dashboards, customer list, reports & portal data
        if (window.App && window.App.refreshAllData) {
          window.App.refreshAllData();
        } else if (window.Customers && window.Customers.loadCustomers) {
          window.Customers.loadCustomers();
        }
      }
    } finally {
      this.isSyncing = false;
      if (syncBtn) {
        syncBtn.disabled = false;
        syncBtn.innerHTML = '<i class="fa-solid fa-cloud-arrow-up text-xs"></i> <span>Sync (<strong id="topbar-pending-count">0</strong>)</span>';
      }
      await this.updateUI();
    }
  }
};

window.OfflineSync = OfflineSync;
