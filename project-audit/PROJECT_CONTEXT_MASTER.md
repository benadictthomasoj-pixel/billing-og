# BILLING LOGICS / ONAM POS — PROJECT CONTEXT MASTER & ARCHITECTURAL SOURCE OF TRUTH

**Document ID:** `AUDIT-17-MASTER`  
**Target Application:** ONAM (`retail-pos-inventory-system`)  
**Version:** `1.0.15`  
**Scope:** Canonical Reference for Human Engineers & Autonomous AI Coding Agents  
**Classification:** `[VERIFIED]` Definitive System Architecture & Technical Master Document  

---

## 1. System Identity & Architectural Overview

- **Application Name:** ONAM
- **Package Identifier:** `retail-pos-inventory-system`
- **Production Version:** `1.0.15`
- **Target OS:** Windows 10 & 11 (64-bit Architecture)
- **Deployment Model:** Standalone Desktop Application with Local Embedded Services
- **Desktop Shell:** Electron v44.4.3 (`electron/main.js`)
- **Backend Server:** Node.js v18+ / Express v4.21.2 (`server.js` on `127.0.0.1:3000`)
- **Primary Database:** PostgreSQL 16.x (`127.0.0.1:5432/onam_pos`)
- **Frontend Framework:** Vanilla HTML5 / CSS3 (Tailwind CSS + `public/css/pos.css`) / ES6+ JavaScript
- **Test Baseline:** 229 Automated Regression Tests across 36 Test Suites (100% Pass Rate)

---

## 2. Non-Negotiable Architectural Invariants

Every modification, extension, or future rewrite must strictly preserve these six foundational rules:

1. **Integer-Paise Monetary Precision:**
   All monetary fields (`purchase_price`, `selling_price`, `mrp`, `subtotal`, `gst_total`, `final_total`, `amount_paid`, `balance_due`, `amount_paise`) are stored as 64-bit integers (`BIGINT` / `INTEGER`) representing values in Indian paise ($₹1 = 100 \text{ paise}$). Never use floating-point numbers for currency calculations or database storage.
2. **ACID Transaction Isolation:**
   Checkouts (`POST /api/billing/checkout`) and Dues Collections (`POST /api/customers/:id/pay-dues`) must execute inside explicit PostgreSQL transactions (`BEGIN ... COMMIT / ROLLBACK`). Stock deductions, invoices, invoice line items, and payment installments must succeed or fail as an indivisible unit.
3. **Idempotency via `client_txn_id`:**
   All financial mutations must accept a unique client-generated UUID token (`client_txn_id`). The backend verifies this key in `invoices` and `invoice_payments` before executing transactions. If a transaction was already committed, the backend returns the existing invoice without deducting inventory a second time.
4. **Dual Workspace Financial Privacy:**
   The application strictly separates **ONAM Admin** from **ONAM Staff**:
   - **Staff Workspace:** Permitted to access POS Billing, Customer Khata, Shift Opening/Closing, and Read-Only Inventory. Cost prices (`purchase_price`), gross margins, net operating profit, and expense approval controls are strictly omitted or blocked with `HTTP 403 Forbidden`.
   - **Admin Workspace:** Holds full administrative oversight (Profit & Loss, Accounting Cash-Book, Staff Management, Settings, Inventory Editing). The POS Billing view is hidden to prevent accidental cashier operations under elevated credentials.
5. **Non-Destructive Soft Deletion:**
   Products must **never** be hard-deleted from the database (`DELETE FROM products` is prohibited). Deletion sets `is_deleted = TRUE` and `deleted_at = NOW()`, ensuring all historical `invoice_items` foreign keys remain intact. Deletions support a 60-second in-memory / database undo recovery window.
6. **FIFO Customer Debt Settlement:**
   Customer dues payments are allocated across unpaid invoices in strict chronological order (`ORDER BY id ASC`). Overpayments exceeding total outstanding customer debt are rejected.

---

## 3. Key File Inventory & Architectural Map

| Component / Layer | Primary File Path | Key Responsibilities |
| :--- | :--- | :--- |
| **Desktop Shell** | `electron/main.js` | Single-instance lock, child process supervisor, native window |
| **IPC Bridge** | `electron/preload.js` | Context-isolated IPC bridge between Electron and frontend |
| **Server Entry** | `server.js` | Express app configuration, 16 route mounts, health probes |
| **Database Pool** | `server/db.js` | PostgreSQL connection pool, SSL negotiation, schema checks |
| **Data Paths** | `server/dataPath.js` | Resolves `%APPDATA%\ONAM` and manages environment files |
| **Auth Middleware** | `server/middleware/auth.js` | HMAC-SHA256 session token generation, verification, and RBAC |
| **Feature Flags** | `server/featureFlags.js` | Centralized runtime controls for MLM and Network features |
| **Financial Mutex**| `server/financialCoordinator.js` | Cross-process mutex locking for financial transactions |
| **Billing Route** | `server/routes/billing.js` | Retail checkout, reverse inclusive GST, inventory deduction |
| **Products Route** | `server/routes/products.js` | Product catalog, custom pack sizes, variants, soft-delete |
| **Customers Route**| `server/routes/customers.js` | Customer ledger, Khata dues, FIFO repayment, AI risk scoring |
| **Cash Closing** | `server/routes/cashClosing.js`| Shift open/close, expected cash, discrepancy, float handover |
| **Accounting** | `server/routes/accounting.js` | Daily cash-book, running balances, manual adjustments |
| **Profit & Loss** | `server/services/profitCalculationService.js`| Gross sales, Net sales, COGS, Gross profit, Net profit |
| **Backup Engine** | `server/services/backupRestoreEngine.js`| Single-file `.onambackup` archive creation and atomic restore |
| **SPA Layout** | `public/index.html` | Single-page HTML containing all 16 views and 20 modals |
| **Workspace UI** | `public/js/workspaceSwitcher.js` | Top-Right profile dropdown and Admin password auth modal |
| **POS Controller** | `public/js/pos.js` | Active billing screen, cart math, customer mobile, checkout |
| **Receipt Engine** | `public/js/receipt.js` | Thermal (58/80mm) and A4 print generator |

