# BILLING LOGICS / ONAM POS — ANGULAR 18+ & C# ASP.NET CORE 9 MIGRATION PLAN

**Document ID:** `AUDIT-11-MIGR`  
**Target Target Stack:** Angular 18+ (TypeScript) + C# ASP.NET Core 9 (Web API) + PostgreSQL 16  
**Target Host:** Native Windows 10 & 11 Desktop Workstation  
**Classification:** `[VERIFIED]` Architectural Migration Blueprint  

---

## 1. Migration Vision & Target Architecture

The target architecture transitions the existing Node.js/Express and Vanilla JS desktop codebase into an enterprise-grade, strongly typed, modular solution following **Clean Architecture / Domain-Driven Design (DDD)** principles:

```
+-----------------------------------------------------------------------------------+
| PRESENTATION LAYER (Angular 18+ SPA in Microsoft.Web.WebView2 / Desktop Host)     |
| - Standalone Components, Signals-based Reactive Stores, Angular Material / Tailwind|
+-----------------------------------------------------------------------------------+
                                      |  HTTP/JSON (Localhost / HTTPS)
+-----------------------------------------------------------------------------------+
| ASP.NET CORE 9 WEB API CONTROLLERS (REST Endpoints matching /api/v1/*)            |
| - BillingController, ProductsController, CustomersController, CashClosingController|
+-----------------------------------------------------------------------------------+
                                      |
+-----------------------------------------------------------------------------------+
| APPLICATION LAYER (MediatR CQRS Commands & Queries / FluentValidation)            |
| - ProcessCheckoutCommand, SettleDuesCommand, ReconcileCashClosingCommand          |
+-----------------------------------------------------------------------------------+
                                      |
+-----------------------------------------------------------------------------------+
| DOMAIN LAYER (Core Financial Logic & Domain Entities)                             |
| - TaxCalculator (Reverse Inclusive GST), FifoSettlementEngine, CashDrawerEngine  |
| - Monetary Integer-Paise Value Objects (MoneyPaise, PercentageRate)               |
+-----------------------------------------------------------------------------------+
                                      |
+-----------------------------------------------------------------------------------+
| INFRASTRUCTURE LAYER (Entity Framework Core 9 / Npgsql)                           |
| - OnamDbContext, Migrations, Connection Pool, Raw ESC/POS Thermal Print Driver    |
+-----------------------------------------------------------------------------------+
                                      |
+-----------------------------------------------------------------------------------+
| DATABASE: PostgreSQL 16 (100% Relational Schema Retention - Zero Data Transformation) |
+-----------------------------------------------------------------------------------+
```

---

## 2. Database Retention & Entity Framework Core 9 Modeling

### 2.1 100% Zero-Loss Database Schema Retention
The existing PostgreSQL schema (14 tables) will be **100% retained without dropping or altering column names**. Because all currency values are already integer paise (`BIGINT` / `INTEGER`), EF Core maps directly to native C# `long` and `int` types without precision loss.

### 2.2 EF Core Entity Mapping Table
| PostgreSQL Table | C# Entity Class | Key Properties / Type |
| :--- | :--- | :--- |
| `users` | `Customer` | `long Id`, `string Name`, `string Mobile`, `long? SponsorId` |
| `products` | `Product` | `long Id`, `string Name`, `string Sku`, `decimal PackSize`, `long SellingPrice`, `long PurchasePrice`, `bool IsDeleted` |
| `invoices` | `Invoice` | `long Id`, `string InvoiceNo`, `long Subtotal`, `long GstTotal`, `long FinalTotal`, `long AmountPaid`, `long BalanceDue`, `string ClientTxnId` |
| `invoice_items` | `InvoiceItem` | `long Id`, `long InvoiceId`, `long ProductId`, `int Quantity`, `long SellingPrice`, `long PurchasePrice`, `long ItemGst` |
| `invoice_payments`| `InvoicePayment` | `long Id`, `long InvoiceId`, `long UserId`, `long AmountReceived`, `string PaymentNote` |
| `cash_closings` | `CashClosing` | `long Id`, `DateOnly ClosingDate`, `long OpeningBalance`, `long ActualClosingBalance`, `long Discrepancy`, `long NextDayOpeningBalance` |
| `expenses` | `Expense` | `long Id`, `string Category`, `long AmountPaise`, `string PaymentMode`, `string Status` |
| `staff_users` | `StaffUser` | `long Id`, `string Username`, `string Role`, `string PinHash`, `string Salt`, `bool MustChangePin` |
| `stock_movements` | `StockMovement` | `long Id`, `long ProductId`, `string MovementType`, `int QuantityChanged`, `long PreviousStock` |
| `accounting_adjustments`| `AccountingAdjustment`| `long Id`, `DateOnly EntryDate`, `string EntryType`, `long AmountPaise`, `string Reason` |
| `product_audit_history` | `ProductAuditHistory`| `long Id`, `long ProductId`, `long AdminUserId`, `string ChangedFieldsJson` |

