# BILLING LOGICS / ONAM POS — EXECUTIVE SUMMARY & SYSTEM AUDIT REPORT

**Document ID:** `AUDIT-00-EXEC`  
**Target Application:** ONAM (retail-pos-inventory-system)  
**Current Software Version:** `1.0.15`  
**Audit Date:** November 2026  
**Auditor Classification:** Principal Software Architect & Codebase Auditor  
**Audit Scope:** Read-Only Technical, Functional, Financial, Database & Architecture Audit  

---

## 1. Executive Statement

This report provides a comprehensive, evidence-based architectural, functional, mathematical, and security evaluation of the **ONAM** retail point-of-sale and store inventory management system (internal package identifier: `retail-pos-inventory-system`, version `1.0.15`).

The source repository represents an active, operational, production-hardened desktop application built for single-store retail environments (e.g., supermarkets, grocery stores, pharmacies, agro-chemical supply outlets, and general retail establishments). The system operates as a native Windows desktop application hosted within an Electron shell, running an internal Node.js Express application server coupled with a local PostgreSQL 16 database engine.

The system is characterized by:
- **Strict Integer-Paise Monetary Precision:** Elimination of IEEE 754 floating-point inaccuracies across the entire billing, tax, ledger, and reconciliation pipeline.
- **Robust Transactional Integrity:** Full ACID transaction boundaries (`BEGIN ... COMMIT / ROLLBACK`) protecting checkout, inventory deduction, dues collection, and ledger reconciliation.
- **Dual-Portal Workspace Isolation:** Architectural separation between the store owner's administrative workspace (`ONAM Admin`) and staff operational workspaces (`ONAM Staff`), with zero exposure of cost prices, gross profits, net profits, or expense audit approvals to floor cashiers.
- **Offline First Resilience:** Client-side IndexedDB transaction queueing with cryptographic idempotency keys (`client_txn_id`) and double-spend deduplication.
- **Comprehensive Quality Assurance:** 229 automated regression and integration tests passing across 36 specialized test suites with 0 test failures.

---

## 2. System Identity & Current Maturity

| Attribute | Audited Value | Evidence / Source Citation | Status |
| :--- | :--- | :--- | :--- |
| **Product Name** | ONAM | `package.json` (line 2), `electron/main.js` (line 27) | `[VERIFIED]` |
| **Package Name** | `retail-pos-inventory-system` | `package.json` (line 2) | `[VERIFIED]` |
| **Current Version** | `1.0.15` | `package.json` (line 3) | `[VERIFIED]` |
| **Target Runtime OS** | Windows 10 & 11 (64-bit) | `scripts/buildSafe.js` (lines 6-12), `package.json` (lines 53-62) | `[VERIFIED]` |
| **Host Application Shell**| Electron v44.4.3 | `package.json` (devDependencies) | `[VERIFIED]` |
| **Backend Framework** | Node.js v18+ / Express v4.21.2 | `package.json`, `server.js` (line 7) | `[VERIFIED]` |
| **Primary Database** | PostgreSQL 16.x (`127.0.0.1:5432/onam_pos`) | `server/db.js` (lines 14-45), `scripts/migrateToLocalPostgres.js` | `[VERIFIED]` |
| **Secondary Storage** | Persistent JSON Stores (Local Data Path) | `server/dataPath.js`, `server/services/*` | `[VERIFIED]` |
| **UI Framework** | Vanilla HTML5 / CSS3 / ES6+ JavaScript | `public/index.html`, `public/js/app.js` | `[VERIFIED]` |
| **Test Coverage** | 36 Suites / 229 Automated Tests Passed | `package.json` (test script), `test/*.js` | `[VERIFIED]` |
| **Installer Format** | NSIS x64 Installer (`.exe`) | `package.json` (lines 53-62) | `[VERIFIED]` |

---

## 3. Primary User Roles & Stakeholder Architecture

The application defines a strict role-based hierarchy enforced across the API layer (`server/middleware/auth.js`), UI router (`public/js/workspaceSwitcher.js`), and reporting services (`server/services/profitCalculationService.js`):

```mermaid
flowchart TD
    subgraph Users ["Application Stakeholders"]
        Owner["Store Administrator / Owner<br/>(PIN: 1976 / Configured)"]
        Manager["Store Manager<br/>(PIN: 5678)"]
        Cashier["Cashier / Floor Staff<br/>(PIN: 8492 / 0000)"]
        Customer["Retail Customer<br/>(Walk-in & Khata Account)"]
    end

    subgraph Workspaces ["Workspace Boundaries"]
        AdminWS["ONAM Admin Portal<br/>Full Access: Cost, Profits, Staff, Accounting, Settings"]
        StaffWS["ONAM Staff Portal<br/>Restricted: POS, Khata, Shift Closing, Inventory Read-Only"]
    end

    Owner -->|Unlock with Password| AdminWS
    Manager -->|Authorized Access| AdminWS
    Manager -->|Operational Access| StaffWS
    Cashier -->|Direct Access (No Admin Pass)| StaffWS
    Customer -.->|Transacts At| StaffWS
```