---

## 4. PostgreSQL Relational Schema Quick Reference (14 Tables)

```
1. users                  (id, name, mobile, sponsor_id, wallet_balance)
2. products               (id, name, sku, category, pack_size, measurement_unit, purchase_price, mrp, selling_price, stock, gst_rate, gst_mode, is_deleted, deleted_at)
3. invoices               (id, invoice_no, user_id, subtotal, gst_total, discount_amount, final_total, amount_paid, balance_due, payment_status, client_txn_id, place_of_supply, cgst_total, sgst_total, igst_total)
4. invoice_items          (id, invoice_id, product_id, product_name, sku, quantity, purchase_price, selling_price, item_subtotal, item_gst, item_total, cgst, sgst, igst, is_price_overridden)
5. invoice_payments       (id, invoice_id, user_id, amount_received, payment_note, payment_date)
6. cash_closings          (id, closing_date, opening_balance, cash_sales, cash_payments_received, cash_expenses_paid, expected_closing_balance, actual_closing_balance, discrepancy, overnight_cash_taken_out_paise, next_day_opening_balance, status)
7. expenses               (id, expense_uid, date_time, category, description, amount_paise, payment_mode, classification, status, created_by_name)
8. accounting_adjustments (id, adjustment_uid, entry_date, entry_type, category, amount_paise, reference_no, description, reason, created_by_name)
9. stock_movements        (id, product_id, product_name, movement_type, quantity_changed, previous_stock, new_stock, purchase_price)
10. staff_users           (id, username, name, role, pin_hash, salt, must_change_pin, is_active)
11. product_audit_history (id, product_id, admin_username, changed_fields, previous_values, new_values, modified_at)
12. commissions           (id, invoice_id, user_id, generation_level, percentage, amount) [Flagged]
13. payouts               (id, user_id, amount, status, requested_at) [Flagged]
14. _schema_migrations    (version, name, applied_at)
```

---

## 5. Critical Financial Formulas Quick Reference

1. **Reverse Inclusive GST (Shelf Price includes GST):**
   $$\text{LineTotal} = \text{SellingPrice} \times \text{Quantity}$$
   $$\text{TaxableValue} = \text{Round}\left(\frac{\text{LineTotal}}{1 + \frac{\text{GstRate}}{100}}\right)$$
   $$\text{GstAmount} = \text{LineTotal} - \text{TaxableValue}$$

2. **Tax Split (Place of Supply):**
   - **Inter-State:** $\text{IGST} = \text{GstAmount},\quad \text{CGST} = 0,\quad \text{SGST} = 0$
   - **Intra-State:** $\text{CGST} = \lfloor \text{GstAmount} / 2 \rfloor,\quad \text{SGST} = \text{GstAmount} - \text{CGST}$

3. **Net Sales & Gross Profit (Standard Accounting):**
   $$\text{NetSales} = \max\left(0, \sum \text{subtotal} - \sum \text{discount\_amount}\right)$$
   $$\text{COGS} = \sum (\text{purchase\_price} \times \text{quantity})$$
   $$\text{GrossProfit} = \text{NetSales} - \text{COGS}$$
   $$\text{NetOperatingProfit} = \text{GrossProfit} - \text{ApprovedOperatingExpenses}$$

4. **Cash Closing Expected Cash Equation:**
   $$\text{ExpectedCash} = \text{OpeningFloat} + \text{CashSales} + \text{KhataCashReceived} - \text{CashRefunds} - \text{CashExpenses} - \text{CashWithdrawals}$$
   $$\text{Discrepancy} = \text{CountedPhysicalCash} - \text{ExpectedCash}$$
   $$\text{NextDayOpeningFloat} = \text{CountedPhysicalCash} - \text{OvernightCashTakenOut}$$

5. **Cash-Book Running Balance Equation:**
   $$\text{RunningBalance}_i = \text{RunningBalance}_{i-1} + \text{CashReceived}_i - \text{ExpensesPaid}_i$$

---

## 6. Automated Testing & Verification Command

To run the complete 229-test regression suite across all 36 test files:
```bash
npm test
```
*(All 229 tests must pass with 0 failures before any release or build artifact is compiled).*

---

## 7. Migration Blueprint to Angular 18+ and C# ASP.NET Core 9

- **Database:** Retain PostgreSQL 16 schema 100%. Scaffold EF Core entities using `dotnet ef dbcontext scaffold`.
- **Backend:** ASP.NET Core 9 Web API controllers mapped 1:1 to Express route modules. Re-implement business logic services with C# interfaces (`IBillingService`, `ICashClosingService`, `IAccountingService`).
- **Frontend:** Angular 18+ with Standalone Components and Signals-based reactive state stores. Feature modules map directly to existing SPA view tabs.
- **Desktop Shell:** Replace Electron with a native WPF / Blazor Hybrid application hosting Microsoft WebView2 or Photino.NET.
