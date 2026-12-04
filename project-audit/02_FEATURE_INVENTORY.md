# BILLING LOGICS / ONAM POS — FEATURE INVENTORY & FUNCTIONAL AUDIT

**Document ID:** `AUDIT-02-FEAT`  
**Target Application:** ONAM (`retail-pos-inventory-system`)  
**Version:** `1.0.15`  
**Classification:** `[VERIFIED]` Comprehensive Codebase Feature Catalog  

---

## 1. Feature Catalog Overview

The ONAM application delivers an integrated suite of point-of-sale, inventory control, credit management, accounting, and system administration capabilities. Every feature has been inspected at both the frontend UI boundary and the backend API / database layer.

Features are classified into four operational states:
- `[FUNCTIONAL]`: Fully implemented, active, integrated, and verified by passing automated regression tests.
- `[PARTIAL]`: Implemented in the backend and database, but UI is rudimentary or requires minor completion.
- `[FLAGGED]`: Fully implemented, but gated behind centralized runtime feature flags (`server/featureFlags.js`) and disabled by default in standard retail mode.
- `[LEGACY]`: Code retained for backward-compatibility with prior versions (e.g., Supabase adapter, SQLite fallback, OTP).

---

## 2. Detailed Subsystem Feature Inventory

### 2.1 Subsystem 1: Billing & POS (Point of Sale)

| Feature ID | Feature Name | Status | UI Component / View ID | Backend Route / Line | Database Table(s) | Automated Test Coverage |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| `FEAT-POS-01` | **Live Product Search** | `FUNCTIONAL` | `#pos-search-input` in `view-pos` | `GET /api/products/search` (Line 17) | `products` | `checkoutRegressionTest.js` |
| `FEAT-POS-02` | **Barcode Scanning (HID)** | `FUNCTIONAL` | `public/js/barcode.js`, `#pos-barcode-input` | `GET /api/products/sku/:sku` (Line 83) | `products` | `windowsPlatformTest.js` |
| `FEAT-POS-03` | **Cart Management & Stock Checks** | `FUNCTIONAL` | `#pos-cart-items` in `view-pos` | Client-side validation in `pos.js` | N/A (DOM state) | `checkoutRegressionTest.js` |
| `FEAT-POS-04` | **Flexible Selling Price Override** | `FUNCTIONAL` | `pos.js:openPriceOverrideModal()` | `POST /api/billing/checkout` (Lines 318-343) | `invoice_items` | `checkoutRegressionTest.js` |
| `FEAT-POS-05` | **Below-Cost Price Override Guard** | `FUNCTIONAL` | `pos.js` Admin password prompt | `POST /api/billing/checkout` (Lines 327-336) | `invoice_items` | `adminSecurityAndInventoryEditingTest.js` |
| `FEAT-POS-06` | **Inclusive Reverse GST Calculation** | `FUNCTIONAL` | `pos.js:calculateCartTotals()` | `POST /api/billing/checkout` (Lines 353-358) | `invoices`, `invoice_items` | `inventoryPricingAndInclusiveGstTest.js` |
| `FEAT-POS-07` | **Exclusive GST Calculation** | `FUNCTIONAL` | `pos.js:calculateCartTotals()` | `POST /api/billing/checkout` (Lines 359-363) | `invoices`, `invoice_items` | `inventoryPricingAndInclusiveGstTest.js` |
| `FEAT-POS-08` | **Place of Supply Tax Split (CGST/SGST/IGST)** | `FUNCTIONAL` | `pos.js`, Receipt modal | `POST /api/billing/checkout` (Lines 282-300, 365-375) | `invoices`, `invoice_items` | `billDesignRegressionTest.js` |
| `FEAT-POS-09` | **Invoice-Level Discount** | `FUNCTIONAL` | `#pos-discount-input` | `POST /api/billing/checkout` (Lines 414-416) | `invoices` | `discountTest.js` |
| `FEAT-POS-10` | **Split / Partial / Khata Payment** | `FUNCTIONAL` | `#pos-paid-amount-input`, `#pos-khata-toggle` | `POST /api/billing/checkout` (Lines 419-430) | `invoices`, `invoice_payments` | `khataTest.js` |
| `FEAT-POS-11` | **Atomic Inventory Deduction** | `FUNCTIONAL` | Automated on checkout | `POST /api/billing/checkout` (Lines 450-455) | `products` | `checkoutRegressionTest.js` |
| `FEAT-POS-12` | **Idempotent Checkout Handling** | `FUNCTIONAL` | Generated UUID `client_txn_id` | `POST /api/billing/checkout` (Lines 192-235) | `invoices`, `invoice_payments` | `checkoutAuditFailureInjectionTest.js` |
| `FEAT-POS-13` | **Thermal Receipt Printing (58/80mm)** | `FUNCTIONAL` | `#receipt-modal`, `public/js/receipt.js` | `GET /api/setup/bill-design` | `config.json` | `billDesignRegressionTest.js` |
| `FEAT-POS-14` | **A4 Tax Invoice Printing** | `FUNCTIONAL` | `#receipt-modal`, `public/js/receipt.js` | `GET /api/setup/bill-design` | `config.json` | `billDesignRegressionTest.js` |