---

## 3. C# ASP.NET Core 9 Backend Architecture

### 3.1 Controller Endpoint Mapping Matrix
Every audited Node.js route maps directly into a dedicated ASP.NET Core API controller:

| Existing Express Route File | ASP.NET Core Controller | Primary Responsibilities |
| :--- | :--- | :--- |
| `server/routes/billing.js` | `BillingController` | Checkout, invoice details, sales bills |
| `server/routes/products.js`| `ProductsController` | Product catalog, stock adjust, variant management, soft-delete |
| `server/routes/customers.js`| `CustomersController`| Customer ledger, Khata dues, FIFO repayment, risk scoring |
| `server/routes/cashClosing.js`| `CashClosingController`| Shift open/close, expected cash, discrepancy, float handover |
| `server/routes/accounting.js`| `AccountingController` | Daily cash-book, manual adjustments with mandatory audit reason |
| `server/routes/expenses.js`| `ExpensesController` | Staff voucher submit, Admin approval/rejection |
| `server/routes/reports.js` | `ReportsController` | Sales summaries, Admin Profit & Loss statement, GST summaries |
| `server/routes/auth.js` | `AuthController` | Staff PBKDF2 PIN login, JWT token issuance, PIN changes |
| `server/routes/backups.js`| `BackupsController` | Single-file `.onambackup` creation, verification, and restore |
| `server/routes/settings.js`| `SettingsController` | Store identity, bill design, feature flag controls |

### 3.2 Service Layer & Dependency Injection
The business logic services map directly to C# interfaces injected into controllers:
- `IBillingService`: Atomic checkout, stock validation, reverse GST computation, invoice generation.
- `ITaxCalculator`: Pure domain service for inclusive/exclusive GST and intra/inter-state tax splits.
- `IFifoSettlementService`: Iterative debt allocation across unpaid bills.
- `ICashClosingService`: Cash drawer reconciliation and next-day handover.
- `IAccountingService`: Cash-book ledger aggregation and running balance calculation.
- `IStaffAuthService`: PBKDF2 hashing, lockouts, constant-time comparisons, and JWT generation.

---

## 4. Angular 18+ Frontend Architecture

### 4.1 Modular Feature Structure
The single-page vanilla JS architecture cleanly translates into Angular feature modules and standalone components:

```
src/app/
├── core/                                 # Singleton services, interceptors, auth guards
│   ├── guards/
│   │   ├── admin.guard.ts                # Protects Admin tabs (P&L, Accounting, Staff, Settings)
│   │   └── staff.guard.ts                # Protects Staff tabs (Billing, Khata)
│   ├── interceptors/
│   │   └── auth.interceptor.ts           # Injects Bearer token into outgoing HTTP requests
│   └── services/
│       ├── auth.service.ts               # Staff session & workspace state
│       └── workspace-switcher.service.ts # Manages topbar Admin vs Staff portal state
│
├── features/                             # Business feature modules
│   ├── pos/                              # Billing register, cart, barcode scanner
│   │   ├── components/cart/
│   │   ├── components/product-search/
│   │   └── pos.component.ts
│   ├── inventory/                        # Product catalog, variants, edit/undo modal
│   │   ├── components/product-modal/
│   │   ├── components/stock-modal/
│   │   └── inventory.component.ts
│   ├── khata/                            # Credit dues list, FIFO collection modal
│   ├── cash-closing/                     # Shift opening modal, reconciliation form
│   ├── accounting/                       # Daily cash-book grid, adjustment modal
│   ├── expenses/                         # Staff voucher submission, admin approvals
│   ├── reports/                          # Sales summaries, GST reports, P&L statement
│   └── settings/                         # Bill design customizer, backups, feature toggles
│
└── shared/                               # Reusable UI widgets, pipes, dialogs
    ├── components/receipt-modal/         # Thermal 58/80mm and A4 print component
    ├── pipes/rupees.pipe.ts              # Formats integer paise to INR currency (₹)
    └── pipes/variant-name.pipe.ts        # Resolves "Name - PackSize Unit"
```

