# BILLING LOGICS / ONAM POS — END-TO-END USER WORKFLOWS & OPERATIONAL JOURNEYS

**Document ID:** `AUDIT-08-FLOW`  
**Target Application:** ONAM (`retail-pos-inventory-system`)  
**Version:** `1.0.15`  
**Classification:** `[VERIFIED]` Comprehensive Workflow & User Journey Audit  

---

## 1. Operational User Journeys Overview

This document specifies the 11 end-to-end operational workflows executed by retail cashiers, store managers, and administrators during daily store operation. Every workflow maps directly to audited UI elements, backend route handlers, and database mutations.

---

## 2. Workflow 1: Cashier Shift Opening Workflow

Executed every morning or at the start of a new cashier shift to establish the starting physical cash float.

```mermaid
sequenceDiagram
    autonumber
    actor Cashier
    participant UI as Desktop UI (#view-cash-closing)
    participant API as /api/cash-closing/open-shift
    participant DB as PostgreSQL (cash_closings)

    Cashier->>UI: Launches ONAM Desktop
    UI->>API: GET /api/cash-closing/shift-status
    API->>DB: Check Active Shift for Today
    alt Previous Shift Unclosed
        API-->>UI: status: 'PREVIOUS_UNCLOSED'
        UI->>Cashier: Displays #shift-previous-unclosed-modal
        Cashier->>UI: Confirms closing previous shift
    end
    UI->>Cashier: Opens #shift-opening-modal (Pre-populated from yesterday handover)
    Cashier->>UI: Counts physical cash in drawer, enters Float (e.g. ₹2,000)
    Cashier->>UI: Clicks "Open Register"
    UI->>API: POST /api/cash-closing/open-shift { opening_balance_rupees: 2000 }
    API->>DB: INSERT / UPDATE cash_closings (opening_balance: 200000, status: 'OPEN')
    API-->>UI: HTTP 200 OK (Shift Opened)
    UI->>Cashier: Topbar updates to [Shift: OPEN]. Navigates to POS Billing (F1).
```

---

## 3. Workflow 2: Standard Retail POS Checkout Workflow

Executed by cashiers for walk-in retail sales.

```mermaid
sequenceDiagram
    autonumber
    actor Cashier
    participant UI as POS Screen (#view-pos)
    participant Scanner as USB Barcode Scanner
    participant Route as POST /api/billing/checkout
    participant DB as PostgreSQL (invoices, products)
    participant Printer as Thermal Receipt Printer

    Cashier->>Scanner: Scans product barcode
    Scanner->>UI: Rapid HID keypress + Enter (sku: 8901234567890)
    UI->>UI: Fetches product, validates stock, adds to Cart
    Cashier->>UI: Enters Customer Mobile (e.g. 9876543210)
    opt Flexible Price Override
        Cashier->>UI: Clicks "Override Price" (e.g. ₹280 -> ₹270)
        UI->>UI: Checks if ₹270 >= purchase_price. Allowed for Cashier.
    end
    opt Apply Discount
        Cashier->>UI: Enters Discount (e.g. ₹20.00)
    end
    Cashier->>UI: Presses F9 or clicks "Complete Checkout"
    UI->>UI: Generates UUID client_txn_id
    UI->>Route: POST /api/billing/checkout (Payload + client_txn_id)
    Route->>DB: BEGIN Transaction
    Route->>DB: Lock & Validate Stock (SELECT * FROM products WHERE id = ANY)
    Route->>DB: Deduct Stock (UPDATE products SET stock = stock - qty)
    Route->>DB: Insert Invoice (INSERT INTO invoices)
    Route->>DB: Insert Items (INSERT INTO invoice_items)
    Route->>DB: Insert Payment (INSERT INTO invoice_payments)
    Route->>DB: COMMIT Transaction
    Route-->>UI: HTTP 201 Created (Invoice details)
    UI->>Printer: Sends formatted Thermal Receipt (58mm/80mm)
    UI->>UI: Clears cart, resets focus to Barcode Input for next customer
```

---

## 4. Workflow 3: Khata Credit Billing & Dues Collection (FIFO Settlement)

Manages transactions where customers pay partially or take goods on credit (Khata), followed by subsequent dues repayment.

