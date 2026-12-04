# BILLING LOGICS / ONAM POS — API SPECIFICATION & ENDPOINT DOCUMENTATION

**Document ID:** `AUDIT-06-API`  
**Target Application:** ONAM (`retail-pos-inventory-system`)  
**Version:** `1.0.15`  
**Classification:** `[VERIFIED]` Complete REST API Contract Audit  

---

## 1. API Architecture Overview

The ONAM backend exposes an Express.js RESTful API serving JSON payloads. All endpoints are mounted symmetrically under two base URL paths for backward and forward compatibility:
1. `/api/*` (Standard API prefix)
2. `/api/v1/*` (Versioned API prefix)

### General Conventions
- **Request & Response Body:** `Content-Type: application/json`
- **Monetary Fields:** Expressed in **Integer Indian Paise** (e.g., ₹100.00 is `10000`).
- **Authentication:** Bearer token passed via `Authorization: Bearer <token>` header or `x-staff-token` header.
- **Role Hierarchy:** `ADMIN` (Rank 100) > `STORE_MANAGER` (Rank 50) > `CASHIER` (Rank 20) > `CUSTOMER` (Rank 5). `ADMIN` inherently satisfies all role requirements.

---

## 2. Authentication & Session Endpoints (`server/routes/auth.js`)

### 2.1 `POST /api/auth/staff-login`
- **Purpose:** Authenticate staff members (Cashier, Store Manager, Admin) via PIN or password and issue a cryptographically signed HMAC-SHA256 session token.
- **Auth Level:** Public (Guarded by IP rate-limiter: 50 attempts / 15 minutes).
- **Request Body:**
  ```json
  {
    "username": "cashier",        // Optional staff username (or "admin")
    "pin": "8492",                // Staff PIN or Admin password ("1976")
    "role": "CASHIER"             // Optional requested role ('CASHIER', 'STORE_MANAGER', 'ADMIN')
  }
  ```
- **Success Response (200 OK):**
  ```json
  {
    "success": true,
    "message": "Staff authentication successful.",
    "token": "eyJhbGciOi...",     // HMAC-SHA256 signed session token (12-hour validity)
    "staff": {
      "id": 2,
      "username": "cashier",
      "name": "Cashier Terminal",
      "role": "CASHIER",
      "must_change_pin": false
    }
  }
  ```
- **Error Responses:**
  - `400 Bad Request`: PIN or password missing.
  - `401 Unauthorized`: Invalid credentials.
  - `403 Forbidden`: Insecure PIN or requested role beyond credentials.
  - `429 Too Many Requests`: Account locked for 15 minutes due to 5 consecutive failed attempts.

### 2.2 `POST /api/auth/change-pin`
- **Purpose:** Change the caller's PIN or password.
- **Auth Level:** `CASHIER`, `STORE_MANAGER`, `ADMIN`.
- **Request Body:** `{ "current_pin": "8492", "new_pin": "9912" }`
- **Success Response (200 OK):** `{ "success": true, "message": "PIN updated successfully." }`

### 2.3 `GET /api/auth/me` or `/api/auth/session`
- **Purpose:** Validate current session token and return authenticated user payload.
- **Auth Level:** Authenticated Staff.
- **Success Response (200 OK):** `{ "success": true, "staff": { "userId": 1, "username": "admin", "role": "ADMIN" } }`

---

## 3. Billing & POS Endpoints (`server/routes/billing.js`)

### 3.1 `POST /api/billing/checkout`
- **Purpose:** Execute atomic retail checkout, validate stock, compute reverse inclusive GST, apply discounts, deduct inventory, generate invoice, record payment, and handle Khata credit.
- **Auth Level:** `CASHIER`, `STORE_MANAGER`, `ADMIN`.
- **Headers:** `Authorization: Bearer <token>`
- **Request Body:**
  ```json
  {
    "client_txn_id": "c7a8b92d-94db-4ea0-b45b-11df6d45913d", // Required UUID for idempotency
    "customer_id": 1,                                       // User ID (or customer_mobile)
    "customer_mobile": "9876543210",                         // Alternative customer identifier
    "supply_type": "INTRA_STATE",                           // 'INTRA_STATE' or 'INTER_STATE'
    "customer_state_code": "32",                            // State code (e.g. '32' for Kerala)
    "discount_amount": 50,                                  // Discount in Rupees (auto-converted to 5000 paise)
    "amount_paid": 500,                                     // Amount paid in Rupees (auto-converted to 50000 paise)
    "items": [
      {
        "product_id": 1,
        "quantity": 2,
        "selling_price": 27500                              // Optional override in paise (₹275.00)
      }
    ],
    "admin_override_token": "1976"                          // Required if overriding price below purchase_price
  }
  ```
