/**
 * POS Billing Screen Logic
 * Features: Predictive Customer Autocomplete Search, Extra Discount, Barcode Scanner, & MLM Dividends
 */

const POS = {
  customer: null,
  cart: [], // Array of { product, quantity }
  redeemWallet: false,
  extraDiscount: 0, // In Rupees
  customerSearchTimeout: null,
  customerActiveIndex: -1,
  productActiveIndex: -1,
  pendingCheckoutTxnId: null, // Stable transaction ID retained across retries for the same cart

  invalidatePendingCheckoutTxnId() {
    this.pendingCheckoutTxnId = null;
  },

  restoreCheckoutButtons() {
    const checkoutBtn = document.getElementById('pos-checkout-btn');
    const checkoutOnlyBtn = document.getElementById('pos-checkout-only-btn');

    if (checkoutBtn) {
      checkoutBtn.disabled = false;
      checkoutBtn.innerHTML = '<i class="fa-solid fa-receipt"></i> <span>Checkout & Print Bill</span> <span class="text-xs font-mono bg-black/20 px-2 py-0.5 rounded ml-auto">F9</span>';
    }
    if (checkoutOnlyBtn) {
      checkoutOnlyBtn.disabled = false;
      checkoutOnlyBtn.innerHTML = '<i class="fa-solid fa-floppy-disk"></i> <span>Checkout Only (Save Bill)</span> <span class="text-xs font-mono bg-blue-800 text-white px-2 py-0.5 rounded ml-auto">F10</span>';
    }
  },

  init() {
    this.bindEvents();
    this.renderCart();
  },

  highlightDropdownItem(items, activeIndex) {
    if (!items || items.length === 0) return;
    items.forEach((item, idx) => {
      if (idx === activeIndex) {
        item.classList.add('active', 'bg-gray-700');
        if (typeof item.scrollIntoView === 'function') {
          item.scrollIntoView({ block: 'nearest' });
        }
      } else {
        item.classList.remove('active', 'bg-gray-700');
      }
    });
  },

  focusProductSearch() {
    setTimeout(() => {
      const pi = document.getElementById('pos-product-search');
      if (pi) {
        pi.focus();
        pi.select();
      }
    }, 50);
  },

  focusCartQuantity(productId) {
    setTimeout(() => {
      const qtyInput = document.querySelector(`.pos-cart-qty-input[data-product-id="${productId}"]`);
      if (qtyInput) {
        qtyInput.focus();
        qtyInput.select();
      }
    }, 50);
  },

  bindEvents() {
    // 1. Predictive Customer Autocomplete Search
    const customerInput = document.getElementById('pos-customer-search');
    if (customerInput) {
      customerInput.addEventListener('input', (e) => {
        const val = e.target.value.trim();
        if (!val) {
          this.setCustomer(null);
          this.hideCustomerSuggestions();
          const clearBtn = document.getElementById('pos-customer-clear-btn');
          if (clearBtn) clearBtn.classList.add('hidden');
          return;
        }
        clearTimeout(this.customerSearchTimeout);
        this.customerSearchTimeout = setTimeout(() => {
          this.handleCustomerSearchInput(val);
        }, 300);
      });

      customerInput.addEventListener('keydown', (e) => {
        const dropdown = document.getElementById('pos-customer-suggestions');
        const isDropdownOpen = dropdown && !dropdown.classList.contains('hidden') && dropdown.style.display !== 'none';
        const items = dropdown ? Array.from(dropdown.querySelectorAll('.autocomplete-item')) : [];

        if (e.key === 'ArrowDown') {
          if (isDropdownOpen && items.length > 0) {
            e.preventDefault();
            this.customerActiveIndex = (this.customerActiveIndex + 1) % items.length;
            this.highlightDropdownItem(items, this.customerActiveIndex);
          }
        } else if (e.key === 'ArrowUp') {
          if (isDropdownOpen && items.length > 0) {
            e.preventDefault();
            this.customerActiveIndex = this.customerActiveIndex <= 0 ? items.length - 1 : this.customerActiveIndex - 1;
            this.highlightDropdownItem(items, this.customerActiveIndex);
          }
        } else if (e.key === 'Enter') {
          e.preventDefault();
          if (isDropdownOpen && items.length > 0 && this.customerActiveIndex >= 0 && this.customerActiveIndex < items.length) {
            items[this.customerActiveIndex].click();
          } else {
            this.handleCustomerSearchEnter(customerInput.value.trim());
          }
        } else if (e.key === 'Escape') {
          this.hideCustomerSuggestions();
        }
      });
    }

    // Amount Received (Khata Partial/Pending Payments)
    const receivedInput = document.getElementById('pos-amount-received');
    if (receivedInput) {
      receivedInput.addEventListener('input', () => {
        this.userCustomReceived = true;
        this.updateTotals();
      });
    }

    // 2. Extra Discount Field Input (Instant Reactive Updates)
    const discountInput = document.getElementById('pos-extra-discount');
    if (discountInput) {
      discountInput.addEventListener('input', (e) => {
        const val = parseFloat(e.target.value);
        this.extraDiscount = !isNaN(val) && val >= 0 ? val : 0;
        this.invalidatePendingCheckoutTxnId();
        this.updateTotals();
      });
    }

    // 3. Product Search Input (SKU / Name / Barcode)
    const productInput = document.getElementById('pos-product-search');
    if (productInput) {
      productInput.addEventListener('input', (e) => {
        this.handleProductSearchInput(e.target.value.trim());
      });

      productInput.addEventListener('keydown', (e) => {
        const dropdown = document.getElementById('pos-product-suggestions');
        const isDropdownOpen = dropdown && dropdown.style.display !== 'none' && !dropdown.classList.contains('hidden');
        const items = dropdown ? Array.from(dropdown.querySelectorAll('.suggestion-item')) : [];

        if (e.key === 'ArrowDown') {
          if (isDropdownOpen && items.length > 0) {
            e.preventDefault();
            this.productActiveIndex = (this.productActiveIndex + 1) % items.length;
            this.highlightDropdownItem(items, this.productActiveIndex);
          }
        } else if (e.key === 'ArrowUp') {
          if (isDropdownOpen && items.length > 0) {
            e.preventDefault();
            this.productActiveIndex = this.productActiveIndex <= 0 ? items.length - 1 : this.productActiveIndex - 1;
            this.highlightDropdownItem(items, this.productActiveIndex);
          }
        } else if (e.key === 'Enter') {
          e.preventDefault();
          if (isDropdownOpen && items.length > 0 && this.productActiveIndex >= 0 && this.productActiveIndex < items.length) {
            items[this.productActiveIndex].click();
          } else {
            this.handleProductSearchEnter(productInput.value.trim());
          }
        } else if (e.key === 'Escape') {
          this.hideProductSuggestions();
        }
      });
    }

    // 4. Redeem Wallet Checkbox
    const walletCheck = document.getElementById('pos-redeem-wallet');
    if (walletCheck) {
      walletCheck.addEventListener('change', (e) => {
        this.redeemWallet = e.target.checked;
        this.updateTotals();
      });
    }

    // 5. Checkout & Print Button (F9)
    const checkoutBtn = document.getElementById('pos-checkout-btn');
    if (checkoutBtn) {
      checkoutBtn.addEventListener('click', () => {
        this.processCheckout('print');
      });
    }

    // 5b. Checkout Only / Save Button (F10)
    const checkoutOnlyBtn = document.getElementById('pos-checkout-only-btn');
    if (checkoutOnlyBtn) {
      checkoutOnlyBtn.addEventListener('click', () => {
        this.processCheckout('save');
      });
    }

    // 6. Global shortcuts: F9 for checkout & print, F10 for checkout only, F2 for customer search
    window.addEventListener('keydown', (e) => {
      if (e.key === 'F9') {
        e.preventDefault();
        this.processCheckout('print');
      } else if (e.key === 'F10') {
        e.preventDefault();
        this.processCheckout('save');
      } else if (e.key === 'F2') {
        e.preventDefault();
        const ci = document.getElementById('pos-customer-search');
        if (ci) {
          ci.focus();
          ci.select();
        }
      }
    });

    // Close suggestions on outside click
    document.addEventListener('click', (e) => {
      if (!e.target.closest('#pos-customer-search') && !e.target.closest('#pos-customer-suggestions')) {
        this.hideCustomerSuggestions();
      }
      if (!e.target.closest('#pos-product-search') && !e.target.closest('#pos-product-suggestions')) {
        this.hideProductSuggestions();
      }
    });
  },

  // =========================================================================
  // PREDICTIVE CUSTOMER SEARCH & AUTOCOMPLETE
  // =========================================================================

  async handleCustomerSearchInput(val) {
    const suggestionsEl = document.getElementById('pos-customer-suggestions');
    if (!suggestionsEl) return;

    if (!val || val.length < 1) {
      this.hideCustomerSuggestions();
      return;
    }

    try {
      let list = [];
      try {
        if (typeof navigator !== 'undefined' && !navigator.onLine) {
          throw new Error('NETWORK_OFFLINE');
        }
        const res = await API.searchCustomers(val);
        list = Array.isArray(res) ? res : (res.customers || []);
      } catch (apiErr) {
        // Offline / network fallback: search in-memory customers list
        const q = String(val).toLowerCase();
        const qDigits = q.replace(/\D/g, '');
        const localList = (window.Customers && window.Customers.customers) ? window.Customers.customers : [];
        list = localList.filter(c => {
          if (!c) return false;
          const nameMatch = c.name && c.name.toLowerCase().includes(q);
          const mobMatch = c.mobile && String(c.mobile).includes(qDigits || q);
          return nameMatch || mobMatch;
        }).map(c => ({
          ...c,
          masked_mobile: c.mobile && c.mobile.length >= 4 ? `+91 ******${c.mobile.slice(-4)}` : (c.mobile || '')
        }));
      }

      this.customerActiveIndex = -1;

      if (list.length === 0) {
        suggestionsEl.innerHTML = `
          <div class="p-3 text-xs text-slate-600 dark:text-slate-400 text-center flex flex-col gap-2">
            <span>No customer found matching "<strong>${val}</strong>"</span>
            <button class="btn btn-secondary text-xs mx-auto" onclick="POS.promptCustomerRegistration('${val}')">
              <i class="fa-solid fa-user-plus mr-1"></i> Register "${val}"
            </button>
          </div>
        `;
        suggestionsEl.classList.remove('hidden');
        suggestionsEl.style.display = 'block';
        return;
      }

      this.customerSuggestionsList = list;

      suggestionsEl.innerHTML = list.map((c, idx) => `
        <div class="autocomplete-item hover:bg-slate-50 dark:hover:bg-slate-800/80 transition-colors cursor-pointer" data-index="${idx}" onclick="POS.selectCustomerByIndex(${idx})">
          <div class="flex items-center gap-3">
            <div class="w-8 h-8 rounded-lg bg-blue-50 dark:bg-slate-800 text-blue-600 dark:text-blue-400 border border-blue-200 dark:border-slate-700 flex items-center justify-center font-bold text-xs flex-shrink-0">
              <i class="fa-solid fa-user"></i>
            </div>
            <div>
              <div class="font-bold text-slate-800 dark:text-white text-xs flex items-center gap-1.5">
                <span>${c.name}</span>
                ${c.is_offline ? `<span class="badge-offline bg-amber-50 dark:bg-amber-950/60 text-amber-700 dark:text-amber-300 border-amber-300 dark:border-amber-700 text-[9px] font-bold">Offline</span>` : ''}
              </div>
              <div class="text-[11px] font-mono text-slate-500 dark:text-slate-400 mt-0.5">
                <i class="fa-solid fa-phone text-[10px] mr-1 text-slate-400"></i>${c.masked_mobile || c.mobile}
              </div>
            </div>
          </div>
          <div class="text-right flex-shrink-0">
            ${(window.FeatureFlags && FeatureFlags.isMlmEnabled()) ? `
              <span class="badge-offline bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300 border border-emerald-300 dark:border-emerald-800 font-mono text-[11px] font-bold">
                Wallet: ₹${((c.wallet_balance || 0) / 100).toFixed(2)}
              </span>
            ` : ''}
            ${(window.FeatureFlags && FeatureFlags.isCustomerNetworkEnabled()) ? `
              <div class="text-[10px] text-slate-500 dark:text-slate-400 mt-0.5">Sponsor: ${c.sponsor_name || 'None'}</div>
            ` : ''}
          </div>
        </div>
      `).join('');

      suggestionsEl.classList.remove('hidden');
      suggestionsEl.style.display = 'block';
    } catch (err) {
      console.error('Customer search failed or timed out:', err);
      this.hideCustomerSuggestions();
    }
  },

  hideCustomerSuggestions() {
    const el = document.getElementById('pos-customer-suggestions');
    if (el) {
      el.classList.add('hidden');
      el.style.display = 'none';
    }
    this.customerActiveIndex = -1;
  },

  selectCustomerByIndex(idx) {
    const c = this.customerSuggestionsList ? this.customerSuggestionsList[idx] : null;
    if (c) {
      this.selectCustomer(c);
    }
  },

  selectCustomer(customer) {
    if (!customer) return;
    if (customer.customer) customer = customer.customer;
    this.setCustomer(customer);
    const searchInput = document.getElementById('pos-customer-search');
    if (searchInput) {
      const masked = customer.mobile && customer.mobile.length >= 4 
        ? `+91 ******${customer.mobile.slice(-4)}` 
        : (customer.mobile || '');
      searchInput.value = `${customer.name} (${masked})`;
    }
    this.hideCustomerSuggestions();
    this.showToast('Customer Added & Locked to Bill', 'success');
    this.focusProductSearch();

    // Verify authoritative database balance asynchronously to prevent stale cached warning
    if (customer.id && typeof API !== 'undefined' && API.getCustomerById) {
      API.getCustomerById(customer.id).then(fresh => {
        if (fresh && this.customer && Number(this.customer.id) === Number(customer.id)) {
          const freshDue = Number(fresh.pending_balance || 0);
          if (Number(this.customer.pending_balance || 0) !== freshDue) {
            this.customer.pending_balance = freshDue;
            const dueAlert = document.getElementById('pos-customer-due-alert');
            const dueAmountEl = document.getElementById('pos-customer-due-amount');
            if (dueAlert && dueAmountEl) {
              if (freshDue > 0) {
                dueAlert.classList.remove('hidden');
                dueAmountEl.textContent = API.formatINR(freshDue);
              } else {
                dueAlert.classList.add('hidden');
              }
            }
          }
        }
      }).catch(() => {});
    }
  },

  async handleCustomerSearchEnter(val) {
    if (!val) return;
    try {
      let list = [];
      try {
        if (typeof navigator !== 'undefined' && !navigator.onLine) {
          throw new Error('NETWORK_OFFLINE');
        }
        const res = await API.searchCustomers(val);
        list = Array.isArray(res) ? res : (res.customers || []);
      } catch (e) {
        const q = String(val).toLowerCase();
        const qDigits = q.replace(/\D/g, '');
        const localList = (window.Customers && window.Customers.customers) ? window.Customers.customers : [];
        list = localList.filter(c => {
          if (!c) return false;
          const nameMatch = c.name && c.name.toLowerCase().includes(q);
          const mobMatch = c.mobile && String(c.mobile).includes(qDigits || q);
          return nameMatch || mobMatch;
        });
      }

      if (list.length > 0) {
        this.selectCustomer(list[0]);
      } else {
        this.promptCustomerRegistration(val);
      }
    } catch (err) {
      this.promptCustomerRegistration(val);
    }
  },

  async selectCustomerById(id) {
    try {
      const c = await API.getCustomerById(id);
      if (c && c.id) {
        this.selectCustomer(c);
      }
    } catch (e) {
      console.error(e);
    }
  },

  setCustomer(customer) {
    if (customer && customer.customer) {
      customer = customer.customer;
    }
    const prevId = this.customer ? this.customer.id : null;
    const newId = customer ? customer.id : null;
    if (prevId !== newId) {
      this.invalidatePendingCheckoutTxnId();
    }
    this.customer = customer;
    const nameEl = document.getElementById('pos-customer-name');
    const walletEl = document.getElementById('pos-customer-wallet');
    const badgeEl = document.getElementById('pos-customer-badge');

    if (nameEl) nameEl.textContent = customer ? customer.name : 'Walk-in / None';
    if (walletEl) walletEl.textContent = customer ? API.formatINR(customer.wallet_balance) : '₹0.00';
    if (badgeEl) {
      badgeEl.className = customer ? 'badge-offline text-emerald ml-1 py-0.5 px-2 text-xs' : 'badge-offline text-slate-600 dark:text-slate-400 ml-1 py-0.5 px-2 text-xs';
      const masked = customer && customer.mobile && customer.mobile.length >= 4 
        ? `+91 ******${customer.mobile.slice(-4)}` 
        : (customer ? customer.mobile : '');
      badgeEl.innerHTML = customer 
        ? `<i class="fa-solid fa-user-check"></i> ${masked}`
        : `<i class="fa-solid fa-user"></i> Unregistered`;
    }

    // Synchronize customer search input
    const searchInput = document.getElementById('pos-customer-search');
    if (searchInput) {
      if (customer) {
        const masked = customer.mobile && customer.mobile.length >= 4 
          ? `+91 ******${customer.mobile.slice(-4)}` 
          : (customer.mobile || '');
        searchInput.value = `${customer.name} (${masked})`;
      } else {
        searchInput.value = '';
      }
    }

    // Update wallet checkbox label & state
    const walletCheck = document.getElementById('pos-redeem-wallet');
    const walletLabel = document.getElementById('pos-wallet-label');
    const walletContainer = document.getElementById('pos-wallet-redeem-container');

    if (window.FeatureFlags && !FeatureFlags.isMlmEnabled()) {
      if (walletCheck) {
        walletCheck.disabled = true;
        walletCheck.checked = false;
      }
      this.redeemWallet = false;
      if (walletContainer) walletContainer.style.display = 'none';
    } else if (walletCheck && walletLabel) {
      if (customer && customer.wallet_balance > 0) {
        walletCheck.disabled = false;
        walletLabel.textContent = `Redeem Wallet Balance (${API.formatINR(customer.wallet_balance)})`;
        if (walletContainer) walletContainer.style.display = 'block';
      } else {
        walletCheck.disabled = true;
        walletCheck.checked = false;
        this.redeemWallet = false;
        walletLabel.textContent = `Redeem Wallet (₹0.00 Available)`;
      }
    }

    // Toggle clear button
    const clearBtn = document.getElementById('pos-customer-clear-btn');
    if (clearBtn) {
      if (customer) {
        clearBtn.classList.remove('hidden');
      } else {
        clearBtn.classList.add('hidden');
      }
    }

    // Customer Pending Dues Alert Banner & Toast
    const dueAlert = document.getElementById('pos-customer-due-alert');
    const dueAmountEl = document.getElementById('pos-customer-due-amount');
    const pendingPaise = customer ? (Number(customer.pending_balance) || 0) : 0;
    if (dueAlert && dueAmountEl) {
      if (pendingPaise > 0) {
        dueAlert.classList.remove('hidden');
        dueAmountEl.textContent = API.formatINR(pendingPaise);
        this.showToast(`⚠️ Warning: Customer has Pending Dues of ${API.formatINR(pendingPaise)}`, 'warning');
      } else {
        dueAlert.classList.add('hidden');
      }
    }

    this.updateTotals();
  },

  clearCustomer() {
    this.setCustomer(null);
    const searchInput = document.getElementById('pos-customer-search');
    if (searchInput) {
      searchInput.value = '';
      searchInput.focus();
    }
    this.hideCustomerSuggestions();
  },

  promptCustomerRegistration(prefill) {
    this.hideCustomerSuggestions();
    const regModal = document.getElementById('customer-modal');
    if (regModal) {
      const isNum = prefill && /^\d+$/.test(prefill);
      document.getElementById('cust-modal-mobile').value = isNum ? prefill.slice(0, 10) : '';
      document.getElementById('cust-modal-name').value = !isNum && prefill ? prefill : '';
      document.getElementById('cust-modal-sponsor').value = '';
      regModal.classList.add('show');
      setTimeout(() => {
        const target = isNum ? document.getElementById('cust-modal-name') : (prefill ? document.getElementById('cust-modal-mobile') : document.getElementById('cust-modal-name'));
        if (target) target.focus();
      }, 100);
    }
  },

  // =========================================================================
  // PRODUCT SEARCH & BARCODE SCANNING
  // =========================================================================

  async handleProductSearchEnter(val) {
    if (!val) return;
    try {
      const res = await API.getProductBySku(val);
      const product = Array.isArray(res) ? res[0] : (res.product || res);
      if (product) {
        this.addToCart(product, true);
        const pi = document.getElementById('pos-product-search');
        if (pi) pi.value = '';
        this.hideProductSuggestions();
        return;
      }
    } catch (e) {
      // Ignore, try name search
    }

    try {
      const res = await API.searchProducts(val);
      const list = Array.isArray(res) ? res : (res.products || []);
      if (list.length > 0) {
        this.addToCart(list[0], true);
        const pi = document.getElementById('pos-product-search');
        if (pi) pi.value = '';
        this.hideProductSuggestions();
      } else {
        this.showToast(`No product matching "${val}"`, 'error');
      }
    } catch (err) {
      this.showToast('Error searching product', 'error');
    }
  },

  async handleProductSearchInput(val) {
    const suggestionsEl = document.getElementById('pos-product-suggestions');
    if (!suggestionsEl) return;

    if (!val || val.length < 1) {
      this.hideProductSuggestions();
      return;
    }

    try {
      const res = await API.searchProducts(val);
      const list = Array.isArray(res) ? res : (res.products || []);
      this.lastProductSearchResults = list;

      if (list.length > 0) {
        this.productActiveIndex = -1;
        suggestionsEl.innerHTML = list.map((p, idx) => `
          <div class="suggestion-item cursor-pointer hover:bg-slate-50 dark:hover:bg-slate-800/80 transition-colors p-2.5 border-b border-slate-100 dark:border-slate-800" data-index="${idx}" onclick="POS.selectSuggestedProduct(${p.id})">
            <div>
              <div style="display: flex; align-items: center; gap: 8px; flex-wrap: wrap;">
                <strong class="text-slate-800 dark:text-slate-100" style="font-size: 13px;">${p.name}</strong>
                <span class="badge-offline" style="background: rgba(59, 130, 246, 0.15); color: #93c5fd; border: 1px solid rgba(59, 130, 246, 0.3); font-family: monospace; font-size: 10px; font-weight: 700; padding: 2px 6px; border-radius: 4px;">
                  HSN: ${p.hsn_code || 'N/A'}
                </span>
              </div>
              <div style="font-size: 11px; color: #94a3b8; margin-top: 3px;">
                <span style="font-family: monospace; color: #94a3b8;"><i class="fa-solid fa-barcode mr-1"></i>${p.sku}</span>
                <span style="margin: 0 6px; color: #475569;">•</span>
                <span>GST: ${p.gst_rate}%</span>
                ${p.company_name ? `<span style="margin: 0 6px; color: #475569;">•</span><span>${p.company_name}</span>` : ''}
              </div>
            </div>
            <div style="text-align: right;">
              <span style="color: #34d399; font-weight: 700; font-family: monospace; font-size: 14px;">${API.formatINR(p.selling_price)}</span>
              <div style="font-size: 11px; color: ${p.stock > 0 ? '#60a5fa' : '#f87171'}; font-weight: 600;">Stock: ${p.stock}</div>
            </div>
          </div>
        `).join('');
        suggestionsEl.classList.remove('hidden');
        suggestionsEl.style.display = 'block';
      } else {
        this.hideProductSuggestions();
      }
    } catch (e) {
      this.hideProductSuggestions();
    }
  },

  hideProductSuggestions() {
    const suggestionsEl = document.getElementById('pos-product-suggestions');
    if (suggestionsEl) {
      suggestionsEl.style.display = 'none';
      suggestionsEl.classList.add('hidden');
    }
    this.productActiveIndex = -1;
  },

  async selectSuggestedProduct(id) {
    const targetId = Number(id);
    let p = (this.lastProductSearchResults || []).find(item => Number(item.id) === targetId);
    if (!p) {
      try {
        const res = await API.getProducts();
        const list = Array.isArray(res) ? res : (res.products || []);
        p = list.find(item => Number(item.id) === targetId);
      } catch (e) {
        console.error(e);
      }
    }

    if (p) {
      this.addToCart(p, true);
      const pi = document.getElementById('pos-product-search');
      if (pi) pi.value = '';
      this.hideProductSuggestions();
    } else {
      this.showToast('Product not found', 'error');
    }
  },

  async scanBarcode(code) {
    try {
      const res = await API.getProductBySku(code);
      if (res.product) {
        this.addToCart(res.product, true);
        this.showToast(`Scanned: ${res.product.name}`, 'success');
      }
    } catch (err) {
      this.showToast(`Barcode ${code} not found in database!`, 'error');
    }
  },

  // =========================================================================
  // CART OPERATIONS
  // =========================================================================

  addToCart(product, shouldFocus = true) {
    if (!product) return;

    const pStock = Number(product.stock || 0);
    if (pStock <= 0) {
      this.showToast(`"${product.name}" is OUT OF STOCK!`, 'error');
      return;
    }

    const pId = Number(product.id);
    const existingIndex = this.cart.findIndex(i => Number(i.product.id) === pId);
    if (existingIndex > -1) {
      if (this.cart[existingIndex].quantity + 1 > pStock) {
        this.showToast(`Insufficient Stock! Cannot add more. Only ${pStock} in stock.`, 'warning');
        return;
      }
      this.cart[existingIndex].quantity += 1;
    } else {
      this.cart.push({
        product,
        quantity: 1
      });
    }

    this.invalidatePendingCheckoutTxnId();
    this.renderCart();
    if (shouldFocus) {
      this.focusCartQuantity(product.id);
    }
  },

  updateQuantity(productId, delta) {
    const pId = Number(productId);
    const item = this.cart.find(i => Number(i.product.id) === pId);
    if (!item) return;

    const newQty = item.quantity + delta;
    if (newQty <= 0) {
      this.removeFromCart(productId);
      return;
    }

    const pStock = Number(item.product.stock || 0);
    if (newQty > pStock) {
      this.showToast(`Insufficient Stock! Only ${pStock} available.`, 'warning');
      item.quantity = pStock;
    } else {
      item.quantity = newQty;
    }

    this.invalidatePendingCheckoutTxnId();
    this.renderCart();
  },

  setQuantity(productId, qty) {
    const pId = Number(productId);
    const item = this.cart.find(i => Number(i.product.id) === pId);
    if (!item) return;

    const parsed = parseInt(qty, 10);
    const pStock = Number(item.product.stock || 0);

    if (isNaN(parsed) || parsed <= 0) {
      this.removeFromCart(productId);
      return;
    }

    if (parsed > pStock) {
      this.showToast(`Insufficient Stock! Only ${pStock} available.`, 'warning');
      item.quantity = pStock;
    } else {
      item.quantity = parsed;
    }

    this.invalidatePendingCheckoutTxnId();
    this.renderCart();
  },

  removeFromCart(productId) {
    this.cart = this.cart.filter(i => i.product.id !== productId);
    this.invalidatePendingCheckoutTxnId();
    this.renderCart();
  },

  clearCart() {
    this.cart = [];
    this.extraDiscount = 0;
    this.userCustomReceived = false;
    this.invalidatePendingCheckoutTxnId();
    const discountInput = document.getElementById('pos-extra-discount');
    if (discountInput) discountInput.value = '0';
    const receivedInput = document.getElementById('pos-amount-received');
    if (receivedInput) receivedInput.value = '';
    this.renderCart();
  },

  renderCart() {
    const tbody = document.getElementById('pos-cart-tbody');
    const emptyState = document.getElementById('pos-cart-empty');
    if (!tbody) return;

    if (this.cart.length === 0) {
      tbody.innerHTML = '';
      if (emptyState) emptyState.style.display = 'flex';
      this.updateTotals();
      return;
    }

    if (emptyState) emptyState.style.display = 'none';

    tbody.innerHTML = this.cart.map((item, idx) => {
      const subtotal = item.product.selling_price * item.quantity;
      const gstAmount = Math.round((subtotal * item.product.gst_rate) / 100);
      const total = subtotal + gstAmount;

      return `
        <tr>
          <td style="color: #64748b; font-size: 11px;">${idx + 1}</td>
          <td>
            <div style="display: flex; align-items: center; gap: 8px; flex-wrap: wrap;">
              <div class="text-slate-800 dark:text-slate-100" style="font-weight: 700; font-size: 13px;">${item.product.name}</div>
              <span class="badge-offline" style="background: rgba(59, 130, 246, 0.15); color: #93c5fd; border: 1px solid rgba(59, 130, 246, 0.35); font-family: monospace; font-size: 10px; font-weight: 700; padding: 1px 6px; border-radius: 4px;">
                HSN: ${item.product.hsn_code || 'N/A'}
              </span>
            </div>
            ${item.product.company_name ? `<div style="font-size: 11px; color: #94a3b8; margin-top: 2px;">${item.product.company_name}</div>` : ''}
          </td>
          <td class="mono">${API.formatINR(item.product.selling_price)}</td>
          <td>
            <span class="badge-offline" style="background: rgba(59, 130, 246, 0.1); color: #60a5fa; border: 1px solid rgba(59, 130, 246, 0.2);">
              ${item.product.gst_rate}% (${API.formatINR(gstAmount)})
            </span>
          </td>
          <td>
            <div style="display: flex; align-items: center; gap: 6px;">
              <button class="btn btn-secondary" style="padding: 4px 8px; font-size: 11px;" onclick="POS.updateQuantity(${item.product.id}, -1)">
                <i class="fa-solid fa-minus"></i>
              </button>
              <input type="number" class="form-input mono pos-cart-qty-input text-slate-800 dark:text-slate-100" data-product-id="${item.product.id}" style="width: 55px; text-align: center; padding: 4px;" 
                value="${item.quantity}" min="1" max="${item.product.stock}" 
                onchange="POS.setQuantity(${item.product.id}, this.value)"
                onkeydown="if(event.key==='Enter'){ event.preventDefault(); POS.focusProductSearch(); }">
              <button class="btn btn-secondary" style="padding: 4px 8px; font-size: 11px;" onclick="POS.updateQuantity(${item.product.id}, 1)">
                <i class="fa-solid fa-plus"></i>
              </button>
            </div>
          </td>
          <td class="mono font-semibold" style="color: #34d399; font-weight: 700;">${API.formatINR(total)}</td>
          <td>
            <button class="btn btn-danger" style="padding: 4px 8px; font-size: 11px;" onclick="POS.removeFromCart(${item.product.id})" title="Remove">
              <i class="fa-solid fa-trash"></i>
            </button>
          </td>
        </tr>
      `;
    }).join('');

    this.updateTotals();
  },

  // =========================================================================
  // TOTALS & MLM DIVIDEND CALCULATION (WITH EXTRA DISCOUNT & PENDING DUES)
  // =========================================================================

  updateTotals() {
    let subtotal = 0;
    let gstTotal = 0;
    let totalGrossProfit = 0;

    for (const item of this.cart) {
      const itemSubtotal = item.product.selling_price * item.quantity;
      const itemGst = Math.round((itemSubtotal * item.product.gst_rate) / 100);
      const itemProfit = (item.product.selling_price - item.product.purchase_price) * item.quantity;

      subtotal += itemSubtotal;
      gstTotal += itemGst;
      totalGrossProfit += itemProfit;
    }

    const discountPaise = Math.max(0, Math.round(Number(this.extraDiscount || 0) * 100));
    const grossAfterDiscount = Math.max(0, subtotal + gstTotal - discountPaise);

    let walletDeducted = 0;
    const mlmEnabled = Boolean(window.FeatureFlags && FeatureFlags.isMlmEnabled());

    if (mlmEnabled && this.redeemWallet && this.customer && this.customer.wallet_balance > 0) {
      walletDeducted = Math.min(this.customer.wallet_balance, grossAfterDiscount);
    }

    const finalTotal = Math.max(0, grossAfterDiscount - walletDeducted);

    // Standard Retail vs 5-Gen MLM Net Profit & Dividend calculation
    const adjustedNetProfit = Math.max(0, totalGrossProfit - discountPaise);
    const dividendPool = (mlmEnabled && adjustedNetProfit > 0) ? Math.floor(adjustedNetProfit * 0.35) : 0;
    const customerCashback = mlmEnabled ? Math.floor(dividendPool * 0.30) : 0;

    // Update DOM Elements
    const subtotalEl = document.getElementById('pos-summary-subtotal');
    const gstEl = document.getElementById('pos-summary-gst');
    const walletDedRow = document.getElementById('pos-wallet-deducted-row');
    const walletDedEl = document.getElementById('pos-summary-wallet-deducted');
    const grandTotalEl = document.getElementById('pos-summary-grand-total');
    const poolEl = document.getElementById('pos-preview-pool');
    const cashbackEl = document.getElementById('pos-preview-cashback');
    const receivedInput = document.getElementById('pos-amount-received');
    const pendingAmountEl = document.getElementById('pos-pending-amount');
    const statusBadgeEl = document.getElementById('pos-payment-status-badge');

    if (subtotalEl) subtotalEl.textContent = API.formatINR(subtotal);
    if (gstEl) gstEl.textContent = API.formatINR(gstTotal);
    
    if (walletDedRow && walletDedEl) {
      if (walletDeducted > 0) {
        walletDedRow.style.display = 'flex';
        walletDedEl.textContent = `-${API.formatINR(walletDeducted)}`;
      } else {
        walletDedRow.style.display = 'none';
      }
    }

    if (grandTotalEl) grandTotalEl.textContent = API.formatINR(finalTotal);
    if (poolEl) poolEl.textContent = API.formatINR(dividendPool);
    if (cashbackEl) cashbackEl.textContent = API.formatINR(customerCashback);

    // Handle Amount Received & Pending Balance
    if (receivedInput) {
      if (!this.userCustomReceived || receivedInput.value === '') {
        receivedInput.value = (finalTotal / 100).toFixed(2);
      }

      const receivedRupees = parseFloat(receivedInput.value);
      const receivedPaise = !isNaN(receivedRupees) ? Math.round(receivedRupees * 100) : finalTotal;
      const pendingPaise = Math.max(0, finalTotal - receivedPaise);

      if (pendingAmountEl) {
        pendingAmountEl.textContent = API.formatINR(pendingPaise);
        pendingAmountEl.className = pendingPaise > 0 
          ? 'font-mono font-bold text-sm text-rose-400' 
          : 'font-mono font-bold text-sm text-slate-400';
      }

      if (statusBadgeEl) {
        if (pendingPaise === 0) {
          statusBadgeEl.textContent = 'PAID';
          statusBadgeEl.className = 'badge-offline text-[10px] py-0.5 px-2 bg-emerald-500/20 text-emerald-300 border-emerald-500/30 font-bold';
        } else if (receivedPaise <= 0) {
          statusBadgeEl.textContent = 'UNPAID';
          statusBadgeEl.className = 'badge-offline text-[10px] py-0.5 px-2 bg-rose-500/20 text-rose-300 border-rose-500/30 font-bold';
        } else {
          statusBadgeEl.textContent = 'PARTIALLY PAID';
          statusBadgeEl.className = 'badge-offline text-[10px] py-0.5 px-2 bg-amber-500/20 text-amber-300 border-amber-500/30 font-bold';
        }
      }
    }
  },

  async processCheckout(checkoutType = 'print') {
    // Backward compatibility for boolean shouldPrint flag
    if (checkoutType === true) checkoutType = 'print';
    if (checkoutType === false) checkoutType = 'save';

    if (!this.customer) {
      this.showToast('Please select or register a customer first!', 'warning');
      const ci = document.getElementById('pos-customer-search');
      if (ci) ci.focus();
      return;
    }

    if (this.cart.length === 0) {
      this.showToast('Your cart is empty! Add items to proceed.', 'warning');
      return;
    }

    const receivedInput = document.getElementById('pos-amount-received');
    const amountPaidRupees = receivedInput && receivedInput.value !== '' ? parseFloat(receivedInput.value) : undefined;

    if (!this.pendingCheckoutTxnId) {
      this.pendingCheckoutTxnId = `TXN-${this.customer.id}-${Date.now()}-${Math.random().toString(36).substring(2, 7).toUpperCase()}`;
    }
    const clientTxnId = this.pendingCheckoutTxnId;

    const payload = {
      client_txn_id: clientTxnId,
      user_id: this.customer.id,
      redeem_wallet: this.redeemWallet,
      discount_amount: this.extraDiscount,
      amount_paid: amountPaidRupees,
      items: this.cart.map(i => ({
        product_id: i.product.id,
        quantity: i.quantity
      }))
    };

    const checkoutBtn = document.getElementById('pos-checkout-btn');
    const checkoutOnlyBtn = document.getElementById('pos-checkout-only-btn');

    if (checkoutBtn) {
      checkoutBtn.disabled = true;
      if (checkoutType === 'print') checkoutBtn.innerHTML = '<i class="fa-solid fa-spinner fa-spin"></i> Processing...';
    }
    if (checkoutOnlyBtn) {
      checkoutOnlyBtn.disabled = true;
      if (checkoutType === 'save') checkoutOnlyBtn.innerHTML = '<i class="fa-solid fa-spinner fa-spin"></i> Saving...';
    }

    try {
      let isOfflineCheckout = false;
      let invoiceData = null;

      try {
        if (typeof navigator !== 'undefined' && !navigator.onLine) {
          throw new Error('NETWORK_OFFLINE');
        }

        const res = await API.checkout(payload);
        invoiceData = res.invoice;
      } catch (err) {
        if (err.status === 409 || err.message?.includes('currently being processed') || err.message?.includes('Duplicate checkout')) {
          this.showToast('This transaction is still processing. Please wait a moment before trying again.', 'warning');
          return;
        }

        const isNetworkIssue = err.message === 'NETWORK_OFFLINE' || 
          err.message === 'NETWORK_TIMEOUT' ||
          err.name === 'TypeError' || 
          err.name === 'AbortError' ||
          err.message?.includes('Failed to fetch') || 
          err.message?.includes('NetworkError') ||
          err.message?.includes('network') ||
          err.message?.includes('offline') ||
          err.message?.includes('ENOTFOUND') ||
          err.message?.includes('ETIMEDOUT') ||
          err.message?.includes('ECONNREFUSED');

        if (isNetworkIssue && window.OfflineQueue) {
          isOfflineCheckout = true;
          console.warn('⚡ Network failure during checkout. Routing to local IndexedDB pending queue...');
          
          // Save to offline queue
          invoiceData = await OfflineQueue.savePendingBill(payload, this.customer, this.cart);

          // Deduct in-memory stock so continuous ringing up does not block cashier
          this.cart.forEach(item => {
            if (item.product && item.product.stock !== undefined) {
              item.product.stock = Math.max(0, item.product.stock - item.quantity);
            }
          });

          // Update OfflineSync UI & Banner
          if (window.OfflineSync) {
            window.OfflineSync.updateUI();
          }
        } else {
          // Genuine business validation error (e.g., customer missing or server error)
          this.showToast(err.message || 'Checkout failed', 'error');
          return;
        }
      }

      if (invoiceData) {
        // Clear pending transaction ID once confirmed
        this.pendingCheckoutTxnId = null;

        // Deduct in-memory stock immediately for purchased products without full catalog reload
        this.cart.forEach(item => {
          if (window.Inventory && Array.isArray(window.Inventory.products)) {
            const p = window.Inventory.products.find(prod => prod.id === item.product.id);
            if (p && p.stock !== undefined) {
              p.stock = Math.max(0, p.stock - item.quantity);
            }
          }
          if (item.product && item.product.stock !== undefined) {
            item.product.stock = Math.max(0, item.product.stock - item.quantity);
          }
        });

        // Update customer pending dues and wallet
        if (invoiceData.customer) {
          if (invoiceData.balance_due > 0) {
            invoiceData.customer.pending_balance = (invoiceData.customer.pending_balance || 0) + invoiceData.balance_due;
          }
          this.setCustomer(invoiceData.customer);
        }

        if (checkoutType === 'print') {
          if (isOfflineCheckout) {
            this.showToast('⚡ Offline Mode: Bill saved locally! Will auto-sync when online.', 'warning');
          } else {
            this.showToast('Transaction Completed Successfully!', 'success');
          }

          // Clear cart and discount
          this.clearCart();

          // Show Receipt Print Modal with instant auto-print trigger
          ReceiptManager.showReceiptModal(invoiceData, null, true);
        } else {
          // Fast Checkout / Save Bill Only (No Print)
          const invNo = invoiceData?.invoice_no ? ` #${invoiceData.invoice_no}` : '';
          if (isOfflineCheckout) {
            this.showToast(`Offline Invoice${invNo} Saved Locally!`, 'warning');
          } else {
            this.showToast(`Invoice${invNo} Saved Successfully!`, 'success');
          }

          // Reset cart to zero
          this.clearCart();

          // Clear active customer
          this.clearCustomer();

          // Focus back on barcode scanner
          const pi = document.getElementById('pos-product-search');
          if (pi) {
            pi.value = '';
            pi.focus();
          }
        }
      }
    } finally {
      this.restoreCheckoutButtons();
    }
  },

  // Backward compatibility alias
  executeCheckout(shouldPrint = true) {
    return this.processCheckout(shouldPrint);
  },

  showToast(message, type = 'info') {
    const toast = document.getElementById('pos-toast');
    if (!toast) return;
    toast.textContent = message;
    toast.className = `toast show toast-${type}`;
    setTimeout(() => {
      toast.className = 'toast';
    }, 3200);
  },

  showUndoToast(message, durationSeconds = 5, onUndo = null) {
    const toast = document.getElementById('pos-toast');
    if (!toast) return;

    let secondsLeft = durationSeconds;
    toast.innerHTML = `
      <div class="flex items-center justify-between gap-4 w-full">
        <span><i class="fa-solid fa-trash-can text-amber-400 mr-1.5"></i> ${message} (Deleting in <strong id="undo-timer-sec" class="font-mono text-amber-300 font-bold">${secondsLeft}s</strong>)</span>
        <button id="pos-toast-undo-btn" class="px-3 py-1 bg-amber-500 hover:bg-amber-600 text-slate-950 font-extrabold rounded-md text-xs transition shadow-sm flex items-center gap-1 active:scale-95 cursor-pointer">
          <i class="fa-solid fa-rotate-left text-[11px]"></i> Undo
        </button>
      </div>
    `;
    toast.className = 'toast show toast-warning flex items-center justify-between p-3 border-l-4 border-amber-500 shadow-xl';

    const countdownInterval = setInterval(() => {
      secondsLeft -= 1;
      const secEl = document.getElementById('undo-timer-sec');
      if (secEl) secEl.textContent = `${secondsLeft}s`;
      if (secondsLeft <= 0) {
        clearInterval(countdownInterval);
      }
    }, 1000);

    const undoBtn = document.getElementById('pos-toast-undo-btn');
    if (undoBtn && onUndo) {
      undoBtn.addEventListener('click', () => {
        clearInterval(countdownInterval);
        toast.className = 'toast';
        onUndo();
      });
    }

    setTimeout(() => {
      clearInterval(countdownInterval);
      if (toast.className.includes('toast-warning')) {
        toast.className = 'toast';
      }
    }, durationSeconds * 1000);
  }
};