### 4.2 State Management with Angular Signals
- Utilize **Angular Signals** (`signal()`, `computed()`) for reactive state:
  - `activeWorkspace = signal<'ADMIN' | 'STAFF'>('STAFF')`
  - `cartItems = signal<CartItem[]>([])`
  - `cartSubtotal = computed(() => ...)`
  - `cartGstTotal = computed(() => ...)`
  - `cartFinalTotal = computed(() => ...)`

---

## 5. Windows Desktop Shell Packaging Strategy

To package the Angular SPA and ASP.NET Core backend into a high-performance Windows desktop application, three architectural options exist:

| Option | Architecture | Executable Footprint | Memory Usage | Implementation Effort | Recommended |
| :--- | :--- | :---: | :---: | :---: | :---: |
| **Option A (Recommended)** | **WPF / WinForms Hosting WebView2 + Self-Hosted Kestrel** | ~25 MB | ~60-80 MB | Low-Medium | **YES (Best Balance)** |
| **Option B** | **Photino.NET + ASP.NET Core Kestrel** | ~20 MB | ~50 MB | Low | Excellent Alternative |
| **Option C** | **Electron Shell Hosting Angular + .NET Backend** | ~140 MB | ~180-250 MB | Low | Migration Step Only |

**Recommended Path (Option A):**
- A lightweight C# desktop host process boots the ASP.NET Core Kestrel server on `127.0.0.1:<port>`.
- Embeds a native **Microsoft.Web.WebView2** browser control displaying the compiled Angular application.
- Uses native Windows OS APIs for raw thermal receipt printing and serial/USB COM port barcode integration.

---

## 6. Phased Migration Roadmap

```mermaid
gantt
    title ONAM Angular + C# Migration Roadmap
    dateFormat  YYYY-MM-DD
    section Phase 1: Domain & DB
    EF Core Scaffold & Entity Models       :2026-12-01, 7d
    TaxCalculator & Domain Value Objects  :2026-12-08, 5d
    section Phase 2: Core Services
    Billing & FIFO Settlement Service    :2026-12-13, 8d
    Cash Closing & Accounting Services    :2026-12-21, 8d
    section Phase 3: ASP.NET Core API
    Web API Controllers & Auth Middleware:2026-12-29, 10d
    Automated Integration Test Parity    :2027-01-08, 7d
    section Phase 4: Angular Frontend
    Core Layout & Workspace Switcher      :2027-01-15, 6d
    POS, Inventory, Khata & Modals UI    :2027-01-21, 14d
    Accounting Cash-Book & Reports UI     :2027-02-04, 8d
    section Phase 5: Desktop & Release
    WPF WebView2 Shell & Raw ESC/POS Print:2027-02-12, 7d
    End-to-End Pilot & Installer Release  :2027-02-19, 7d
```

1. **Phase 1: Domain & Database Modeling (Week 1-2):** Scaffold EF Core entities from existing PostgreSQL 16 schema. Port pure financial algorithms (`TaxCalculator`, `FifoSettlementEngine`, `MoneyPaise`).
2. **Phase 2: Application Services & Business Logic (Week 3-4):** Implement service layer interfaces (`IBillingService`, `ICashClosingService`, `IAccountingService`).
3. **Phase 3: Web API Controllers & Test Parity (Week 5-6):** Build controllers matching existing REST paths. Run parallel API integration tests against the existing test suite fixtures to guarantee 100% behavioral parity.
4. **Phase 4: Angular 18+ Presentation Layer (Week 7-9):** Build modular components, Signals-based stores, and dialog modals.
5. **Phase 5: Desktop Packaging & Production Deployment (Week 10-11):** Package into lightweight WebView2 host, configure WiX/Inno Setup installer, and verify thermal receipt printing on physical hardware.