- **Success Response (201 Created):**
  ```json
  {
    "success": true,
    "message": "Checkout completed successfully",
    "invoice": {
      "invoiceId": 105,
      "invoice_no": "INV-20261111-00105",
      "subtotal": 46610,                                    // Taxable subtotal in paise
      "gst_total": 8390,                                    // Total GST in paise
      "discount_amount": 5000,                              // Discount in paise
      "final_total": 50000,                                 // Net payable in paise
      "payment_status": "PAID",                             // 'PAID', 'PARTIAL', or 'UNPAID'
      "amount_paid": 50000,                                 // Paid in paise
      "balance_due": 0,                                     // Remaining Khata credit in paise
      "items": [ ... ]
    }
  }
  ```
- **Idempotent Retry Response (200 OK):**
  ```json
  {
    "success": true,
    "duplicate": true,
    "message": "Invoice was already processed previously (Idempotent response).",
    "invoice": { ... }
  }
  ```
- **Error Responses:**
  - `400 Bad Request`: Empty cart, invalid quantity, or missing customer.
  - `409 Conflict`: Checkout transaction already in progress.
  - `500 Internal Error`: Insufficient inventory stock.

### 3.2 `GET /api/billing/invoices`
- **Purpose:** List past sales invoices with pagination and search.
- **Auth Level:** `CASHIER`, `STORE_MANAGER`, `ADMIN`.
- **Query Params:** `page`, `limit`, `search`, `startDate`, `endDate`.

### 3.3 `GET /api/billing/invoices/:id`
- **Purpose:** Retrieve complete invoice details including line items and payment installments.
- **Auth Level:** `CASHIER`, `STORE_MANAGER`, `ADMIN`.

---

## 4. Products & Inventory Endpoints (`server/routes/products.js`)

### 4.1 `GET /api/products/search`
- **Purpose:** Fast real-time product search by SKU, barcode, name, company, or chemical name.
- **Auth Level:** `CASHIER`, `STORE_MANAGER`, `ADMIN`.
- **Query Params:** `q=rice`

### 4.2 `GET /api/products/`
- **Purpose:** Retrieve active product catalog with soft-deleted items excluded (`is_deleted IS NOT TRUE`).
- **Auth Level:** `CASHIER`, `STORE_MANAGER`, `ADMIN`.

### 4.3 `POST /api/products/`
- **Purpose:** Create a new inventory product with custom pack size, measurement unit, and prices.
- **Auth Level:** `CASHIER`, `STORE_MANAGER`, `ADMIN`.
- **Request Body:**
  ```json
  {
    "name": "Basmati Premium Rice",
    "sku": "8901234567890",
    "pack_size": 5.0,                                      // Fractional or large decimal supported
    "measurement_unit": "KG",                              // 'KG', 'PCS', 'L', etc.
    "purchase_price": 40000,                               // ₹400.00 in paise
    "mrp": 55000,                                          // ₹550.00 in paise
    "selling_price": 50000,                                // ₹500.00 in paise
    "stock": 50,
    "gst_rate": 5,                                         // 5%
    "gst_mode": "INCLUSIVE",                               // 'INCLUSIVE' or 'EXCLUSIVE'
    "hsn_code": "1006"
  }
  ```

### 4.4 `PUT /api/products/:id`
- **Purpose:** Update existing product parameters. Requires Admin role and Admin password verification.
- **Auth Level:** `ADMIN` or `STORE_MANAGER` (Cashiers blocked with `403 Forbidden`).
- **Headers / Body:** `admin_password: "1976"` (Mandatory password confirmation).
- **Audit:** Automatically logs stock deltas in `stock_movements` and changed fields in `product_audit_history`.

### 4.5 `DELETE /api/products/:id`
- **Purpose:** Soft-delete product (`is_deleted = TRUE`). Preserves all historical invoice foreign keys.
- **Auth Level:** `ADMIN` only.
- **Success Response (200 OK):**
  ```json
  {
    "success": true,
    "message": "Product deleted successfully",
    "undo_window_seconds": 60,
    "product": { "id": 12, "is_deleted": true }
  }
  ```

