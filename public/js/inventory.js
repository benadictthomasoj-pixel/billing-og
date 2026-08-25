/**
 * Inventory & Stock Management Logic
 * Overhauled: 15 Data Points, Automated Financial Math Engine, 3-Column Grid Modal
 */

const Inventory = {
  products: [],
  selectedProductId: null,

  init() {
    this.bindEvents();
    this.loadProducts();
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
    try {
      const res = await API.getProducts();
      this.products = res.products || [];
      this.renderTable(this.products);
    } catch (err) {
      POS.showToast('Failed to load inventory', 'error');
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

    tbody.innerHTML = products.map((p, idx) => {
      const margin = p.selling_price - p.purchase_price;
      const marginPct = p.selling_price > 0 ? ((margin / p.selling_price) * 100).toFixed(1) : 0;
      const stockColor = p.stock <= 5 ? '#f87171' : (p.stock <= 15 ? '#fbbf24' : '#34d399');
      const unitTag = p.measurement_unit ? ` ${p.measurement_unit}` : '';

      return `
        <tr>
          <td style="color: #64748b; font-size: 11px;">${idx + 1}</td>
          <td>
            <div style="font-weight: 600; color: #fff;">${p.name}</div>
            <div style="font-size: 11px; color: #94a3b8; display: flex; gap: 8px; flex-wrap: wrap;">
              ${p.company_name ? `<span><i class="fa-solid fa-building text-[9px]"></i> ${p.company_name}</span>` : ''}
              ${p.hsn_code ? `<span class="font-mono">HSN: ${p.hsn_code}</span>` : ''}
            </div>
          </td>
          <td>
            <span class="badge-offline" style="background: rgba(255,255,255,0.05); color: #cbd5e1; border-color: rgba(255,255,255,0.1); font-family: monospace;">
              <i class="fa-solid fa-barcode"></i> ${p.sku}
            </span>
          </td>
          <td>
            <div style="display: flex; align-items: center; gap: 8px;">
              <span class="mono font-bold" style="color: ${stockColor}; font-size: 1rem;">${p.stock}${unitTag}</span>
              <button class="btn btn-secondary" style="padding: 2px 6px; font-size: 10px;" onclick="Inventory.openStockModal(${p.id}, '${(p.name || '').replace(/'/g, "\\'")}', ${p.stock})" title="Quick Stock Adjustment">
                <i class="fa-solid fa-plus-minus"></i>
              </button>
            </div>
          </td>
          <td class="mono">${API.formatINR(p.purchase_price)}</td>
          <td class="mono" style="color: #94a3b8;">${API.formatINR(p.mrp)}</td>
          <td class="mono font-bold" style="color: #34d399;">${API.formatINR(p.selling_price)}</td>
          <td>
            <span class="badge-offline" style="background: rgba(59, 130, 246, 0.1); color: #60a5fa; border-color: rgba(59, 130, 246, 0.2);">
              ${p.gst_rate}%
            </span>
          </td>
          <td>
            <div class="mono text-cyan font-semibold">${API.formatINR(margin)}</div>
            <small style="font-size: 10px; color: #64748b;">${marginPct}% Margin</small>
          </td>
          <td>
            <div style="display: flex; gap: 6px;">
              <button class="btn btn-secondary" style="padding: 6px 10px; font-size: 11px;" onclick="Inventory.openProductModal(${p.id})" title="Edit Product">
                <i class="fa-solid fa-pen-to-square"></i>
              </button>
              <button class="btn btn-danger" style="padding: 6px 10px; font-size: 11px;" onclick="Inventory.deleteProduct(${p.id})" title="Delete Product">
                <i class="fa-solid fa-trash"></i>
              </button>
            </div>
          </td>
        </tr>
      `;
    }).join('');
  },

  // =========================================================================
  // AUTOMATED REAL-TIME FINANCIAL MATH ENGINE
  // =========================================================================

  calculateLiveMath() {
    const rate = parseFloat(document.getElementById('prod-modal-purchase').value) || 0;
    const quantity = parseFloat(document.getElementById('prod-modal-stock').value) || 0;
    const gstRate = parseFloat(document.getElementById('prod-modal-gst').value) || 0;
    const sellingPrice = parseFloat(document.getElementById('prod-modal-selling').value) || 0;

    // 1. Amount without GST (Total Base Amount) = Rate * Quantity
    const amountWithoutGst = rate * quantity;

    // 2. Total GST Amount = Amount without GST * (GST % / 100)
    const gstAmount = amountWithoutGst * (gstRate / 100);

    // 3. Total Amount = Amount without GST + GST Amount
    const totalAmount = amountWithoutGst + gstAmount;

    // 4. Landed Cost Per Unit = Rate + (Rate * (GST % / 100))
    const landedCostPerUnit = rate + (rate * (gstRate / 100));

    // 5. Profit (Cash) = Selling Price - Landed Cost Per Unit
    const profitCash = sellingPrice - landedCostPerUnit;

    // 6. Profit (%) = (Profit (Cash) / Landed Cost Per Unit) * 100
    const profitPct = landedCostPerUnit > 0 ? (profitCash / landedCostPerUnit) * 100 : 0;

    // Update DOM Calculation Boxes
    const baseEl = document.getElementById('prod-calc-base-amount');
    const gstEl = document.getElementById('prod-calc-gst-amount');
    const totalEl = document.getElementById('prod-calc-total-amount');
    const profitEl = document.getElementById('prod-calc-profit');
    const landedEl = document.getElementById('prod-calc-landed-sub');

    if (baseEl) baseEl.textContent = `₹${amountWithoutGst.toFixed(2)}`;
    if (gstEl) gstEl.textContent = `₹${gstAmount.toFixed(2)}`;
    if (totalEl) totalEl.textContent = `₹${totalAmount.toFixed(2)}`;
    if (landedEl) landedEl.textContent = `Landed Cost: ₹${landedCostPerUnit.toFixed(2)}/unit`;

    if (profitEl) {
      profitEl.textContent = `₹${profitCash.toFixed(2)} (${profitPct.toFixed(2)}%)`;
      if (profitCash > 0) {
        profitEl.className = 'text-base font-bold text-emerald-400 font-mono mt-1';
      } else if (profitCash < 0) {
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
    const modal = document.getElementById('product-modal');
    const title = document.getElementById('product-modal-title');

    if (productId) {
      const p = this.products.find(item => item.id === productId);
      if (!p) return;
      if (title) title.textContent = 'Edit Product';

      document.getElementById('prod-modal-name').value = p.name || '';
      document.getElementById('prod-modal-sku').value = p.sku || '';
      document.getElementById('prod-modal-company').value = p.company_name || '';
      document.getElementById('prod-modal-chemical').value = p.chemical_name || '';
      document.getElementById('prod-modal-hsn').value = p.hsn_code || '';
      document.getElementById('prod-modal-mfg').value = p.mfg_date || '';
      document.getElementById('prod-modal-exp').value = p.exp_date || '';
      document.getElementById('prod-modal-unit').value = p.measurement_unit || 'PCS';
      document.getElementById('prod-modal-stock').value = p.stock !== undefined ? p.stock : '10';
      document.getElementById('prod-modal-purchase').value = API.toRupees(p.purchase_price);
      document.getElementById('prod-modal-mrp').value = API.toRupees(p.mrp);
      document.getElementById('prod-modal-selling').value = API.toRupees(p.selling_price);
      document.getElementById('prod-modal-gst').value = p.gst_rate !== undefined ? p.gst_rate : '5';
    } else {
      if (title) title.textContent = 'Add New Product';

      document.getElementById('prod-modal-name').value = '';
      document.getElementById('prod-modal-sku').value = '';
      document.getElementById('prod-modal-company').value = '';
      document.getElementById('prod-modal-chemical').value = '';
      document.getElementById('prod-modal-hsn').value = '';
      document.getElementById('prod-modal-mfg').value = '';
      document.getElementById('prod-modal-exp').value = '';
      document.getElementById('prod-modal-unit').value = 'PCS';
      document.getElementById('prod-modal-stock').value = '10';
      document.getElementById('prod-modal-purchase').value = '';
      document.getElementById('prod-modal-mrp').value = '';
      document.getElementById('prod-modal-selling').value = '';
      document.getElementById('prod-modal-gst').value = '5';

      this.generateSku();
    }

    // Trigger instant math calculation
    this.calculateLiveMath();

    if (modal) modal.classList.add('show');
    setTimeout(() => {
      const nameInput = document.getElementById('prod-modal-name');
      if (nameInput) nameInput.focus();
    }, 100);
  },

  closeProductModal() {
    const modal = document.getElementById('product-modal');
    if (modal) modal.classList.remove('show');
  },

  async saveProduct() {
    const name = document.getElementById('prod-modal-name').value.trim();
    const sku = document.getElementById('prod-modal-sku').value.trim();
    const company_name = document.getElementById('prod-modal-company').value.trim();
    const chemical_name = document.getElementById('prod-modal-chemical').value.trim();
    const hsn_code = document.getElementById('prod-modal-hsn').value.trim();
    const mfg_date = document.getElementById('prod-modal-mfg').value.trim();
    const exp_date = document.getElementById('prod-modal-exp').value.trim();
    const measurement_unit = document.getElementById('prod-modal-unit').value.trim();

    const stock = parseInt(document.getElementById('prod-modal-stock').value, 10) || 0;
    const purchase = API.toPaise(document.getElementById('prod-modal-purchase').value);
    const mrp = API.toPaise(document.getElementById('prod-modal-mrp').value);
    const selling = API.toPaise(document.getElementById('prod-modal-selling').value);
    const gst_rate = parseInt(document.getElementById('prod-modal-gst').value, 10) || 0;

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
      if (this.selectedProductId) {
        await API.updateProduct(this.selectedProductId, payload);
        POS.showToast('Product updated successfully!', 'success');
      } else {
        await API.createProduct(payload);
        POS.showToast('Product created successfully!', 'success');
      }
      this.closeProductModal();
      this.loadProducts();

      // Refresh Dashboard in background
      if (window.App) {
        window.App.refreshAllData();
      }
    } catch (err) {
      POS.showToast(err.message || 'Failed to save product', 'error');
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

  async deleteProduct(productId) {
    if (!confirm('Are you sure you want to delete this product?')) return;
    try {
      await API.deleteProduct(productId);
      POS.showToast('Product deleted', 'info');
      this.loadProducts();
    } catch (err) {
      POS.showToast(err.message || 'Failed to delete product', 'error');
    }
  }
};