1. **Store Administrator (`ADMIN`, Rank: 100):**
   - Holds exclusive control over purchase costs, gross/net profit margins, inventory editing and deletion, staff user provisioning, accounting ledger adjustments, bill design, and system backup/restore.
   - Protected by mandatory password verification (`1976` default / PBKDF2 hashed PIN) via `POST /api/auth/staff-login` and `server/routes/products.js`.
   - **Gated:** POS billing view is hidden in Admin portal to prevent accidental cashier operations under elevated credentials.
2. **Store Manager (`STORE_MANAGER`, Rank: 50):**
   - Can authorize price overrides below purchase cost and perform shift closures.
   - Can view store performance reports and manage operational stock movements.
3. **Cashier / Floor Staff (`CASHIER`, Rank: 20):**
   - Operates the active sales register (POS billing, barcode scanning, flexible pricing above cost).
   - Manages customer Khata credit, collects dues with automated FIFO bill allocation, submits operational expense vouchers, and opens/closes daily cash drawer shifts.
   - **Strict Privacy Rule:** Cost prices (`purchase_price`), gross margins, net operating profit, and profit & loss reports are stripped or blocked with `HTTP 403 Forbidden`.
4. **Retail Customer (`CUSTOMER`, Rank: 5):**
   - Transacts at the counter; can maintain a credit account (Khata ledger) identified by a 10-digit mobile number.
   - Optional 5-level MLM commission network structures exist in database schema but remain disabled by default in standard retail mode.

---

## 4. Core Capabilities & Functional Inventory

The application encompasses 11 functional subsystems:

1. **POS Billing & Checkout Engine:**
   - Real-time product search by SKU, barcode, name, company, or chemical composition.
   - Flexible selling price overrides with permission-aware cost guardrails.
   - Inclusive Reverse GST and Exclusive GST calculations compliant with Indian GST laws.
   - Automated Place of Supply determination (Intra-State CGST+SGST vs Inter-State IGST) using store GSTIN state prefix.
   - Thermal receipt formatting (58mm, 80mm) and standard A4 tax invoice generation.
2. **Inventory Management & Variant System:**
   - Custom pack sizes supporting arbitrary fractional or large values (`pack_size NUMERIC(15,4)`).
   - Multi-variant naming support (same base product name with distinct pack sizes and barcodes).
   - Soft-deletion architecture (`is_deleted = TRUE`) preserving historical invoice relationships.
   - 60-second in-memory / database undo-delete recovery window.
   - Comprehensive audit logging of product changes with previous and new values.
3. **Customer & Khata Credit Ledger:**
   - Complete ledger tracking total spend, paid amounts, and outstanding balance dues.
   - AI Khata Risk Detection Engine using an Ensemble Decision Tree classifier.
   - First-In First-Out (FIFO) debt settlement allocating dues payments to oldest unpaid invoices first.
4. **Cash Drawer Reconciliation & Shift Closing:**
   - Formal shift opening float entry with previous unclosed shift alerts.
   - Real-time physical cash tracking (POS cash sales + Khata dues cash - cash refunds - cash expenses - cash withdrawals).
   - Isolation of digital payments (UPI, bank transfers) from physical drawer cash.
   - Discrepancy calculation (`actual - expected`) with over/short categorization.
   - Overnight cash withdrawal tracking and next-day opening float handover.
5. **Accounting & Cash-Book Ledger:**
   - Complete retail cash register modeled on traditional merchant cash-books.
   - Automated transaction aggregation from invoices, dues payments, expenses, stock purchases, and cash closings.
   - Chronological running cash balance calculation.
   - Immutable manual accounting adjustments with mandatory audit reason logging.
6. **Expense Management:**
   - Operational vs Non-Operating expense classification.
   - Staff expense voucher submission with Admin approval / rejection workflow.
   - Cash vs digital payment mode tracking.
7. **Reporting & Analytics:**
   - Daily sales summaries, product sales rankings, cashier accountability metrics.
   - Admin-only Profit & Loss report (Gross Revenue, Net Sales, COGS, Gross Profit, Approved Expenses, Net Operating Profit).
   - Indian GST summary (Taxable Subtotal, CGST, SGST, IGST totals).
8. **Staff & Role Management:**
   - Account lifecycle, PBKDF2 cryptographic PIN hashing with random salts.
   - Temporary PIN force-change on first login.
   - Brute-force protection: 15-minute lockout after 5 consecutive failed attempts.
9. **Settings & Customization:**
   - Customizable bill design (store name, GSTIN, thermal margins, font size, custom headers/footers).
   - Centralized feature flags for 5-Level MLM and Customer Network features.