### 4.6 `POST /api/products/:id/restore`
- **Purpose:** Restore a soft-deleted product. Validates 60-second undo countdown unless `force: true` is provided.
- **Auth Level:** Authenticated Staff.

---

## 5. Customer & Khata Endpoints (`server/routes/customers.js`)

### 5.1 `GET /api/customers/khata-list`
- **Purpose:** Retrieve all customers having pending unpaid balances (`balance_due > 0`) sorted by debt descending.
- **Auth Level:** `CASHIER`, `STORE_MANAGER`, `ADMIN`.

### 5.2 `GET /api/customers/:id/unpaid-invoices`
- **Purpose:** Retrieve unpaid or partially paid invoices for a customer in chronological order.
- **Auth Level:** `CASHIER`, `STORE_MANAGER`, `ADMIN`.

### 5.3 `POST /api/customers/:id/pay-dues`
- **Purpose:** Collect pending Khata dues and distribute payment across historical unpaid bills using the **FIFO algorithm**.
- **Auth Level:** `CASHIER`, `STORE_MANAGER`, `ADMIN`.
- **Request Body:**
  ```json
  {
    "amount": 250,                                        // Amount in Rupees (auto-converted to 25000 paise)
    "payment_note": "Cash received from customer at counter",
    "client_txn_id": "d8b92d-94db-..."                     // Idempotency token
  }
  ```
- **Success Response (200 OK):**
  ```json
  {
    "success": true,
    "message": "Payment of ₹250.00 processed successfully across 2 bills",
    "amount_received_paise": 25000,
    "total_settled_paise": 25000,
    "remaining_debt_paise": 15000,
    "settled_invoices": [
      { "invoice_id": 101, "amount_settled_paise": 15000, "remaining_balance_paise": 0, "new_status": "PAID" },
      { "invoice_id": 104, "amount_settled_paise": 10000, "remaining_balance_paise": 15000, "new_status": "PARTIAL" }
    ]
  }
  ```

### 5.4 `GET /api/customers/:id/khata-risk`
- **Purpose:** Compute real-time default risk score and credit limit using the AI Khata Decision Tree classifier.
- **Auth Level:** `CASHIER`, `STORE_MANAGER`, `ADMIN`.

---

## 6. Cash Drawer & Closing Endpoints (`server/routes/cashClosing.js`)

### 6.1 `GET /api/cash-closing/today`
- **Purpose:** Calculate real-time physical cash summary for today's active shift.
- **Auth Level:** Authenticated Staff.
- **Response:**
  ```json
  {
    "closing_date": "2026-11-11",
    "opening_balance": 200000,                             // Opening float in paise (₹2,000.00)
    "cash_sales": 1850000,                                 // Cash sales in paise (₹18,500.00)
    "cash_payments_received": 25000,                       // Khata dues cash in paise (₹250.00)
    "cash_expenses_paid": 50000,                           // Cash expenses in paise (₹500.00)
    "other_cash_withdrawals": 0,
    "expected_closing_balance": 2025000,                   // Expected till cash (₹20,250.00)
    "status": "OPEN"
  }
  ```

### 6.2 `POST /api/cash-closing/open-shift`
- **Purpose:** Record opening cash float for a new cashier shift.
- **Auth Level:** `CASHIER`, `STORE_MANAGER`, `ADMIN`.
- **Request Body:** `{ "opening_balance_rupees": 2000, "notes": "Standard morning float" }`

### 6.3 `POST /api/cash-closing/close-shift`
- **Purpose:** Submit end-of-day counted cash, compute over/short discrepancy, record overnight withdrawal, and set tomorrow's opening float.
- **Auth Level:** `CASHIER`, `STORE_MANAGER`, `ADMIN`.
- **Request Body:**
  ```json
  {
    "actual_closing_balance_rupees": 20250,                // Counted cash: ₹20,250.00
    "overnight_cash_taken_out_rupees": 18250,              // Cash removed: ₹18,250.00
    "next_day_opening_balance_rupees": 2000,               // Handover float: ₹2,000.00
    "notes": "Shift balanced perfectly"
  }
  ```

---

## 7. Accounting & Cash-Book Endpoints (`server/routes/accounting.js`)