```mermaid
sequenceDiagram
    autonumber
    actor Cashier
    actor Customer
    participant UI as Desktop UI (#view-khata)
    participant API as /api/customers/:id/pay-dues
    participant DB as PostgreSQL (invoices, invoice_payments)

    Note over Cashier,DB: Phase A: Customer takes ₹500 goods, pays ₹200 cash, ₹300 credit
    Cashier->>UI: Creates checkout for ₹500, enters amount_paid = 200
    UI->>API: POST /api/billing/checkout { amount_paid: 200 }
    API->>DB: Invoices: final_total=50000, amount_paid=20000, balance_due=30000, status='PARTIAL'
    DB-->>UI: Invoice Created. Customer Khata balance increases by ₹300.00.

    Note over Cashier,DB: Phase B: Customer returns next week to pay ₹400 toward past debt
    Customer->>Cashier: Hands over ₹400 cash
    Cashier->>UI: Navigates to Khata View (#view-khata) -> Selects Customer
    UI->>Cashier: Shows total debt: ₹450 (Bill 1: ₹300, Bill 2: ₹150)
    Cashier->>UI: Clicks "Collect Dues" -> Enters ₹400 -> Submits
    UI->>API: POST /api/customers/:id/pay-dues { amount: 400, client_txn_id: ... }
    API->>DB: BEGIN
    API->>DB: Query Unpaid Invoices ORDER BY id ASC (Bill 1, then Bill 2)
    API->>DB: Bill 1: Allocates ₹300 -> balance_due=0, status='PAID'
    API->>DB: Bill 2: Allocates remaining ₹100 -> balance_due=50, status='PARTIAL'
    API->>DB: Insert 2 rows in invoice_payments linking specific bill IDs
    API->>DB: COMMIT
    API-->>UI: Returns settlement summary across 2 bills
    UI->>Cashier: Displays updated outstanding debt: ₹50.00. Prints payment voucher.
```

---

## 5. Workflow 4: Admin Inventory Creation & Custom Pack Variant Workflow

Store Administrator adds a new multi-pack product to the store inventory.

1. **Access:** Administrator enters ONAM Admin portal (entering password `1976`).
2. **Navigation:** Switches to Inventory tab (`#view-inventory`) and clicks `+ Add Product`.
3. **Form Entry:**
   - Name: *"Organic Mustard Oil"*
   - Barcode / SKU: `8904455667788`
   - Category: *"Oils & Ghee"*
   - Pack Size: `0.5` (Supports arbitrary fractional numbers)
   - Measurement Unit: `L` (or custom `BOTTLE`)
   - Purchase Price: `₹90.00` (`9000` paise)
   - MRP: `₹140.00` (`14000` paise)
   - Selling Price: `₹125.00` (`12500` paise)
   - Stock: `48`
   - GST Rate: `5%`
   - GST Mode: `INCLUSIVE`
4. **Variant Resolution:** When a 1L variant is created with the same name, POS billing displays:
   - *"Organic Mustard Oil - 0.5 L"*
   - *"Organic Mustard Oil - 1 L"*
5. **Persistence:** Submitted via `POST /api/products/` and stored in PostgreSQL `products` table.

---

## 6. Workflow 5: Admin Inventory Editing & Secure Password Confirmation

Guards existing inventory against accidental or unauthorized modifications.

1. **Trigger:** Administrator clicks the `Edit` pencil button on an existing product in `#view-inventory`.
2. **Field Modifications:** Administrator updates Selling Price from ₹125 to ₹130 and adds 12 units to stock.
3. **Password Prompt:** When clicking *"Save Changes"*, the system does not submit immediately. It renders `#admin-confirm-edit-modal` requesting the Admin password.
4. **Submission:** Administrator enters `1976`. The frontend attaches `admin_password: "1976"` to `PUT /api/products/:id`.
5. **Backend Verification:**
   - `server/routes/products.js` executes constant-time verification of the password.
   - Computes stock delta ($+12$) and automatically logs an `ADMIN_EDIT_ADD` entry in `stock_movements`.
   - Records previous values vs new values in `product_audit_history`.
   - Updates PostgreSQL `products` record and returns `HTTP 200 OK`.

---

## 7. Workflow 6: Product Soft-Deletion & 60-Second Undo Recovery

Safely deactivates inventory items while preserving historical reporting integrity.

1. **Deletion Trigger:** Administrator clicks `Delete` on an item.
2. **Soft Deletion:** Frontend calls `DELETE /api/products/:id`. Backend updates `is_deleted = TRUE` and `deleted_at = NOW()`.
3. **Integrity Retention:** Zero rows are removed from `products` or `invoice_items`. Historical bills continue to display the product name and SKU.
4. **Floating Undo Toast:** A floating toast banner appears at the bottom of the screen:  
   *"Product deleted. Click to Undo (59s remaining)"*.
5. **Restoration:**
   - If the user clicks *"Undo"*, frontend calls `POST /api/products/:id/restore`.
   - Backend verifies that elapsed time $\le 60$ seconds and that the SKU has not been reassigned.
   - Clears `is_deleted = FALSE` and restores the product to the active inventory view immediately.

---

## 8. Workflow 7: Staff Expense Submission & Admin Approval Workflow

Enables staff to log store expenses with strict financial oversight.