---

### 2.2 Subsystem 2: Inventory & Product Catalog Management

| Feature ID | Feature Name | Status | UI Component / View ID | Backend Route / Line | Database Table(s) | Automated Test Coverage |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| `FEAT-INV-01` | **Product Catalog List** | `FUNCTIONAL` | `#inventory-table` in `view-inventory` | `GET /api/products/` (Line 50) | `products` | `inventoryTest.js` |
| `FEAT-INV-02` | **Add New Product** | `FUNCTIONAL` | `#product-modal`, `inventory.js` | `POST /api/products/` (Line 121) | `products` | `inventoryTest.js` |
| `FEAT-INV-03` | **Custom Quantity & Measurement Units** | `FUNCTIONAL` | `#prod-modal-pack-size`, `#prod-modal-unit` | `POST /api/products/` (Lines 158-180) | `products` | `customQuantityVariantsAndUndoTest.js` |
| `FEAT-INV-04` | **Product Variants (Same Name, Diff Pack)** | `FUNCTIONAL` | `inventory.js:renderProducts()` | `PUT /api/products/:id` (Lines 385-392) | `products` | `customQuantityVariantsAndUndoTest.js` |
| `FEAT-INV-05` | **Admin Inventory Editing** | `FUNCTIONAL` | `#admin-confirm-edit-modal` | `PUT /api/products/:id` (Lines 251-496) | `products` | `adminSecurityAndInventoryEditingTest.js` |
| `FEAT-INV-06` | **Mandatory Admin Password for Edits** | `FUNCTIONAL` | `#admin-confirm-edit-password` | `PUT /api/products/:id` (Lines 267-285) | Memory/Store verification | `adminSecurityAndInventoryEditingTest.js` |
| `FEAT-INV-07` | **Stock Movement Audit Logging** | `FUNCTIONAL` | View in product history | `server/services/stockMovementService.js` | `stock_movements` | `adminSecurityAndInventoryEditingTest.js` |
| `FEAT-INV-08` | **Product Change Field Auditing** | `FUNCTIONAL` | Database / Audit store | `server/services/productAuditService.js` | `product_audit_history` | `adminSecurityAndInventoryEditingTest.js` |
| `FEAT-INV-09` | **Quick Stock Adjustment Modal** | `FUNCTIONAL` | `#stock-modal` | `POST /api/products/:id/adjust-stock` (Line 550) | `products`, `stock_movements` | `inventoryTest.js` |
| `FEAT-INV-10` | **Soft-Delete Product (Admin Only)** | `FUNCTIONAL` | Delete button in `view-inventory` | `DELETE /api/products/:id` (Line 608) | `products` | `customQuantityVariantsAndUndoTest.js` |
| `FEAT-INV-11` | **60-Second Undo Delete Countdown** | `FUNCTIONAL` | Floating undo toast in UI | `POST /api/products/:id/restore` (Line 654) | `products` | `customQuantityVariantsAndUndoTest.js` |
| `FEAT-INV-12` | **Foreign Key Protection on Delete** | `FUNCTIONAL` | Implicit via `is_deleted = TRUE` | Soft-delete architecture | `products`, `invoice_items` | `customQuantityVariantsAndUndoTest.js` |

