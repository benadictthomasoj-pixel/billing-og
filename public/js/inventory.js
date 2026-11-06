/**
 * Inventory & Stock Management Logic
 * Overhauled: 15 Data Points, Automated Financial Math Engine, 3-Column Grid Modal
 */

const Inventory = {
  products: [],
  selectedProductId: null,
  pendingDeletions: {},

  init() {
    this.bindEvents();
    if (API.getStaffToken()) {
      this.loadProducts();
    }
  },

  bindEvents() {
    const searchInput = document.getElementById('inv-search');
    if (searchInput) {
      searchInput.addEventListener('input', (e) => {
        this.filterProducts(e.target.value.trim());
      });
    }

    const addBtn = document.getElementById('inv-add-btn');
    if (addBtn) {
      addBtn.addEventListener('click', () => {
        this.openProductModal();
      });
    }

    const saveProductBtn = document.getElementById('product-modal-save');
    if (saveProductBtn) {
      saveProductBtn.addEventListener('click', () => {
        this.saveProduct();
      });
    }

    const saveStockBtn = document.getElementById('stock-modal-save');
    if (saveStockBtn) {
      saveStockBtn.addEventListener('click', () => {
        this.saveStockAdjustment();
      });
    }

    // Automated Real-Time Financial Calculation Listeners
    const mathInputs = [
      'prod-modal-purchase', // Rate
      'prod-modal-stock',    // Quantity
      'prod-modal-gst',      // GST Rate
      'prod-modal-selling',  // Selling Price
      'prod-modal-mrp'       // MRP
    ];

    mathInputs.forEach(id => {
      const el = document.getElementById(id);
      if (el) {
        el.addEventListener('input', () => this.calculateLiveMath());
        el.addEventListener('change', () => this.calculateLiveMath());
      }
    });
  },

  async loadProducts() {
    if (!API.getStaffToken()) {
      return;
    }
    try {
      const res = await API.getProducts();
      const rawList = Array.isArray(res) ? res : (res.products || []);
      // Filter out any items currently queued in 5-second undo state
      const pendingIds = Object.keys(this.pendingDeletions).map(Number);
      this.products = rawList.filter(p => !pendingIds.includes(Number(p.id)));
      this.renderTable(this.products);
    } catch (err) {
      if (err.status === 401) {
        if (window.StaffAuthModal) {
          StaffAuthModal.open('Session expired. Please log in.');
        }
      } else {
        const isDbErr = err.data && (err.data.code === 'DATABASE_UNCONFIGURED' || err.data.code === 'DATABASE_UNAVAILABLE');
        const msg = isDbErr ? 'Database offline or configuration missing' : 'Failed to load inventory';
        POS.showToast(msg, 'error');
        const tbody = document.getElementById('inv-table-tbody');
        if (tbody) {
          tbody.innerHTML = `
            <tr>
              <td colspan="9" style="text-align: center; padding: 40px; color: #ef4444;">
                <i class="fa-solid fa-triangle-exclamation" style="font-size: 24px; margin-bottom: 8px; display: block;"></i>
                ${isDbErr ? 'Database Offline or Not Configured' : 'Failed to load inventory'}<br/>
                <span style="font-size: 12px; color: #94a3b8;">${err.message || 'Please check database credentials or network connectivity.'}</span>
              </td>
            </tr>
          `;
        }
      }
    }
  },

  filterProducts(query) {
    if (!query) {
      this.renderTable(this.products);
      return;
    }
    const q = query.toLowerCase();
    const filtered = this.products.filter(p => 
      (p.name && p.name.toLowerCase().includes(q)) || 
      (p.sku && p.sku.toLowerCase().includes(q)) ||
      (p.company_name && p.company_name.toLowerCase().includes(q)) ||
      (p.chemical_name && p.chemical_name.toLowerCase().includes(q)) ||
      (p.hsn_code && p.hsn_code.toLowerCase().includes(q))
    );
    this.renderTable(filtered);
  },

  renderTable(products) {
    const tbody = document.getElementById('inv-table-tbody');
    const countEl = document.getElementById('inv-total-count');
    if (!tbody) return;

    if (countEl) countEl.textContent = `${products.length} Products`;

    if (products.length === 0) {
      tbody.innerHTML = `
        <tr>
          <td colspan="9" style="text-align: center; padding: 40px; color: #64748b;">
            <i class="fa-solid fa-box-open" style="font-size: 24px; margin-bottom: 8px; display: block;"></i>
            No products found
          </td>
        </tr>
      `;
      return;
    }

    const currentStaff = API.getCurrentStaff();
    const isAdmin = currentStaff && (currentStaff.role === 'ADMIN' || currentStaff.role === 'STORE_MANAGER');

    tbody.innerHTML = products.map((p, idx) => {
      const margin = p.selling_price - p.purchase_price;
      const marginPct = p.selling_price > 0 ? ((margin / p.selling_price) * 100).toFixed(1) : 0;
      const stockColor = p.stock <= 5 ? '#f87171' : (p.stock <= 15 ? '#fbbf24' : '#34d399');
      const unitTag = p.measurement_unit ? ` ${p.measurement_unit}` : '';

      return `
        <tr class="hover:bg-slate-50 dark:hover:bg-slate-800/50 transition-colors">
          <td class="text-slate-500 dark:text-slate-400 text-xs">${idx + 1}</td>
          <td>
            <div class="font-semibold text-slate-800 dark:text-slate-100 text-sm">${p.name}</div>
            <div class="text-[11px] text-slate-500 dark:text-slate-400 flex gap-2 flex-wrap mt-0.5">
              ${p.company_name ? `<span><i class="fa-solid fa-building text-[9px]"></i> ${p.company_name}</span>` : ''}
              ${p.hsn_code ? `<span class="font-mono">HSN: ${p.hsn_code}</span>` : ''}
            </div>
          </td>
          <td>
            <span class="badge-offline bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 border-slate-300 dark:border-slate-700 font-mono text-xs">
              <i class="fa-solid fa-barcode"></i> ${p.sku}
            </span>
          </td>
          <td>
            <div class="flex items-center gap-2">
              <span class="mono font-bold text-base" style="color: ${stockColor};">${p.stock}${unitTag}</span>
              <button class="btn btn-secondary py-0.5 px-1.5 text-[10px]" onclick="Inventory.openStockModal(${p.id}, '${(p.name || '').replace(/'/g, "\\'")}', ${p.stock})" title="Quick Stock Adjustment">
                <i class="fa-solid fa-plus-minus"></i>
              </button>
            </div>
          </td>
          <td class="mono text-slate-700 dark:text-slate-300">${isAdmin ? API.formatINR(p.purchase_price) : '<span class="text-slate-400">--</span>'}</td>
          <td class="mono text-slate-400 dark:text-slate-500">${API.formatINR(p.mrp)}</td>
          <td class="mono font-bold text-emerald-600 dark:text-emerald-400">${API.formatINR(p.selling_price)}</td>
          <td>
            <span class="badge-offline bg-blue-50 dark:bg-blue-900/40 text-blue-700 dark:text-blue-300 border-blue-200 dark:border-blue-700 text-xs">
              ${p.gst_rate}%
            </span>
          </td>
          <td>
            ${isAdmin 
              ? `<div class="mono text-blue-600 dark:text-blue-400 font-semibold">${API.formatINR(margin)}</div>
                 <small class="text-[10px] text-slate-500 dark:text-slate-400">${marginPct}% Margin</small>`
              : `<div class="mono text-slate-400 font-semibold">--</div>
                 <small class="text-[10px] text-slate-400">Restricted</small>`}
          </td>
          <td>
            <div class="flex gap-1.5">
              <button class="btn btn-secondary py-1 px-2.5 text-xs" onclick="Inventory.openProductModal(${p.id})" title="Edit Product">
                <i class="fa-solid fa-pen-to-square"></i>
              </button>
              <button class="btn btn-danger py-1 px-2.5 text-xs" onclick="Inventory.deleteProduct(${p.id}, event)" title="Delete Product">
                <i class="fa-solid fa-trash pointer-events-none"></i>
              </button>
            </div>
          </td>
        </tr>
      `;
    }).join('');
  },

  // =========================================================================
  // AUTOMATED REAL-TIME REVERSE GST FINANCIAL MATH ENGINE
  // =========================================================================

  calculateLiveMath() {
    const rateInclusive = parseFloat(document.getElementById('prod-modal-purchase').value) || 0;
    const quantity = parseFloat(document.getElementById('prod-modal-stock').value) || 0;
    const gstPct = parseFloat(document.getElementById('prod-modal-gst').value) || 0;
    const sellingPrice = parseFloat(document.getElementById('prod-modal-selling').value) || 0;

    // 1. Total Amount With GST = Rate (Inclusive) * Quantity
    const totalAmountWithGst = rateInclusive * quantity;

    // 2. Net Base Amount (No GST) = Total Amount With GST / (1 + (GST % / 100))
    const netBaseAmount = gstPct > 0 ? (totalAmountWithGst / (1 + (gstPct / 100))) : totalAmountWithGst;

    // 3. Total GST Amount (Extracted backwards) = Total Amount With GST - Net Base Amount
    const totalGstAmount = totalAmountWithGst - netBaseAmount;

    // 4. Unit Profit Calculation (Since Rate already includes GST, shop owner's unit cost is Rate_Inclusive)
    const unitProfitCash = sellingPrice - rateInclusive;
    const profitPct = rateInclusive > 0 ? (unitProfitCash / rateInclusive) * 100 : 0;

    // Update DOM Calculation Boxes
    const totalEl = document.getElementById('prod-calc-total-amount');
    const gstEl = document.getElementById('prod-calc-gst-amount');
    const baseEl = document.getElementById('prod-calc-base-amount');
    const profitEl = document.getElementById('prod-calc-profit');
    const landedEl = document.getElementById('prod-calc-landed-sub');

    if (totalEl) totalEl.textContent = `₹${totalAmountWithGst.toFixed(2)}`;
    if (gstEl) gstEl.textContent = `₹${totalGstAmount.toFixed(2)}`;
    if (baseEl) baseEl.textContent = `₹${netBaseAmount.toFixed(2)}`;
    if (landedEl) landedEl.textContent = `Cost: ₹${rateInclusive.toFixed(2)} (Inc. GST)`;

    if (profitEl) {
      profitEl.textContent = `₹${unitProfitCash.toFixed(2)} (${profitPct.toFixed(2)}%)`;
      if (unitProfitCash > 0) {
        profitEl.className = 'text-base font-bold text-emerald-400 font-mono mt-1';
      } else if (unitProfitCash < 0) {
        profitEl.className = 'text-base font-bold text-rose-400 font-mono mt-1';
      } else {
        profitEl.className = 'text-base font-bold text-slate-400 font-mono mt-1';
      }
    }
  },

  generateSku() {
    const skuInput = document.getElementById('prod-modal-sku');
    if (skuInput) {
      const random12 = '890' + Math.floor(100000000 + Math.random() * 900000000);
      skuInput.value = random12;
    }
  },

  openProductModal(productId = null) {
    this.selectedProductId = productId;
    this.editProductId = productId;
    const modal = document.getElementById('product-modal');
    const title = document.getElementById('product-modal-title');
    const nameInput = document.getElementById('product_name') || document.getElementById('prod-modal-name');
    const skuInput = document.getElementById('barcode') || document.getElementById('prod-modal-sku');
    const genSkuBtn = document.getElementById('prod-gen-sku-btn') || document.querySelector('button[title="Generate Barcode"]');

    if (productId) {
      const p = this.products.find(item => item.id === productId);
      if (!p) return;
      if (title) title.textContent = 'Edit Product';

      // UI UX Polish: When edit modal is triggered, apply readonly attribute to product_name and barcode
      if (nameInput) {
        nameInput.readOnly = true;
        nameInput.setAttribute('readonly', 'true');
        nameInput.classList.add('bg-slate-800/80', 'cursor-not-allowed', 'opacity-70');
      }
      if (skuInput) {
        skuInput.readOnly = true;
        skuInput.setAttribute('readonly', 'true');
        skuInput.classList.add('bg-slate-800/80', 'cursor-not-allowed', 'opacity-70');
      }
      if (genSkuBtn) genSkuBtn.style.display = 'none';

      if (nameInput) nameInput.value = p.name || '';
      if (skuInput) skuInput.value = p.sku || '';
      const compEl = document.getElementById('company_name') || document.getElementById('prod-modal-company');
      if (compEl) compEl.value = p.company_name || '';
      const chemEl = document.getElementById('chemical_name') || document.getElementById('prod-modal-chemical');
      if (chemEl) chemEl.value = p.chemical_name || '';
      const hsnEl = document.getElementById('hsn_code') || document.getElementById('prod-modal-hsn');
      if (hsnEl) hsnEl.value = p.hsn_code || '';
      const mfgEl = document.getElementById('mfg_date') || document.getElementById('prod-modal-mfg');
      if (mfgEl) mfgEl.value = p.mfg_date || '';
      const expEl = document.getElementById('exp_date') || document.getElementById('prod-modal-exp');
      if (expEl) expEl.value = p.exp_date || '';
      const unitEl = document.getElementById('measurement_unit') || document.getElementById('prod-modal-unit');
      if (unitEl) unitEl.value = p.measurement_unit || 'PCS';
      const stockEl = document.getElementById('stock') || document.getElementById('prod-modal-stock');
      if (stockEl) stockEl.value = p.stock !== undefined ? p.stock : '10';
      const purEl = document.getElementById('cost_price') || document.getElementById('purchase_price') || document.getElementById('prod-modal-purchase');
      if (purEl) purEl.value = API.toRupees(p.purchase_price);
      const mrpEl = document.getElementById('mrp') || document.getElementById('prod-modal-mrp');
      if (mrpEl) mrpEl.value = API.toRupees(p.mrp);
      const sellEl = document.getElementById('selling_price') || document.getElementById('prod-modal-selling');
      if (sellEl) sellEl.value = API.toRupees(p.selling_price);
      const gstEl = document.getElementById('gst_rate') || document.getElementById('prod-modal-gst');
      if (gstEl) gstEl.value = p.gst_rate !== undefined ? p.gst_rate : '5';
    } else {
      if (title) title.textContent = 'Add New Product';

      // Remove readonly for genuinely new product creation
      if (nameInput) {
        nameInput.readOnly = false;
        nameInput.removeAttribute('readonly');
        nameInput.classList.remove('bg-slate-800/80', 'cursor-not-allowed', 'opacity-70');
        nameInput.value = '';
      }
      if (skuInput) {
        skuInput.readOnly = false;
        skuInput.removeAttribute('readonly');
        skuInput.classList.remove('bg-slate-800/80', 'cursor-not-allowed', 'opacity-70');
        skuInput.value = '';
      }
      if (genSkuBtn) genSkuBtn.style.display = '';

      const compEl = document.getElementById('company_name') || document.getElementById('prod-modal-company');
      if (compEl) compEl.value = '';
      const chemEl = document.getElementById('chemical_name') || document.getElementById('prod-modal-chemical');
      if (chemEl) chemEl.value = '';
      const hsnEl = document.getElementById('hsn_code') || document.getElementById('prod-modal-hsn');
      if (hsnEl) hsnEl.value = '';
      const mfgEl = document.getElementById('mfg_date') || document.getElementById('prod-modal-mfg');
      if (mfgEl) mfgEl.value = '';
      const expEl = document.getElementById('exp_date') || document.getElementById('prod-modal-exp');
      if (expEl) expEl.value = '';
      const unitEl = document.getElementById('measurement_unit') || document.getElementById('prod-modal-unit');
      if (unitEl) unitEl.value = 'PCS';
      const stockEl = document.getElementById('stock') || document.getElementById('prod-modal-stock');
      if (stockEl) stockEl.value = '10';
      const purEl = document.getElementById('cost_price') || document.getElementById('purchase_price') || document.getElementById('prod-modal-purchase');
      if (purEl) purEl.value = '';
      const mrpEl = document.getElementById('mrp') || document.getElementById('prod-modal-mrp');
      if (mrpEl) mrpEl.value = '';
      const sellEl = document.getElementById('selling_price') || document.getElementById('prod-modal-selling');
      if (sellEl) sellEl.value = '';
      const gstEl = document.getElementById('gst_rate') || document.getElementById('prod-modal-gst');
      if (gstEl) gstEl.value = '5';

      this.generateSku();
    }

    // Trigger instant math calculation
    this.calculateLiveMath();

    if (modal) modal.classList.add('show');
    setTimeout(() => {
      if (nameInput && !nameInput.readOnly) nameInput.focus();
    }, 100);
  },

  closeProductModal() {
    const modal = document.getElementById('product-modal');
    if (modal) modal.classList.remove('show');
  },

  async saveProduct() {
    // Strictly grab values from correct HTML input IDs
    const nameEl = document.getElementById('product_name') || document.getElementById('prod-modal-name');
    const skuEl = document.getElementById('barcode') || document.getElementById('prod-modal-sku');
    const companyEl = document.getElementById('company_name') || document.getElementById('prod-modal-company');
    const chemicalEl = document.getElementById('chemical_name') || document.getElementById('prod-modal-chemical');
    const hsnEl = document.getElementById('hsn_code') || document.getElementById('prod-modal-hsn');
    const mfgEl = document.getElementById('mfg_date') || document.getElementById('prod-modal-mfg');
    const expEl = document.getElementById('exp_date') || document.getElementById('prod-modal-exp');
    const unitEl = document.getElementById('measurement_unit') || document.getElementById('prod-modal-unit');

    const stockEl = document.getElementById('stock') || document.getElementById('prod-modal-stock');
    const purchaseEl = document.getElementById('cost_price') || document.getElementById('purchase_price') || document.getElementById('prod-modal-purchase');
    const mrpEl = document.getElementById('mrp') || document.getElementById('prod-modal-mrp');
    const sellingEl = document.getElementById('selling_price') || document.getElementById('prod-modal-selling');
    const gstEl = document.getElementById('gst_rate') || document.getElementById('prod-modal-gst');

    const name = nameEl ? nameEl.value.trim() : '';
    const sku = skuEl ? skuEl.value.trim() : '';
    const company_name = companyEl ? companyEl.value.trim() : '';
    const chemical_name = chemicalEl ? chemicalEl.value.trim() : '';
    const hsn_code = hsnEl ? hsnEl.value.trim() : '';
    const mfg_date = mfgEl ? mfgEl.value.trim() : '';
    const exp_date = expEl ? expEl.value.trim() : '';
    const measurement_unit = unitEl ? unitEl.value.trim() : 'PCS';

    const stock = stockEl ? (parseInt(stockEl.value, 10) || 0) : 0;
    const purchase = purchaseEl ? API.toPaise(purchaseEl.value) : 0;
    const mrp = mrpEl ? API.toPaise(mrpEl.value) : 0;
    const selling = sellingEl ? API.toPaise(sellingEl.value) : 0;
    const gst_rate = gstEl ? (parseInt(gstEl.value, 10) || 0) : 0;

    if (!name || !sku) {
      POS.showToast('Product Name and Barcode/SKU are required', 'error');
      return;
    }

    if (selling <= 0) {
      POS.showToast('Selling Price must be greater than 0', 'error');
      return;
    }

    const payload = {
      name,
      sku,
      company_name,
      chemical_name,
      hsn_code,
      mfg_date,
      exp_date,
      measurement_unit,
      stock,
      purchase_price: purchase,
      cost_price: purchase,
      mrp: mrp || selling,
      selling_price: selling,
      gst_rate
    };

    const saveBtn = document.getElementById('product-modal-save');
    if (saveBtn) {
      saveBtn.disabled = true;
      saveBtn.innerHTML = '<i class="fa-solid fa-spinner fa-spin mr-1"></i> Saving...';
    }

    try {
      const editProductId = this.editProductId || this.selectedProductId;
      if (editProductId) {
        await API.updateProduct(editProductId, payload);
      } else {
        await API.createProduct(payload);
      }

      POS.showToast(editProductId ? 'Product updated successfully!' : 'Product created successfully!', 'success');
      this.closeProductModal();
      this.loadProducts();

      // Refresh Dashboard in background
      if (window.App && typeof window.App.refreshAllData === 'function') {
        window.App.refreshAllData();
      }
    } catch (err) {
      console.error('Error saving product:', err);
      let errMsg = err.message || 'Failed to save product';
      if (err.status === 403) {
        errMsg = 'Access Denied: Product creation/editing requires Store Manager or Admin privileges.';
      } else if (err.status === 401) {
        errMsg = 'Authentication required. Please unlock the terminal as Manager or Admin.';
        if (window.StaffAuthModal) window.StaffAuthModal.open('Re-authentication required (Manager or Admin)');
      }
      POS.showToast(errMsg, 'error');
    } finally {
      if (saveBtn) {
        saveBtn.disabled = false;
        saveBtn.innerHTML = '<i class="fa-solid fa-check mr-1.5"></i> Save Product';
      }
    }
  },

  openStockModal(productId, name, currentStock) {
    this.selectedProductId = productId;
    const modal = document.getElementById('stock-modal');
    document.getElementById('stock-modal-product-name').textContent = name;
    document.getElementById('stock-modal-current').textContent = currentStock;
    document.getElementById('stock-modal-delta').value = '10';
    if (modal) modal.classList.add('show');
  },

  closeStockModal() {
    const modal = document.getElementById('stock-modal');
    if (modal) modal.classList.remove('show');
  },

  async saveStockAdjustment() {
    const delta = parseInt(document.getElementById('stock-modal-delta').value, 10);
    if (isNaN(delta) || delta === 0) {
      POS.showToast('Enter a valid non-zero adjustment', 'warning');
      return;
    }

    try {
      await API.adjustStock(this.selectedProductId, delta);
      POS.showToast('Stock adjusted successfully!', 'success');
      this.closeStockModal();
      this.loadProducts();
    } catch (err) {
      POS.showToast(err.message || 'Failed to adjust stock', 'error');
    }
  },

  async deleteProduct(productId, event) {
    if (event) {
      event.stopPropagation();
      event.preventDefault();
    }

    const pId = Number(productId);
    const prod = this.products.find(p => Number(p.id) === pId);
    if (!prod) return;

    if (this.pendingDeletions[pId]) return;

    // 1. Immediately remove from UI table list
    const deletedProd = prod;
    this.products = this.products.filter(p => Number(p.id) !== pId);
    this.renderTable(this.products);

    // 2. Show Undo Toast Notification with 5-second countdown
    POS.showUndoToast(`"${deletedProd.name}" deleted`, 5, () => this.undoDeleteProduct(pId));

    // 3. Schedule permanent server-side deletion after 5 seconds
    const timer = setTimeout(async () => {
      delete this.pendingDeletions[pId];
      try {
        await API.deleteProduct(pId);
        if (window.App && window.App.refreshAllData) {
          window.App.refreshAllData();
        }
      } catch (err) {
        console.error('Server deletion error:', err);
        POS.showToast(err.message || 'Failed to delete product on server', 'error');
        // Restore if server failed
        this.undoDeleteProduct(pId);
      }
    }, 5000);

    this.pendingDeletions[pId] = {
      timer,
      product: deletedProd
    };
  },

  undoDeleteProduct(productId) {
    const pId = Number(productId);
    const pending = this.pendingDeletions[pId];
    if (!pending) return;

    // Cancel pending deletion timer
    clearTimeout(pending.timer);

    // Restore product back into list
    const exists = this.products.some(p => Number(p.id) === pId);
    if (!exists) {
      this.products.unshift(pending.product);
    }
    delete this.pendingDeletions[pId];

    // Re-render UI
    this.renderTable(this.products);
    POS.showToast(`"${pending.product.name}" restored successfully`, 'success');
  }
};