1. **Staff Submission:** Cashier opens `#expense-modal` (F4).
   - Category: *"Store Supplies"*
   - Description: *"Thermal printer paper rolls"*
   - Amount: `₹350.00`
   - Payment Mode: `CASH` (paid directly from drawer)
   - Classification: `OPERATING_EXPENSE`
2. **Pending Voucher:** Stored in `expenses` with `status = 'PENDING'`. Staff view shows the voucher awaiting approval.
3. **Admin Review:** Administrator enters Admin portal -> `view-expenses`.
4. **Approval Action:** Administrator clicks `Approve` (`POST /api/expenses/:id/approve`).
5. **Financial Impact:**
   - Voucher status transitions to `APPROVED`.
   - Approved operating expenses automatically subtract from Gross Profit on the Profit & Loss statement.
   - Cash expenses automatically subtract from expected drawer cash during Cash Closing.

---

## 9. Workflow 8: Daily Cash Drawer Closing & Overnight Cash Handover

Executed at store closing to balance the physical till and prepare the drawer float for tomorrow.

```mermaid
sequenceDiagram
    autonumber
    actor Cashier
    actor Owner
    participant UI as Desktop UI (#view-cash-closing)
    participant API as /api/cash-closing/close-shift
    participant DB as PostgreSQL (cash_closings)

    Cashier->>UI: Navigates to Cash Closing (F6)
    UI->>UI: Fetches real-time summary: Opening Float (₹2,000) + Cash Sales (₹24,500) - Cash Exp (₹350)
    UI->>Cashier: Displays Expected Closing Cash: ₹26,150.00
    Cashier->>Cashier: Counts physical cash bills & coins in the drawer -> Exactly ₹26,150
    Cashier->>UI: Enters Counted Cash: ₹26,150.00
    UI->>Cashier: Discrepancy: ₹0.00 (BALANCED - Green Badge)
    Owner->>UI: Enters Overnight Cash Taken Out: ₹24,150.00 (Deposited to Bank/Safe)
    UI->>UI: Computes Next Day Opening Float: ₹26,150 - ₹24,150 = ₹2,000.00
    Cashier->>UI: Clicks "Submit Final Shift Closing"
    UI->>API: POST /api/cash-closing/close-shift
    API->>DB: Record closed_at, actual_closing, discrepancy, overnight_taken_out, next_day_opening
    API-->>UI: HTTP 200 OK (Shift Closed)
    UI->>UI: Prints Daily Closing Reconciliation Summary Slip
    UI->>UI: Locks shift. Next morning will automatically inherit ₹2,000 starting float.
```

---

## 10. Workflow 9: Manual Accounting Adjustment & Cash-Book Reconciliation

Enables store owners to maintain an accurate general ledger with mandatory audit justifications.

1. **Trigger:** Store owner deposits cash into the till or corrects an unexplained balance difference in `#view-accounting`.
2. **Modal Entry:** Owner opens `#acc-adjustment-modal`.
   - Date: `2026-11-11`
   - Entry Type: `INCOMING` (Credit) or `OUTGOING` (Debit)
   - Category: `CASH_INFLOW`
   - Amount: `₹1,000.00`
   - Reference No: `DEP-401`
   - Description: *"Extra cash added for weekend coin change"*
   - **Reason (Mandatory):** *"Bank withdrawal by owner for cash drawer change"*
3. **Validation:** Backend strictly verifies that `reason` is non-empty.
4. **Ledger Update:**
   - Stored in `accounting_adjustments` table.
   - The Daily Cash-Book automatically recalculates running cash balances row-by-row.

---

## 11. Workflow 10: Complete System Backup & Disaster Recovery Workflow

Ensures 100% zero business data loss through portable `.onambackup` archives.

1. **Backup Creation:**
   - Admin navigates to Settings -> Backup & Restore -> Clicks *"Create Full Backup Now"*.
   - Backend (`POST /api/backups/create-full`) extracts all 14 tables in dependency order, compresses with GZIP, embeds an SHA-256 integrity manifest, and writes `backup_ONAM_<timestamp>.onambackup`.
2. **Disaster Recovery Restore:**
   - Store computer suffers corruption or application is reinstalled on a new Windows machine.
   - Admin uploads/selects `.onambackup` file via `#full-backup-restore-modal`.
   - **Step 1 (Validate):** Backend verifies magic header `ONAMBKP1`, validates SHA-256 manifest, and displays table record counts to the user.
   - **Step 2 (Safety Snapshot):** Backend automatically dumps the current database state before modifying anything.
   - **Step 3 (Atomic Restore):** Truncates tables and restores records in reverse-dependency order within an ACID transaction.
   - If any error occurs, the pre-restore safety snapshot is automatically restored.
