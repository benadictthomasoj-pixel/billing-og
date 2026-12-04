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

    // Admin Confirm Edit Modal listeners
    const confirmModal = document.getElementById('admin-confirm-edit-modal');
    if (confirmModal) {
      confirmModal.addEventListener('click', (e) => {
        if (e.target === confirmModal) {
          this.closeAdminConfirmEditModal();
        }
      });
    }

    const confirmPass = document.getElementById('admin-confirm-edit-password');
    if (confirmPass) {
      confirmPass.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') {
          e.preventDefault();
          this.submitConfirmedEdit();
        }
      });
    }

    // Automated Real-Time Financial Calculation Listeners
    const mathInputs = [
      'prod-modal-purchase', // Rate
      'prod-modal-stock',    // Quantity
      'prod-modal-gst',      // GST Rate
      'prod-modal-gst-mode', // GST Mode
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

    const isStaffWorkspace = window.WorkspaceSwitcher && window.WorkspaceSwitcher.currentWorkspace === 'STAFF';
    const currentStaff = API.getCurrentStaff();
    const isAdmin = !isStaffWorkspace && currentStaff && (currentStaff.role === 'ADMIN' || currentStaff.role === 'STORE_MANAGER');

    tbody.innerHTML = products.map((p, idx) => {
      const margin = p.selling_price - p.purchase_price;
      const marginPct = p.selling_price > 0 ? ((margin / p.selling_price) * 100).toFixed(1) : 0;
      const stockColor = p.stock <= 5 ? '#f87171' : (p.stock <= 15 ? '#fbbf24' : '#34d399');
      const packSizeFormatted = parseFloat(Number(p.pack_size || 1).toFixed(4));
      const unitStr = p.measurement_unit || 'PCS';

      return `
        <tr class="hover:bg-slate-50 dark:hover:bg-slate-800/50 transition-colors">
          <td class="text-slate-500 dark:text-slate-400 text-xs">${idx + 1}</td>
          <td>
            <div class="font-semibold text-slate-800 dark:text-slate-100 text-sm flex items-center gap-2 flex-wrap">
              <span>${p.name}</span>
              <span class="badge-offline bg-indigo-50 dark:bg-indigo-950/60 text-indigo-700 dark:text-indigo-300 border-indigo-200 dark:border-indigo-800 text-[11px] font-mono font-bold">
                ${packSizeFormatted} ${unitStr}
              </span>
            </div>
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
              <span class="mono font-bold text-base" style="color: ${stockColor};">${p.stock} <span class="text-xs font-normal text-slate-500">packs</span></span>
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
            <div class="flex items-center gap-1.5">
              ${isAdmin ? `
                <button class="btn btn-secondary py-1 px-2.5 text-xs font-semibold flex items-center gap-1.5 text-blue-600 dark:text-blue-400 hover:bg-blue-50 dark:hover:bg-blue-950 border-blue-200 dark:border-blue-800" onclick="Inventory.openProductModal(${p.id})" title="Edit Product Details">
                  <i class="fa-solid fa-pen-to-square"></i> Edit
                </button>
                <button class="btn btn-danger py-1 px-2 text-xs" onclick="Inventory.deleteProduct(${p.id}, event)" title="Delete Product">
                  <i class="fa-solid fa-trash pointer-events-none"></i>
                </button>
              ` : `
                <span class="text-xs text-slate-400 font-medium italic">Read-only</span>
              `}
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
    const purchasePrice = parseFloat(document.getElementById('prod-modal-purchase')?.value) || 0;
    const quantity = parseFloat(document.getElementById('prod-modal-stock')?.value) || 0;
    const gstPct = parseFloat(document.getElementById('prod-modal-gst')?.value) || 0;
    const gstModeEl = document.getElementById('prod-modal-gst-mode');
    const gstMode = gstModeEl ? gstModeEl.value : 'INCLUSIVE';
    const sellingPrice = parseFloat(document.getElementById('prod-modal-selling')?.value) || 0;

    // 1. Taxable Selling Price calculation
    let taxableSelling = sellingPrice;
    let unitGst = 0;

    if (gstMode === 'INCLUSIVE') {
      taxableSelling = gstPct > 0 ? (sellingPrice / (1 + (gstPct / 100))) : sellingPrice;
      unitGst = sellingPrice - taxableSelling;
    } else {
      taxableSelling = sellingPrice;
      unitGst = gstPct > 0 ? (sellingPrice * gstPct / 100) : 0;
    }

    // 2. Estimated Profit (excluding collected GST)
    const estimatedProfit = taxableSelling - purchasePrice;
    const profitMargin = taxableSelling > 0 ? (estimatedProfit / taxableSelling) * 100 : 0;

    // 3. Legacy values for backward compatibility
    const totalAmountWithGst = purchasePrice * quantity;
    const netBaseAmount = gstPct > 0 ? (totalAmountWithGst / (1 + (gstPct / 100))) : totalAmountWithGst;
    const totalGstAmount = totalAmountWithGst - netBaseAmount;

    // 4. Update Preview Cards
    const purchaseAmountEl = document.getElementById('prod-calc-purchase-amount');
    const sellingAmountEl = document.getElementById('prod-calc-selling-amount');
    const taxableSubEl = document.getElementById('prod-calc-taxable-sub');
    const profitEl = document.getElementById('prod-calc-profit');
    const marginEl = document.getElementById('prod-calc-margin');

    if (purchaseAmountEl) purchaseAmountEl.textContent = `₹${purchasePrice.toFixed(2)}`;
    if (sellingAmountEl) sellingAmountEl.textContent = `₹${sellingPrice.toFixed(2)}`;
    if (taxableSubEl) {
      taxableSubEl.textContent = gstMode === 'INCLUSIVE'
        ? `Taxable: ₹${taxableSelling.toFixed(2)} (Tax: ₹${unitGst.toFixed(2)})`
        : `Taxable: ₹${taxableSelling.toFixed(2)} (+Tax: ₹${unitGst.toFixed(2)})`;
    }

    if (profitEl) {
      profitEl.textContent = `₹${estimatedProfit.toFixed(2)}`;
      if (estimatedProfit > 0) {
        profitEl.className = 'text-base font-bold text-emerald-600 dark:text-emerald-400 font-mono mt-1';
      } else if (estimatedProfit < 0) {
        profitEl.className = 'text-base font-bold text-rose-600 dark:text-rose-400 font-mono mt-1';
      } else {
        profitEl.className = 'text-base font-bold text-slate-400 font-mono mt-1';
      }
    }

    if (marginEl) {
      marginEl.textContent = `${profitMargin.toFixed(2)}%`;
      if (profitMargin > 0) {
        marginEl.className = 'text-base font-bold text-blue-600 dark:text-blue-400 font-mono mt-1';
      } else if (profitMargin < 0) {
        marginEl.className = 'text-base font-bold text-rose-600 dark:text-rose-400 font-mono mt-1';
      } else {
        marginEl.className = 'text-base font-bold text-slate-400 font-mono mt-1';
      }
    }

    // Legacy selectors
    const totalEl = document.getElementById('prod-calc-total-amount');
    const gstEl = document.getElementById('prod-calc-gst-amount');
    const baseEl = document.getElementById('prod-calc-base-amount');
    const landedEl = document.getElementById('prod-calc-landed-sub');

    if (totalEl) totalEl.textContent = `₹${totalAmountWithGst.toFixed(2)}`;
    if (gstEl) gstEl.textContent = `₹${totalGstAmount.toFixed(2)}`;
    if (baseEl) baseEl.textContent = `₹${netBaseAmount.toFixed(2)}`;
    if (landedEl) landedEl.textContent = `(Profit / Taxable) × 100`;
  },

  generateSku() {
    const skuInput = document.getElementById('prod-modal-sku');
    if (skuInput) {
      const random12 = '890' + Math.floor(100000000 + Math.random() * 900000000);
      skuInput.value = random12;
    }
  },

  handleUnitChange() {
    const unitEl = document.getElementById('prod-modal-unit');
    const customWrap = document.getElementById('prod-modal-custom-unit-wrap');
    const customInput = document.getElementById('prod-modal-custom-unit');
    if (!unitEl || !customWrap) return;
    if (unitEl.value === 'OTHER') {
      customWrap.classList.remove('hidden');
      if (customInput) customInput.focus();
    } else {
      customWrap.classList.add('hidden');
      if (customInput) customInput.value = '';
    }
  },

  openProductModal(productId = null) {
    this.selectedProductId = productId;
    this.editProductId = productId;
    const modal = document.getElementById('product-modal');
    const title = document.getElementById('product-modal-title');
    const nameInput = document.getElementById('prod-modal-name') || document.getElementById('product_name');
    const skuInput = document.getElementById('prod-modal-sku') || document.getElementById('barcode');
    const genSkuBtn = document.getElementById('prod-gen-sku-btn') || document.querySelector('button[title="Generate Barcode"]');
    const packInput = document.getElementById('prod-modal-pack-size');
    const unitEl = document.getElementById('prod-modal-unit') || document.getElementById('measurement_unit');
    const customWrap = document.getElementById('prod-modal-custom-unit-wrap');
    const customInput = document.getElementById('prod-modal-custom-unit');

    const standardUnits = ['KG', 'G', 'L', 'ML', 'PCS', 'BOX', 'PACK', 'BOTTLE', 'DOZEN', 'METER', 'CM'];

    if (productId) {
      const p = this.products.find(item => item.id === productId);
      if (!p) return;
      if (title) title.textContent = 'Edit Product';

      // Admin Full Edit Mode: Enable editing product name (spelling), SKU/barcode, and all attributes
      if (nameInput) {
        nameInput.readOnly = false;
        nameInput.removeAttribute('readonly');
        nameInput.classList.remove('bg-slate-800/80', 'cursor-not-allowed', 'opacity-70');
        nameInput.value = p.name || '';
      }
      if (skuInput) {
        skuInput.readOnly = false;
        skuInput.removeAttribute('readonly');
        skuInput.classList.remove('bg-slate-800/80', 'cursor-not-allowed', 'opacity-70');
        skuInput.value = p.sku || '';
      }
      if (genSkuBtn) genSkuBtn.style.display = '';

      const compEl = document.getElementById('prod-modal-company') || document.getElementById('company_name');
      if (compEl) compEl.value = p.company_name || p.category || '';
      const chemEl = document.getElementById('prod-modal-chemical') || document.getElementById('chemical_name');
      if (chemEl) chemEl.value = p.chemical_name || p.description || '';
      const hsnEl = document.getElementById('prod-modal-hsn') || document.getElementById('hsn_code');
      if (hsnEl) hsnEl.value = p.hsn_code || '';
      const mfgEl = document.getElementById('prod-modal-mfg') || document.getElementById('mfg_date');
      if (mfgEl) mfgEl.value = p.mfg_date || '';
      const expEl = document.getElementById('prod-modal-exp') || document.getElementById('exp_date');
      if (expEl) expEl.value = p.exp_date || '';

      // Pack Size
      if (packInput) {
        packInput.value = (p.pack_size !== undefined && p.pack_size !== null) ? parseFloat(Number(p.pack_size).toFixed(4)) : '1';
      }

      // Unit & Custom Unit
      const rawUnit = (p.measurement_unit || 'PCS').trim().toUpperCase();
      if (unitEl) {
        if (standardUnits.includes(rawUnit)) {
          unitEl.value = rawUnit;
          if (customWrap) customWrap.classList.add('hidden');
          if (customInput) customInput.value = '';
        } else {
          unitEl.value = 'OTHER';
          if (customWrap) customWrap.classList.remove('hidden');
          if (customInput) customInput.value = p.measurement_unit || '';
        }
      }

      const stockEl = document.getElementById('prod-modal-stock') || document.getElementById('stock');
      if (stockEl) stockEl.value = p.stock !== undefined ? p.stock : '10';
      const purEl = document.getElementById('prod-modal-purchase') || document.getElementById('cost_price') || document.getElementById('purchase_price');
      if (purEl) purEl.value = API.toRupees(p.purchase_price);
      const mrpEl = document.getElementById('prod-modal-mrp') || document.getElementById('mrp');
      if (mrpEl) mrpEl.value = API.toRupees(p.mrp);
      const sellEl = document.getElementById('prod-modal-selling') || document.getElementById('selling_price');
      if (sellEl) sellEl.value = API.toRupees(p.selling_price);
      const gstEl = document.getElementById('prod-modal-gst') || document.getElementById('gst_rate');
      if (gstEl) gstEl.value = p.gst_rate !== undefined ? p.gst_rate : '5';
      const gstModeEl = document.getElementById('prod-modal-gst-mode');
      if (gstModeEl) gstModeEl.value = p.gst_mode || 'INCLUSIVE';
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

      const compEl = document.getElementById('prod-modal-company') || document.getElementById('company_name');
      if (compEl) compEl.value = '';
      const chemEl = document.getElementById('prod-modal-chemical') || document.getElementById('chemical_name');
      if (chemEl) chemEl.value = '';
      const hsnEl = document.getElementById('prod-modal-hsn') || document.getElementById('hsn_code');
      if (hsnEl) hsnEl.value = '';
      const mfgEl = document.getElementById('prod-modal-mfg') || document.getElementById('mfg_date');
      if (mfgEl) mfgEl.value = '';
      const expEl = document.getElementById('prod-modal-exp') || document.getElementById('exp_date');
      if (expEl) expEl.value = '';

      if (packInput) packInput.value = '1';
      if (unitEl) unitEl.value = 'PCS';
      if (customWrap) customWrap.classList.add('hidden');
      if (customInput) customInput.value = '';

      const stockEl = document.getElementById('prod-modal-stock') || document.getElementById('stock');
      if (stockEl) stockEl.value = '10';
      const purEl = document.getElementById('prod-modal-purchase') || document.getElementById('cost_price') || document.getElementById('purchase_price');
      if (purEl) purEl.value = '';
      const mrpEl = document.getElementById('prod-modal-mrp') || document.getElementById('mrp');
      if (mrpEl) mrpEl.value = '';
      const sellEl = document.getElementById('prod-modal-selling') || document.getElementById('selling_price');
      if (sellEl) sellEl.value = '';
      const gstEl = document.getElementById('prod-modal-gst') || document.getElementById('gst_rate');
      if (gstEl) gstEl.value = '5';
      const gstModeEl = document.getElementById('prod-modal-gst-mode');
      if (gstModeEl) gstModeEl.value = 'INCLUSIVE';

      this.generateSku();
    }

    // Staff permission restriction on default selling price & purchase cost
    const staff = (typeof API !== 'undefined' && API.getCurrentStaff) ? API.getCurrentStaff() : null;
    const isStaffCashier = staff && staff.role === 'CASHIER';
    const purInput = document.getElementById('cost_price') || document.getElementById('purchase_price') || document.getElementById('prod-modal-purchase');
    const sellInput = document.getElementById('selling_price') || document.getElementById('prod-modal-selling');

    if (productId && isStaffCashier) {
      if (purInput) {
        purInput.readOnly = true;
        purInput.classList.add('bg-slate-100', 'dark:bg-slate-900', 'cursor-not-allowed');
        purInput.title = 'Only Admin can modify default purchase cost';
      }
      if (sellInput) {
        sellInput.readOnly = true;
        sellInput.classList.add('bg-slate-100', 'dark:bg-slate-900', 'cursor-not-allowed');
        sellInput.title = 'Only Admin can modify default selling price. Use bill price override in Billing.';
      }
    } else {
      if (purInput) {
        purInput.readOnly = false;
        purInput.classList.remove('bg-slate-100', 'dark:bg-slate-900', 'cursor-not-allowed');
        purInput.title = '';
      }
      if (sellInput) {
        sellInput.readOnly = false;
        sellInput.classList.remove('bg-slate-100', 'dark:bg-slate-900', 'cursor-not-allowed');
        sellInput.title = '';
      }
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
    const nameEl = document.getElementById('prod-modal-name') || document.getElementById('product_name');
    const skuEl = document.getElementById('prod-modal-sku') || document.getElementById('barcode');
    const companyEl = document.getElementById('prod-modal-company') || document.getElementById('company_name');
    const chemicalEl = document.getElementById('prod-modal-chemical') || document.getElementById('chemical_name');
    const hsnEl = document.getElementById('prod-modal-hsn') || document.getElementById('hsn_code');
    const mfgEl = document.getElementById('prod-modal-mfg') || document.getElementById('mfg_date');
    const expEl = document.getElementById('prod-modal-exp') || document.getElementById('exp_date');
    const packSizeEl = document.getElementById('prod-modal-pack-size');
    const unitEl = document.getElementById('prod-modal-unit') || document.getElementById('measurement_unit');
    const customInput = document.getElementById('prod-modal-custom-unit');

    const stockEl = document.getElementById('prod-modal-stock') || document.getElementById('stock');
    const purchaseEl = document.getElementById('prod-modal-purchase') || document.getElementById('cost_price') || document.getElementById('purchase_price');
    const mrpEl = document.getElementById('prod-modal-mrp') || document.getElementById('mrp');
    const sellingEl = document.getElementById('prod-modal-selling') || document.getElementById('selling_price');
    const gstEl = document.getElementById('prod-modal-gst') || document.getElementById('gst_rate');
    const gstModeEl = document.getElementById('prod-modal-gst-mode');

    const name = nameEl ? nameEl.value.trim() : '';
    const sku = skuEl ? skuEl.value.trim() : '';
    const company_name = companyEl ? companyEl.value.trim() : '';
    const chemical_name = chemicalEl ? chemicalEl.value.trim() : '';
    const hsn_code = hsnEl ? hsnEl.value.trim() : '';
    const mfg_date = mfgEl ? mfgEl.value.trim() : '';
    const exp_date = expEl ? expEl.value.trim() : '';

    // Validate Pack Size: accept positive decimals & large quantities
    const rawPack = packSizeEl ? parseFloat(packSizeEl.value) : 1.0;
    if (isNaN(rawPack) || !isFinite(rawPack) || rawPack <= 0) {
      POS.showToast('Please enter a valid positive Product Quantity / Pack Size (e.g. 1, 500, 1.5)', 'error');
      if (packSizeEl) packSizeEl.focus();
      return;
    }

    // Validate Measurement Unit: standard or custom
    let finalUnit = 'PCS';
    if (unitEl) {
      if (unitEl.value === 'OTHER') {
        const customVal = customInput ? customInput.value.trim().toUpperCase() : '';
        if (!customVal) {
          POS.showToast('Please enter the custom measurement unit name (e.g. CAN, ROLL)', 'error');
          if (customInput) customInput.focus();
          return;
        }
        finalUnit = customVal;
      } else {
        finalUnit = unitEl.value.trim().toUpperCase();
      }
    }

    const stock = stockEl ? (parseInt(stockEl.value, 10) || 0) : 0;
    const purchase = purchaseEl ? API.toPaise(purchaseEl.value) : 0;
    const mrp = mrpEl ? API.toPaise(mrpEl.value) : 0;
    const selling = sellingEl ? API.toPaise(sellingEl.value) : 0;
    const gst_rate = gstEl ? (parseInt(gstEl.value, 10) || 0) : 0;
    const gst_mode = gstModeEl ? gstModeEl.value : 'INCLUSIVE';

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
      category: company_name,
      description: chemical_name,
      hsn_code,
      mfg_date,
      exp_date,
      pack_size: rawPack,
      measurement_unit: finalUnit,
      stock,
      purchase_price: purchase,
      cost_price: purchase,
      mrp: mrp || selling,
      selling_price: selling,
      gst_rate,
      gst_mode
    };

    const editProductId = this.editProductId || this.selectedProductId;
    if (editProductId) {
      // Mandatory Password Confirmation: Open admin password dialog before saving
      this.pendingProductPayload = payload;
      this.openAdminConfirmEditModal();
      return;
    }

    const saveBtn = document.getElementById('product-modal-save');
    if (saveBtn) {
      saveBtn.disabled = true;
      saveBtn.innerHTML = '<i class="fa-solid fa-spinner fa-spin mr-1"></i> Saving...';
    }

    try {
      await API.createProduct(payload);
      POS.showToast('Product created successfully!', 'success');
      this.closeProductModal();
      this.loadProducts();

      // Refresh Dashboard in background
      if (window.App && typeof window.App.refreshAllData === 'function') {
        window.App.refreshAllData();
      }
    } catch (err) {
      console.error('Error creating product:', err);
      let errMsg = err.message || 'Failed to create product';
      if (err.status === 403) {
        errMsg = 'Access Denied: Product creation requires Store Manager or Admin privileges.';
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

  openAdminConfirmEditModal() {
    const modal = document.getElementById('admin-confirm-edit-modal');
    const input = document.getElementById('admin-confirm-edit-password');
    const errEl = document.getElementById('admin-confirm-edit-error');
    if (errEl) errEl.classList.add('hidden');
    if (input) {
      input.value = '';
      setTimeout(() => input.focus(), 150);
    }
    if (modal) modal.classList.remove('hidden');
  },

  closeAdminConfirmEditModal() {
    const modal = document.getElementById('admin-confirm-edit-modal');
    if (modal) modal.classList.add('hidden');
    const input = document.getElementById('admin-confirm-edit-password');
    if (input) input.value = '';
    const errEl = document.getElementById('admin-confirm-edit-error');
    if (errEl) errEl.classList.add('hidden');
  },

  async submitConfirmedEdit() {
    const input = document.getElementById('admin-confirm-edit-password');
    const password = (input?.value || '').trim();
    const errEl = document.getElementById('admin-confirm-edit-error');
    const errText = document.getElementById('admin-confirm-edit-error-text');
    const submitBtn = document.getElementById('admin-confirm-edit-submit');

    if (!password) {
      if (errEl && errText) {
        errText.textContent = 'Please enter Admin password to confirm changes.';
        errEl.classList.remove('hidden');
      }
      if (input) input.focus();
      return;
    }

    const editProductId = this.editProductId || this.selectedProductId;
    if (!editProductId || !this.pendingProductPayload) {
      this.closeAdminConfirmEditModal();
      return;
    }

    if (submitBtn) {
      submitBtn.disabled = true;
      submitBtn.innerHTML = '<i class="fa-solid fa-spinner fa-spin mr-1.5"></i> Verifying...';
    }

    try {
      const payloadWithAuth = {
        ...this.pendingProductPayload,
        admin_password: password
      };

      await API.updateProduct(editProductId, payloadWithAuth);

      if (window.POS && typeof window.POS.showToast === 'function') {
        POS.showToast('Product updated successfully!', 'success');
      }

      this.closeAdminConfirmEditModal();
      this.closeProductModal();
      this.pendingProductPayload = null;
      this.editProductId = null;
      this.loadProducts();

      if (window.App && typeof window.App.refreshAllData === 'function') {
        window.App.refreshAllData();
      }
    } catch (err) {
      console.error('[Inventory] Error saving confirmed product edit:', err);
      const msg = err.message || (err.data && err.data.message) || 'Incorrect Admin password. Changes rejected.';
      if (errEl && errText) {
        errText.textContent = msg;
        errEl.classList.remove('hidden');
      }
      if (window.POS && typeof window.POS.showToast === 'function') {
        POS.showToast(msg, 'error');
      }
      if (input) {
        input.value = '';
        input.focus();
      }
    } finally {
      if (submitBtn) {
        submitBtn.disabled = false;
        submitBtn.innerHTML = '<i class="fa-solid fa-check mr-1.5"></i> Confirm & Save';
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

    // 2. Perform server-side soft-deletion immediately (preserves historical invoice items)
    try {
      await API.deleteProduct(pId);
      if (window.App && typeof window.App.refreshAllData === 'function') {
        window.App.refreshAllData();
      }
    } catch (err) {
      console.error('Server deletion error:', err);
      POS.showToast(err.message || 'Failed to delete product on server', 'error');
      // Restore locally if server rejected
      this.products.unshift(deletedProd);
      this.renderTable(this.products);
      return;
    }

    // 3. Register pending deletion and show Undo Toast Notification with 10-second countdown
    this.pendingDeletions[pId] = {
      product: deletedProd,
      deletedAt: Date.now()
    };

    POS.showUndoToast(`"${deletedProd.name}" deleted`, 10, () => this.undoDeleteProduct(pId));
  },

  async undoDeleteProduct(productId) {
    const pId = Number(productId);
    const pending = this.pendingDeletions[pId];
    if (!pending) return;

    try {
      // Call backend restore API
      const res = await API.restoreProduct(pId, { undo: true, max_age_seconds: 60 });
      const restored = res.product || pending.product;

      // Restore product back into list
      const exists = this.products.some(p => Number(p.id) === pId);
      if (!exists) {
        this.products.unshift(restored);
      }
      delete this.pendingDeletions[pId];

      // Re-render UI and refresh POS/Dashboard
      this.renderTable(this.products);
      POS.showToast(`"${restored.name}" restored successfully`, 'success');

      if (window.App && typeof window.App.refreshAllData === 'function') {
        window.App.refreshAllData();
      }
    } catch (err) {
      console.error('Product restoration error:', err);
      POS.showToast(err.message || 'Failed to restore product', 'error');
    }
  }
};