---

### 2.3 Subsystem 3: Customer Management & Khata Credit Ledger

| Feature ID | Feature Name | Status | UI Component / View ID | Backend Route / Line | Database Table(s) | Automated Test Coverage |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| `FEAT-CUST-01`| **Customer Directory & Search** | `FUNCTIONAL` | `#customer-search-input` in `view-customers` | `GET /api/customers/search` (Line 37) | `users`, `invoices` | `customerHistoryRegressionTest.js` |
| `FEAT-CUST-02`| **Create Customer Account** | `FUNCTIONAL` | `#customer-modal` | `POST /api/customers/` (Line 824) | `users` | `customerHistoryRegressionTest.js` |
| `FEAT-CUST-03`| **Customer Transaction Ledger** | `FUNCTIONAL` | `#customer-history-modal` | `GET /api/customers/:id/history` (Line 426) | `invoices`, `invoice_items` | `customerHistoryRegressionTest.js` |
| `FEAT-CUST-04`| **Khata Outstanding Dues List** | `FUNCTIONAL` | `view-khata` table | `GET /api/customers/khata-list` (Line 123) | `users`, `invoices` | `khataTest.js` |
| `FEAT-CUST-05`| **Unpaid Invoices Breakdown** | `FUNCTIONAL` | `customers.js:loadUnpaidInvoices()` | `GET /api/customers/:id/unpaid-invoices` (Line 542) | `invoices` | `customerDuesRegressionTest.js` |
| `FEAT-CUST-06`| **FIFO Debt Allocation Engine** | `FUNCTIONAL` | `#collect-dues-modal` | `POST /api/customers/:id/pay-dues` (Lines 574-780) | `invoices`, `invoice_payments` | `customerDuesRegressionTest.js` |
| `FEAT-CUST-07`| **AI Khata Risk Assessment** | `FUNCTIONAL` | Risk badge in Khata view | `GET /api/customers/:id/khata-risk` (Line 998) | `invoices`, `users` | `aiKhataRiskTest.js` |
| `FEAT-CUST-08`| **Customer Dues Concurrency Lock** | `FUNCTIONAL` | Mutex set in `customers.js` | `customers.js` (Line 570, 1032) | Memory lock | `postgresConcurrencyIntegrationTest.js` |
| `FEAT-CUST-09`| **Customer Wallet (Deprecated)** | `LEGACY` | UI removed (`20261107_remove_wallet_feature.sql`) | Column `wallet_balance` remains in `users` | `users` | `v1StabilizationTest.js` |

---

### 2.4 Subsystem 4: Cash Drawer & Daily Reconciliation

| Feature ID | Feature Name | Status | UI Component / View ID | Backend Route / Line | Database Table(s) | Automated Test Coverage |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| `FEAT-CC-01`  | **Shift Opening Float Entry** | `FUNCTIONAL` | `#shift-opening-modal` | `POST /api/cash-closing/open-shift` (Line 46) | `cash_closings` | `cashClosingAndNextDayOpeningVerificationTest.js` |
| `FEAT-CC-02`  | **Unclosed Shift Detection Alert** | `FUNCTIONAL` | `#shift-previous-unclosed-modal` | `GET /api/cash-closing/shift-status` (Line 34) | `cash_closings` | `cashClosingAndNextDayOpeningVerificationTest.js` |
| `FEAT-CC-03`  | **Real-time Drawer Cash Calculation**| `FUNCTIONAL` | Live cards in `view-cash-closing` | `GET /api/cash-closing/today` (Line 18) | `invoices`, `invoice_payments`, `expenses` | `cashClosingAndNextDayOpeningVerificationTest.js` |
| `FEAT-CC-04`  | **Digital / Physical Cash Isolation**| `FUNCTIONAL` | `cashClosingService.js:calculateCashSummary()`| Only cash transactions count towards expected cash | N/A (Logic filter) | `cashClosingAndNextDayOpeningVerificationTest.js` |
| `FEAT-CC-05`  | **Closing Cash Entry & Discrepancy** | `FUNCTIONAL` | Form submit in `view-cash-closing` | `POST /api/cash-closing/close-shift` (Line 68) | `cash_closings` | `cashClosingAndNextDayOpeningVerificationTest.js` |
| `FEAT-CC-06`  | **Overnight Cash Withdrawal Tracking**| `FUNCTIONAL`| Input field in cash closing form | `POST /api/cash-closing/close-shift` | `cash_closings` | `cashClosingAndNextDayOpeningVerificationTest.js` |
| `FEAT-CC-07`  | **Next-Day Opening Balance Handover** | `FUNCTIONAL` | Auto-populated on next shift open | `server/services/cashClosingService.js` | `cash_closings` | `cashClosingAndNextDayOpeningVerificationTest.js` |
| `FEAT-CC-08`  | **Past Closing Correction (Admin)** | `FUNCTIONAL` | `view-cash-closing` Admin section | `POST /api/cash-closing/:date/correct` (Line 85) | `cash_closings` | `cashClosingAndNextDayOpeningVerificationTest.js` |

