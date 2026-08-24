/**
 * Inventory & Stock Management Logic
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
      p.name.toLowerCase().includes(q) || p.sku.toLowerCase().includes(q)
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

      return `
        <tr>
          <td style="color: #64748b; font-size: 11px;">${idx + 1}</td>
          <td>
            <div style="font-weight: 600; color: #fff;">${p.name}</div>
            <small style="color: #94a3b8; font-size: 11px;">ID: #${p.id}</small>
          </td>
          <td>
            <span class="badge-offline" style="background: rgba(255,255,255,0.05); color: #cbd5e1; border-color: rgba(255,255,255,0.1); font-family: monospace;">
              <i class="fa-solid fa-barcode"></i> ${p.sku}
            </span>
          </td>
          <td>
            <div style="display: flex; align-items: center; gap: 8px;">
              <span class="mono font-bold" style="color: ${stockColor}; font-size: 1rem;">${p.stock}</span>
              <button class="btn btn-secondary" style="padding: 2px 6px; font-size: 10px;" onclick="Inventory.openStockModal(${p.id}, '${p.name.replace(/'/g, "\\'")}', ${p.stock})" title="Quick Stock Adjustment">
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
              <button class="btn btn-secondary" style="padding: 6px 10px; font-size: 11px;" onclick="Inventory.openProductModal(${p.id})">
                <i class="fa-solid fa-pen-to-square"></i>
              </button>
              <button class="btn btn-danger" style="padding: 6px 10px; font-size: 11px;" onclick="Inventory.deleteProduct(${p.id})">
                <i class="fa-solid fa-trash"></i>
              </button>
            </div>
          </td>
        </tr>
      `;
    }).join('');
  },

  openProductModal(productId = null) {
    this.selectedProductId = productId;
    const modal = document.getElementById('product-modal');
    const title = document.getElementById('product-modal-title');

    if (productId) {
      const p = this.products.find(item => item.id === productId);
      if (!p) return;
      if (title) title.textContent = 'Edit Product';
      document.getElementById('prod-modal-name').value = p.name;
      document.getElementById('prod-modal-sku').value = p.sku;
      document.getElementById('prod-modal-stock').value = p.stock;
      document.getElementById('prod-modal-purchase').value = API.toRupees(p.purchase_price);
      document.getElementById('prod-modal-mrp').value = API.toRupees(p.mrp);
      document.getElementById('prod-modal-selling').value = API.toRupees(p.selling_price);
      document.getElementById('prod-modal-gst').value = p.gst_rate;
    } else {
      if (title) title.textContent = 'Add New Product';
      document.getElementById('prod-modal-name').value = '';
      document.getElementById('prod-modal-sku').value = '';
      document.getElementById('prod-modal-stock').value = '10';
      document.getElementById('prod-modal-purchase').value = '';
      document.getElementById('prod-modal-mrp').value = '';
      document.getElementById('prod-modal-selling').value = '';
      document.getElementById('prod-modal-gst').value = '18';
    }

    if (modal) modal.classList.add('show');
  },

  closeProductModal() {
    const modal = document.getElementById('product-modal');
    if (modal) modal.classList.remove('show');
  },

  async saveProduct() {
    const name = document.getElementById('prod-modal-name').value.trim();
    const sku = document.getElementById('prod-modal-sku').value.trim();
    const stock = parseInt(document.getElementById('prod-modal-stock').value, 10) || 0;
    const purchase = API.toPaise(document.getElementById('prod-modal-purchase').value);
    const mrp = API.toPaise(document.getElementById('prod-modal-mrp').value);
    const selling = API.toPaise(document.getElementById('prod-modal-selling').value);
    const gst_rate = parseInt(document.getElementById('prod-modal-gst').value, 10) || 0;

    if (!name || !sku) {
      POS.showToast('Name and Barcode/SKU are required', 'error');
      return;
    }

    if (selling <= 0) {
      POS.showToast('Selling Price must be greater than 0', 'error');
      return;
    }

    const payload = {
      name,
      sku,
      stock,
      purchase_price: purchase,
      mrp: mrp || selling,
      selling_price: selling,
      gst_rate
    };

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
    } catch (err) {
      POS.showToast(err.message || 'Failed to save product', 'error');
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