10. **Backup & Disaster Recovery:**
    - Portable single-file `.onambackup` archive with magic header `ONAMBKP1`.
    - 100% zero-data-loss capture across all 14 PostgreSQL tables and persistent JSON stores.
    - Atomic SHA-256 integrity manifest and pre-restore safety snapshot with rollback.
11. **Software Update & Supervisor Engine:**
    - Cryptographic manifest verification with Ed25519 / RSA signatures and SHA-256 hashes.
    - Automated background child-process supervisor with crash recovery and health checks.

---

## 5. Architectural Highlights & Key Invariants

1. **Integer Paise Financial Storage:**
   All monetary fields (`selling_price`, `purchase_price`, `mrp`, `subtotal`, `gst_total`, `final_total`, `amount_paid`, `balance_due`, `amount_paise`) are strictly stored as 64-bit integers (`BIGINT` / `INTEGER`) representing values in Indian paise (1 Rupee = 100 Paise). Division by 100 occurs exclusively at the presentation boundary.
2. **ACID Transaction Boundaries:**
   Checkout (`POST /api/billing/checkout`) and Dues Collection (`POST /api/customers/:id/pay-dues`) operate within explicit PostgreSQL transactions (`BEGIN ... COMMIT`). Stock deductions, invoice creation, invoice items insertion, and payment records succeed or fail atomically.
3. **Cross-Process Financial Lock:**
   A dedicated coordinator (`server/financialCoordinator.js`) enforces mutually exclusive locks during checkout and financial mutations to prevent concurrent update corruption.
4. **Idempotent Checkout Contract:**
   Every checkout payload accepts a unique UUID `client_txn_id`. If network drops cause a retry, the backend detects the duplicate transaction in `invoices` or `invoice_payments` and returns the existing invoice without double-deducting inventory.
5. **Hybrid Storage Layer:**
   While PostgreSQL serves as the relational source of truth, persistent JSON files in the OS application data directory (`cash_closings_store.json`, `expenses_store.json`, `product_edits_store.json`, `staff_store.json`, `stock_movements_store.json`) provide rapid desktop recovery and resilience during database provisioning transitions.

---

## 6. Migration Readiness for Angular + C# ASP.NET Core

The codebase is exceptionally well-suited for a future architectural migration to **Angular 18+ (TypeScript)** on the frontend and **C# / ASP.NET Core 9** on the backend:

- **Database Zero-Change Advantage:** The PostgreSQL schema is clean, normalized, strictly typed, and directly compatible with **Entity Framework Core (EF Core 9)** with zero required table drops, renames, or column transformations.
- **REST Contract 1:1 Mapping:** The 16 Express route modules map directly into ASP.NET Core Web API Controllers (`BillingController`, `ProductsController`, `CustomersController`, `AccountingController`, `CashClosingController`, `ExpensesController`).
- **Domain Service Clean Architecture:** Business logic is already factored into specialized services (`profitCalculationService`, `cashClosingService`, `accountingService`, `expenseService`, `stockMovementService`, `backupRestoreEngine`), perfectly mapping to C# interfaces (`IBillingService`, `ICashClosingService`, `IAccountingService`).
- **SPA Component Modularity:** The single-page vanilla JS architecture has cleanly delimited views and modal dialogs that map directly into Angular feature modules, standalone components, and Signals-based reactive services.

---

## 7. Strategic Risk Assessment

| Risk Domain | Current Severity | Description | Migration Mitigation |
| :--- | :--- | :--- | :--- |
| **Hybrid Persistence Divergence** | `MEDIUM` | Discrepancies may arise between PostgreSQL tables and local JSON files if direct DB queries bypass JSON updates. | Migrate all JSON stores into first-class PostgreSQL tables with EF Core entities. |
| **Legacy Code Overhead** | `LOW` | Codebase contains legacy adapters (`supabaseAdapter.js`, `better-sqlite3` references, feature-flagged MLM commission engine). | Formally deprecate and remove dead code during ASP.NET Core domain modeling. |
| **Single-Store Concurrency Limits** | `LOW` | Current architecture assumes a single store / counter environment with local database. | Introduce multi-tenant or multi-register terminal ID concepts in C# architecture. |
| **Electron Memory Footprint** | `MEDIUM` | Chromium + Node.js bundle consumes ~150-250 MB RAM at idle. | Replace Electron with native Windows desktop host (Photino.NET, WPF / Blazor Hybrid with WebView2). |

---

## 8. Audit Conclusion

The Billing Logics (ONAM) application is a **highly mature, thoroughly tested, and financially rigorous retail POS system**. The business logic, financial formulas, and database relationships documented throughout this audit represent a solid, production-proven foundation for either continued desktop operation or enterprise migration to Angular and .NET.
