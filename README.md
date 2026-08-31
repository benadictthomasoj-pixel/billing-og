# Retail POS & Inventory Management System (Offline-First SQLite)

An offline-first Desktop Point of Sale (POS) and Inventory Management Application engineered for zero-latency retail store checkout counters with integrated Hardware Barcode Scanner support and an automated 5-Generation MLM Dividend Commission Engine.

---

## Key Features

1. **Offline-First Zero-Latency Architecture**:
   - Backed by local `better-sqlite3` database in WAL mode with ACID transaction guarantees.
   - 100% functional without an internet connection.

2. **Accurate Integer Arithmetic (Paise)**:
   - All prices, subtotals, GST amounts, discounts, net profits, and wallet balances are stored and calculated as **INTEGER (paise)** (1 INR = 100 paise) to eliminate floating-point rounding errors.

3. **5-Generation MLM Dividend Commission Engine**:
   - **Net Profit**: $\sum (\text{Selling Price} - \text{Purchase Price}) \times \text{Quantity}$
   - **Dividend Pool**: $\text{Net Profit} \times 0.35$ (35% of invoice net profit)
   - **Distribution Hierarchy**:
     - **Purchasing Customer (Self)**: 30% of pool
     - **Gen 1 (Direct Sponsor)**: 20% of pool
     - **Gen 2 Upline**: 20% of pool
     - **Gen 3 Upline**: 10% of pool
     - **Gen 4 Upline**: 10% of pool
     - **Gen 5 Upline**: 10% of pool
     - *Broken chain retention: If the sponsor chain stops before 5 levels, the company retains the undistributed percentage.*
   - Built-in circular sponsor loop prevention.

4. **Hardware Barcode Scanner Integration**:
   - Global keyboard wedge listener automatically captures high-speed barcode gun scans without requiring input focus and adds products directly to the POS cart.

5. **Thermal & A4 Invoice Printing**:
   - 80mm POS Thermal Receipt preview + Full A4 Tax Invoice layout with instant `window.print()` trigger.

---

## Quick Start Guide

### 1. Install Dependencies & Start Application
```bash
npm install
npm start
```

Open your browser and navigate to:
```
http://localhost:3000
```

### 2. Run Test Suite
```bash
npm test
```

---

## Database Architecture (`pos_store.db`)

- **`users`**: Customer & sponsor network directory (`id`, `name`, `mobile`, `sponsor_id`, `wallet_balance`).
- **`products`**: Inventory catalog (`id`, `name`, `sku`, `stock`, `purchase_price`, `mrp`, `selling_price`, `gst_rate`).
- **`invoices`**: Sales headers (`id`, `invoice_no`, `user_id`, `subtotal`, `gst_total`, `final_total`, `wallet_deducted`, `net_profit`, `dividend_pool`).
- **`invoice_items`**: Line items with individual GST and profit margins.
- **`commissions`**: Full audit log of MLM dividend credits per generation tier.

---

## POS Keyboard Shortcuts

| Shortcut | Action |
|---|---|
| `F2` | Focus Customer Mobile Search |
| `F9` | Trigger Checkout & Print Bill |
| `Enter` | Scan Barcode / Add to Cart |

# billing-.s