---

### 2.5 Subsystem 5: Accounting & Cash-Book Ledger

| Feature ID | Feature Name | Status | UI Component / View ID | Backend Route / Line | Database Table(s) | Automated Test Coverage |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| `FEAT-ACC-01` | **Daily Cash-Book Ledger Grid** | `FUNCTIONAL` | `#accounting-table` in `view-accounting` | `GET /api/accounting/ledger` (Line 22) | Aggregates 6 tables | `accountingLedgerModuleTest.js` |
| `FEAT-ACC-02` | **Automated Transaction Ingestion** | `FUNCTIONAL` | Background aggregation | `accountingService.js:calculateDailyCashBook()` | `invoices`, `invoice_payments`, `expenses` | `accountingLedgerModuleTest.js` |
| `FEAT-ACC-03` | **Running Cash Balance Calculation**| `FUNCTIONAL` | Column in `#accounting-table` | `accountingService.js` (Lines 510-520) | Computed on demand | `accountingLedgerModuleTest.js` |
| `FEAT-ACC-04` | **Manual Accounting Adjustment Entry**| `FUNCTIONAL` | `#acc-adjustment-modal` | `POST /api/accounting/adjustments` (Line 40) | `accounting_adjustments` | `accountingLedgerModuleTest.js` |
| `FEAT-ACC-05` | **Mandatory Adjustment Audit Reason**| `FUNCTIONAL` | Required field in modal | `POST /api/accounting/adjustments` (Lines 45-55) | `accounting_adjustments` | `accountingLedgerModuleTest.js` |
| `FEAT-ACC-06` | **Ledger Transaction Drilldown Modal**| `FUNCTIONAL` | `#acc-drilldown-modal` | `GET /api/accounting/drilldown` (Line 62) | Source tables | `accountingLedgerModuleTest.js` |
| `FEAT-ACC-07` | **Cash-Book CSV Export** | `FUNCTIONAL` | Export button in `view-accounting` | `GET /api/accounting/export/csv` (Line 94) | Generated CSV stream | `accountingLedgerModuleTest.js` |

---

### 2.6 Subsystem 6: Expense Management

| Feature ID | Feature Name | Status | UI Component / View ID | Backend Route / Line | Database Table(s) | Automated Test Coverage |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| `FEAT-EXP-01` | **Staff Expense Voucher Submission** | `FUNCTIONAL` | `#expense-modal` in `view-expenses` | `POST /api/expenses/` (Line 56) | `expenses` | `adminStaffPortalsAndExpensesTest.js` |
| `FEAT-EXP-02` | **Operating vs Non-Operating Split** | `FUNCTIONAL` | Radio buttons in `#expense-modal` | `POST /api/expenses/` | `expenses` | `adminStaffPortalsAndExpensesTest.js` |
| `FEAT-EXP-03` | **Admin Expense Approval Workflow** | `FUNCTIONAL` | Action buttons in `view-expenses` | `POST /api/expenses/:id/approve` (Line 87) | `expenses` | `adminStaffPortalsAndExpensesTest.js` |
| `FEAT-EXP-04` | **Admin Expense Rejection Workflow** | `FUNCTIONAL` | Action buttons in `view-expenses` | `POST /api/expenses/:id/reject` (Line 104) | `expenses` | `adminStaffPortalsAndExpensesTest.js` |
| `FEAT-EXP-05` | **Staff Workspace Expense Concealment**| `FUNCTIONAL`| Staff sees only their pending vouchers | `GET /api/expenses/` (Lines 31-45) | `expenses` | `adminStaffPortalsAndExpensesTest.js` |

