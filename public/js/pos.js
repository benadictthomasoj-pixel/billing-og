/**
 * POS Billing Screen Logic
 */

const POS = {
  customer: null,
  cart: [], // Array of { product, quantity }
  redeemWallet: false,

  init() {
    this.bindEvents();
    this.renderCart();
  },

  bindEvents() {
    // Customer Mobile Search Input
    const customerInput = document.getElementById('pos-customer-mobile');
    if (customerInput) {
      customerInput.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') {
          e.preventDefault();
          this.searchCustomer(customerInput.value.trim());
        }
      });
    }

    // Product Search Input (SKU / Name)
    const productInput = document.getElementById('pos-product-search');
    if (productInput) {
      productInput.addEventListener('input', (e) => {
        this.handleProductSearchInput(e.target.value.trim());
      });

      productInput.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') {
          e.preventDefault();
          this.handleProductSearchEnter(productInput.value.trim());
        }
      });
    }

    // Redeem Wallet Checkbox
    const walletCheck = document.getElementById('pos-redeem-wallet');
    if (walletCheck) {
      walletCheck.addEventListener('change', (e) => {
        this.redeemWallet = e.target.checked;
        this.updateTotals();
      });
    }

    // Checkout Button
    const checkoutBtn = document.getElementById('pos-checkout-btn');
    if (checkoutBtn) {
      checkoutBtn.addEventListener('click', () => {
        this.executeCheckout();
      });
    }

    // Global shortcut F9 for checkout, F2 for customer search
    window.addEventListener('keydown', (e) => {
      if (e.key === 'F9') {
        e.preventDefault();
        this.executeCheckout();
      } else if (e.key === 'F2') {
        e.preventDefault();
        const ci = document.getElementById('pos-customer-mobile');
        if (ci) ci.focus();
      }
    });
  },

  async searchCustomer(mobile) {
    if (!mobile) return;
    try {
      const res = await API.getCustomerByMobile(mobile);
      this.setCustomer(res.customer);
      this.showToast(`Customer "${res.customer.name}" loaded!`, 'success');
      // Focus product search
      const pi = document.getElementById('pos-product-search');
      if (pi) pi.focus();
    } catch (err) {
      // Customer not found -> Prompt to register
      this.promptCustomerRegistration(mobile);
    }
  },

  setCustomer(customer) {
    this.customer = customer;
    const nameEl = document.getElementById('pos-customer-name');
    const walletEl = document.getElementById('pos-customer-wallet');
    const badgeEl = document.getElementById('pos-customer-badge');
    const cardEl = document.getElementById('pos-customer-card');

    if (nameEl) nameEl.textContent = customer ? customer.name : 'Walk-in / None';
    if (walletEl) walletEl.textContent = customer ? API.formatINR(customer.wallet_balance) : '₹0.00';
    if (badgeEl) {
      badgeEl.className = customer ? 'badge-offline text-emerald' : 'badge-offline text-muted';
      badgeEl.innerHTML = customer 
        ? `<i class="fa-solid fa-user-check"></i> ${customer.mobile}`
        : `<i class="fa-solid fa-user"></i> Unregistered`;
    }

    // Update wallet checkbox label & state
    const walletCheck = document.getElementById('pos-redeem-wallet');
    const walletLabel = document.getElementById('pos-wallet-label');
    if (walletCheck && walletLabel) {
      if (customer && customer.wallet_balance > 0) {
        walletCheck.disabled = false;
        walletLabel.textContent = `Redeem Wallet Balance (${API.formatINR(customer.wallet_balance)})`;
      } else {
        walletCheck.disabled = true;
        walletCheck.checked = false;
        this.redeemWallet = false;
        walletLabel.textContent = `Redeem Wallet (₹0.00 Available)`;
      }
    }

    this.updateTotals();
  },

  promptCustomerRegistration(mobile) {
    const regModal = document.getElementById('customer-modal');
    if (regModal) {
      document.getElementById('cust-modal-mobile').value = mobile || '';
      document.getElementById('cust-modal-name').value = '';
      document.getElementById('cust-modal-sponsor').value = '';
      regModal.classList.add('show');
      setTimeout(() => document.getElementById('cust-modal-name').focus(), 100);
    }
  },

  async handleProductSearchEnter(val) {
    if (!val) return;
    // 1. Try exact SKU/barcode
    try {
      const res = await API.getProductBySku(val);
      if (res.product) {
        this.addToCart(res.product);
        const pi = document.getElementById('pos-product-search');
        if (pi) pi.value = '';
        this.hideProductSuggestions();
        return;
      }
    } catch (e) {
      // Ignore, try name search
    }

    // 2. Try search by query
    try {
      const res = await API.getProducts(val);
      if (res.products && res.products.length > 0) {
        this.addToCart(res.products[0]);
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

    if (!val || val.length < 2) {
      this.hideProductSuggestions();
      return;
    }

    try {
      const res = await API.getProducts(val);
      if (res.products && res.products.length > 0) {
        suggestionsEl.innerHTML = res.products.map(p => `
          <div class="suggestion-item" onclick="POS.selectSuggestedProduct(${p.id})">
            <div>
              <strong style="color: #fff;">${p.name}</strong>
              <div style="font-size: 11px; color: #94a3b8;">SKU: ${p.sku} | GST: ${p.gst_rate}%</div>
            </div>
            <div style="text-align: right;">
              <span style="color: #34d399; font-weight: 700;">${API.formatINR(p.selling_price)}</span>
              <div style="font-size: 11px; color: ${p.stock > 0 ? '#60a5fa' : '#f87171'};">Stock: ${p.stock}</div>
            </div>
          </div>
        `).join('');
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
    if (suggestionsEl) suggestionsEl.style.display = 'none';
  },

  async selectSuggestedProduct(id) {
    try {
      const res = await API.getProducts();
      const p = res.products.find(item => item.id === id);
      if (p) {
        this.addToCart(p);
        const pi = document.getElementById('pos-product-search');
        if (pi) pi.value = '';
        this.hideProductSuggestions();
      }
    } catch (e) {
      console.error(e);
    }
  },

  // Called by hardware barcode scanner or UI
  async scanBarcode(code) {
    try {
      const res = await API.getProductBySku(code);
      if (res.product) {
        this.addToCart(res.product);
        this.showToast(`Scanned: ${res.product.name}`, 'success');
      }
    } catch (err) {
      this.showToast(`Barcode ${code} not found in database!`, 'error');
    }
  },

  addToCart(product) {
    if (product.stock <= 0) {
      this.showToast(`"${product.name}" is OUT OF STOCK!`, 'error');
      return;
    }

    const existingIndex = this.cart.findIndex(i => i.product.id === product.id);
    if (existingIndex > -1) {
      if (this.cart[existingIndex].quantity + 1 > product.stock) {
        this.showToast(`Cannot add more. Only ${product.stock} in stock!`, 'warning');
        return;
      }
      this.cart[existingIndex].quantity += 1;
    } else {
      this.cart.push({
        product,
        quantity: 1
      });
    }

    this.renderCart();
  },

  updateQuantity(productId, delta) {
    const item = this.cart.find(i => i.product.id === productId);
    if (!item) return;

    const newQty = item.quantity + delta;
    if (newQty <= 0) {
      this.removeFromCart(productId);
      return;
    }

    if (newQty > item.product.stock) {
      this.showToast(`Stock limit reached (${item.product.stock} max)`, 'warning');
      return;
    }

    item.quantity = newQty;
    this.renderCart();
  },

  setQuantity(productId, qty) {
    const item = this.cart.find(i => i.product.id === productId);
    if (!item) return;
    const parsed = parseInt(qty, 10);
    if (isNaN(parsed) || parsed <= 0) {
      this.removeFromCart(productId);
      return;
    }
    if (parsed > item.product.stock) {
      this.showToast(`Only ${item.product.stock} available in stock`, 'warning');
      item.quantity = item.product.stock;
    } else {
      item.quantity = parsed;
    }
    this.renderCart();
  },

  removeFromCart(productId) {
    this.cart = this.cart.filter(i => i.product.id !== productId);
    this.renderCart();
  },

  clearCart() {
    this.cart = [];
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
            <div style="font-weight: 600; color: #fff;">${item.product.name}</div>
            <small style="color: #94a3b8; font-size: 11px;">SKU: ${item.product.sku}</small>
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
              <input type="number" class="form-input mono" style="width: 55px; text-align: center; padding: 4px;" 
                value="${item.quantity}" min="1" max="${item.product.stock}" 
                onchange="POS.setQuantity(${item.product.id}, this.value)">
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

  updateTotals() {
    let subtotal = 0;
    let gstTotal = 0;
    let totalProfit = 0;

    for (const item of this.cart) {
      const itemSubtotal = item.product.selling_price * item.quantity;
      const itemGst = Math.round((itemSubtotal * item.product.gst_rate) / 100);
      const itemProfit = (item.product.selling_price - item.product.purchase_price) * item.quantity;

      subtotal += itemSubtotal;
      gstTotal += itemGst;
      totalProfit += itemProfit;
    }

    const grossTotal = subtotal + gstTotal;
    let walletDeducted = 0;

    if (this.redeemWallet && this.customer && this.customer.wallet_balance > 0) {
      walletDeducted = Math.min(this.customer.wallet_balance, grossTotal);
    }

    const finalTotal = grossTotal - walletDeducted;
    const dividendPool = totalProfit > 0 ? Math.floor(totalProfit * 0.35) : 0;
    const customerCashback = Math.floor(dividendPool * 0.30);

    // Update DOM
    const subtotalEl = document.getElementById('pos-summary-subtotal');
    const gstEl = document.getElementById('pos-summary-gst');
    const walletDedRow = document.getElementById('pos-wallet-deducted-row');
    const walletDedEl = document.getElementById('pos-summary-wallet-deducted');
    const grandTotalEl = document.getElementById('pos-summary-grand-total');
    const poolEl = document.getElementById('pos-preview-pool');
    const cashbackEl = document.getElementById('pos-preview-cashback');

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
  },

  async executeCheckout() {
    if (!this.customer) {
      this.showToast('Please select or register a customer first!', 'warning');
      const ci = document.getElementById('pos-customer-mobile');
      if (ci) ci.focus();
      return;
    }

    if (this.cart.length === 0) {
      this.showToast('Your cart is empty! Add items to proceed.', 'warning');
      return;
    }

    const payload = {
      user_id: this.customer.id,
      redeem_wallet: this.redeemWallet,
      items: this.cart.map(i => ({
        product_id: i.product.id,
        quantity: i.quantity
      }))
    };

    const checkoutBtn = document.getElementById('pos-checkout-btn');
    if (checkoutBtn) {
      checkoutBtn.disabled = true;
      checkoutBtn.innerHTML = '<i class="fa-solid fa-spinner fa-spin"></i> Processing Checkout...';
    }

    try {
      const res = await API.checkout(payload);
      this.showToast('Transaction Completed Successfully!', 'success');

      // Update customer wallet in state
      if (res.invoice && res.invoice.customer) {
        this.setCustomer(res.invoice.customer);
      }

      // Clear cart
      this.clearCart();

      // Show Receipt Print Modal
      ReceiptManager.showReceiptModal(res.invoice);

      // Refresh Dashboard & Inventory in background
      if (window.App) {
        window.App.refreshAllData();
      }
    } catch (err) {
      this.showToast(err.message || 'Checkout failed', 'error');
    } finally {
      if (checkoutBtn) {
        checkoutBtn.disabled = false;
        checkoutBtn.innerHTML = '<i class="fa-solid fa-receipt"></i> Checkout & Print Bill <span class="badge-shortcut">F9</span>';
      }
    }
  },

  showToast(message, type = 'info') {
    const toast = document.getElementById('pos-toast');
    if (!toast) return;
    toast.textContent = message;
    toast.className = `toast show toast-${type}`;
    setTimeout(() => {
      toast.className = 'toast';
    }, 3200);
  }
};