### 7.1 `GET /api/accounting/ledger`
- **Purpose:** Aggregate transactions across invoices, payments, expenses, stock, and adjustments to generate the Daily Cash-Book with running balances.
- **Auth Level:** `ADMIN` only (Cashiers blocked with `403 Forbidden`).
- **Query Params:** `period=today|month|year|custom`, `startDate`, `endDate`.

### 7.2 `POST /api/accounting/adjustments`
- **Purpose:** Create an immutable manual cash or bank adjustment.
- **Auth Level:** `ADMIN` only.
- **Request Body:**
  ```json
  {
    "entry_date": "2026-11-11",
    "entry_type": "INCOMING",                              // 'INCOMING' or 'OUTGOING'
    "category": "CASH_INFLOW",
    "amount": 500,                                         // Amount in Rupees (auto-converted to paise)
    "reference_no": "CHG-102",
    "description": "Cash added for coin change",
    "reason": "Owner supplied loose coins from bank"       // Mandatory audit reason
  }
  ```

### 7.3 `GET /api/accounting/drilldown`
- **Purpose:** Fetch detailed item-level drilldown for any ledger transaction row.
- **Auth Level:** `ADMIN` only.

---

## 8. Expense Management Endpoints (`server/routes/expenses.js`)

### 8.1 `GET /api/expenses/`
- **Purpose:** List expenses. Staff users only see their own submitted vouchers; Admins see all expenses.
- **Auth Level:** Authenticated Staff.

### 8.2 `POST /api/expenses/`
- **Purpose:** Submit an expense voucher.
- **Auth Level:** Authenticated Staff.
- **Request Body:**
  ```json
  {
    "category": "TEA_SNACKS",
    "description": "Evening tea for store staff",
    "amount": 80,                                          // Amount in Rupees
    "payment_mode": "CASH",                                // 'CASH' or 'UPI'
    "classification": "OPERATING_EXPENSE"                  // 'OPERATING_EXPENSE' or 'NON_OPERATING_OUTFLOW'
  }
  ```

### 8.3 `POST /api/expenses/:id/approve` and `POST /api/expenses/:id/reject`
- **Purpose:** Approve or reject a pending expense voucher.
- **Auth Level:** `ADMIN` only.

---

## 9. Reports & Analytics Endpoints (`server/routes/reports.js`)

| Method | Endpoint | Auth Level | Purpose |
| :--- | :--- | :---: | :--- |
| `GET` | `/api/reports/sales-summary` | Staff/Admin | Operational sales metrics (Gross sales, bill count) |
| `GET` | `/api/reports/sales-history` | Staff/Admin | Chronological sales transaction list |
| `GET` | `/api/reports/my-activity` | Cashier | Personal cashier accountability ledger |
| `GET` | `/api/reports/profit-loss` | **Admin Only** | Gross profit, Net operating profit, COGS, Margins |
| `GET` | `/api/reports/gst` | Staff/Admin | Indian GST summary (Taxable value, CGST, SGST, IGST) |
| `GET` | `/api/reports/dashboard` | Staff/Admin | Executive KPI cards and sales charts |

---

## 10. Backup & Disaster Recovery Endpoints (`server/routes/backups.js`)

| Method | Endpoint | Auth Level | Purpose |
| :--- | :--- | :---: | :--- |
| `POST` | `/api/backups/create-full` | Admin Only | Generate single-file `.onambackup` archive |
| `POST` | `/api/backups/validate` | Admin Only | Inspect `.onambackup` manifest & record counts |
| `POST` | `/api/backups/restore-full` | Admin Only | Execute pre-restore snapshot & atomic database restore |
| `GET` | `/api/backups/list-full` | Admin Only | List available local backup files |
| `GET` | `/api/backups/download/:filename`| Admin Only | Download portable backup file |

---

## 11. System Health & Diagnostics Endpoints (`server.js`)

- `GET /health` or `/api/v1/health`: Returns HTTP 200 OK with server uptime, PID, and database status.
- `GET /health/liveness`: Kubernetes/supervisor liveness probe.
- `GET /health/readiness`: Readiness probe confirming PostgreSQL pool connectivity.
- `GET /api/database/status`: Inspects local PostgreSQL connection, version, user, and schema table presence.
- `POST /api/database/reconnect`: Re-establishes connection pool without restarting the Node.js process.
- `POST /drain`: Graceful shutdown signal completing active financial checkouts before termination.