---

### 2.7 Subsystem 7: Reports & Analytics

| Feature ID | Feature Name | Status | UI Component / View ID | Backend Route / Line | Database Table(s) | Automated Test Coverage |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| `FEAT-REP-01` | **Operational Daily Sales Summary** | `FUNCTIONAL` | Cards in `view-sales-reports` | `GET /api/reports/sales-summary` (Line 339) | `invoices` | `dailyCashRegisterAndFinancialReportsTest.js` |
| `FEAT-REP-02` | **Sales Transaction History** | `FUNCTIONAL` | Table in `view-sales-history` | `GET /api/reports/sales-history` (Line 270) | `invoices` | `dailyCashRegisterAndFinancialReportsTest.js` |
| `FEAT-REP-03` | **Admin Profit & Loss Report** | `FUNCTIONAL` | `view-profit-loss` (Admin Only) | `GET /api/reports/profit-loss` (Line 485) | `invoices`, `invoice_items`, `expenses` | `dailyCashRegisterAndFinancialReportsTest.js` |
| `FEAT-REP-04` | **Staff Zero-Margin Privacy Guard** | `FUNCTIONAL` | Blocked tab in `workspaceSwitcher.js` | Blocked with 403 Forbidden on API | N/A (RBAC middleware) | `staffPortalWorkspaceSwitcherTest.js` |
| `FEAT-REP-05` | **Indian GST Summary Report** | `FUNCTIONAL` | GST section in `view-reports` | `GET /api/reports/gst` (Line 691) | `invoices` | `dailyCashRegisterAndFinancialReportsTest.js` |
| `FEAT-REP-06` | **Cashier Accountability Ledger** | `FUNCTIONAL` | `view-my-activity` (Staff Only) | `GET /api/reports/my-activity` (Line 386) | `invoices`, `invoice_payments` | `staffOperations.js` |

---

### 2.8 Subsystem 8: Staff & Authentication Management

| Feature ID | Feature Name | Status | UI Component / View ID | Backend Route / Line | Database Table(s) | Automated Test Coverage |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| `FEAT-AUTH-01`| **Staff PIN Authentication** | `FUNCTIONAL` | `#staff-login-modal` | `POST /api/auth/staff-login` (Line 142) | `staff_users` / Store | `staffAuthDataLoadingRegressionTest.js` |
| `FEAT-AUTH-02`| **HMAC-SHA256 Token Issuance** | `FUNCTIONAL` | Session token in storage | `server/middleware/auth.js:createStaffToken()` | Cryptographic token | `securityWorkflowTest.js` |
| `FEAT-AUTH-03`| **PBKDF2 PIN Cryptographic Hashing** | `FUNCTIONAL` | 10k iterations, SHA-512 | `server/services/staffService.js:hashSecret()` | `staff_users` | `securityRemediationTest.js` |
| `FEAT-AUTH-04`| **Brute-Force Rate Limiting & Lockout**| `FUNCTIONAL`| 15-minute lock after 5 fails | `server/routes/auth.js:staffLoginLimiter` | In-memory tracker | `securityRemediationTest.js` |
| `FEAT-AUTH-05`| **First Login Mandatory PIN Change** | `FUNCTIONAL` | `#force-change-pin-modal` | `POST /api/auth/change-pin` (Line 265) | `staff_users` | `securityWorkflowTest.js` |
| `FEAT-AUTH-06`| **Staff User CRUD (Admin Only)** | `FUNCTIONAL` | `#staff-add-modal` in `view-staff`| `GET/POST/PUT /api/staff/` | `staff_users` | `adminStaffPortalsAndExpensesTest.js` |

---

### 2.9 Subsystem 9: Settings, Customization & Feature Flags

| Feature ID | Feature Name | Status | UI Component / View ID | Backend Route / Line | Database Table(s) | Automated Test Coverage |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| `FEAT-SET-01` | **Bill Design Customizer** | `FUNCTIONAL` | `#bill-design-modal` | `GET/POST /api/setup/bill-design` | `config.json` | `billDesignRegressionTest.js` |
| `FEAT-SET-02` | **Customise Feature Controls (MLM/Net)**| `FUNCTIONAL` | `#settings-customise-section` | `GET/POST /api/settings/customise` | `config.json`, audit log | `retailCustomiseFeatureControlsTest.js` |
| `FEAT-SET-03` | **Feature Dependency Invariant Rules** | `FUNCTIONAL` | Confirmation dialog in UI | `server/featureFlags.js:updateCustomiseSettings()`| Validation rule | `retailCustomiseFeatureControlsTest.js` |
| `FEAT-SET-04` | **Five-Level MLM Dividend Engine** | `FLAGGED` | Disabled by default | `server/commissionEngine.js` | `commissions`, `payouts` | `commissionTest.js` |
| `FEAT-SET-05` | **Customer Lineage & Referral Tree** | `FLAGGED` | `#lineage-modal` (Disabled) | `GET /api/customers/:id/lineage` (Line 948) | `users` (sponsor_id) | `retailCustomiseFeatureControlsTest.js` |

---

### 2.10 Subsystem 10: System Backup, Restore & Disaster Recovery

| Feature ID | Feature Name | Status | UI Component / View ID | Backend Route / Line | Database Table(s) | Automated Test Coverage |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| `FEAT-BKP-01` | **Single-File `.onambackup` Archive** | `FUNCTIONAL` | Backup button in settings | `POST /api/backups/create-full` (Line 74) | Captures 14 tables | `completeBackupRestoreRoundTripTest.js` |
| `FEAT-BKP-02` | **GZIP & Optional AES-256-GCM** | `FUNCTIONAL` | Encrypted container format | `server/services/backupRestoreEngine.js` | Compressed file | `systemBackupAndRestoreEnhancementsTest.js` |
| `FEAT-BKP-03` | **SHA-256 Manifest Integrity Check** | `FUNCTIONAL` | `#full-backup-restore-modal` | `POST /api/backups/validate` (Line 106) | Manifest validation | `completeBackupRestoreRoundTripTest.js` |
| `FEAT-BKP-04` | **Pre-Restore Safety Snapshot & Rollback**| `FUNCTIONAL`| Automatic before restore | `POST /api/backups/restore-full` (Line 161) | Rollback snapshot | `completeBackupRestoreRoundTripTest.js` |
| `FEAT-BKP-05` | **Scheduled Daily Backups (node-cron)**| `FUNCTIONAL` | Background cron task | `server/backupEngine.js:initAutomatedBackups()`| Storage file | `disposableBackupRestoreTest.js` |

---

### 2.11 Subsystem 11: Software Update & Supervisor Engine

| Feature ID | Feature Name | Status | UI Component / View ID | Backend Route / Line | Database Table(s) | Automated Test Coverage |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| `FEAT-UPD-01` | **In-App Update Check & Notification** | `FUNCTIONAL` | `#topbar-updates-btn`, `updates.js` | `GET /api/updates/check` (Line 25) | Local journal / GitHub | `softwareUpdateSystemTest.js` |
| `FEAT-UPD-02` | **Cryptographic Signature Verification** | `FUNCTIONAL` | Ed25519 / RSA key verify | `server/supervisor/cryptoManifest.js` | `official_release_2026.pub` | `softwareUpdateSystemTest.js` |
| `FEAT-UPD-03` | **Atomic Update Staging & Swap** | `FUNCTIONAL` | Progress modal in UI | `server/updateEngine.js:installUpdate()` | File replace | `updateWorkflowIntegrationTest.js` |
| `FEAT-UPD-04` | **Automated Process Supervisor** | `FUNCTIONAL` | Background child watcher | `server/supervisor/supervisorEngine.js` | Process heartbeats | `windowsRuntimeActivationTest.js` |
