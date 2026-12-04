# BILLING LOGICS / ONAM POS — PROJECT STRUCTURE & TECHNOLOGY DISCOVERY

**Document ID:** `AUDIT-01-STRUCT`  
**Target Application:** ONAM (`retail-pos-inventory-system`)  
**Version:** `1.0.15`  
**Classification:** `[VERIFIED]` Based on Direct Codebase Inspection  

---

## 1. Project Directory Hierarchy

Below is the complete architectural layout of the repository, excluding `node_modules`, `.git`, build outputs (`dist`), and temporary cache directories:

```
retail-pos-inventory-system/
├── .env                                  # Active environment configuration (DB credentials, secrets)
├── .env.example                          # Clean template of required environment variables
├── .gitignore                            # Git exclusion rules
├── README.md                             # High-level product overview and operational notes
├── official_release_2026.pub             # Public cryptographic key for update verification
├── package.json                          # NPM dependencies, scripts, Electron Builder configuration
├── package-lock.json                     # Deterministic dependency lockfile
├── server.js                             # Express application server entry point & HTTP router
│
├── build/                                # Application icons and packaging assets
│   ├── icon.ico                          # Windows application icon
│   └── icon.png                          # PNG branding asset
│
├── config/                               # Static or fallback application configuration
│
├── database/                             # Database schema definitions and migrations
│   ├── migrations/                       # Incremental SQL migration scripts
│   │   ├── 20261022_otp_verifications_hardening.sql
│   │   ├── 20261026_invoices_client_txn_id.sql
│   │   ├── 20261027_enable_rls_public_tables.sql
│   │   ├── 20261028_drop_otp_infrastructure.sql
│   │   ├── 20261107_admin_staff_portals_expenses.sql
│   │   ├── 20261107_create_accounting_adjustments.sql
│   │   ├── 20261107_inventory_pricing_and_inclusive_gst.sql
│   │   ├── 20261107_remove_wallet_feature.sql
│   │   ├── 20261109_admin_inventory_editing_and_audit.sql
│   │   └── 20261109_custom_quantity_variants_and_soft_delete.sql
│   └── verify_staging_rls.js             # Verification utility for PostgreSQL Row-Level Security
│
├── docs/                                 # Technical architecture, security, and platform guides
│   ├── AUTHORIZATION_GAP_INVENTORY.md
│   ├── FULL_APPLICATION_EVOLUTION_ARCHITECTURE.md
│   ├── GIT_BRANCH_AND_MERGE_GUIDE.md
│   ├── ONAM_FINAL_SOFTWARE_QUALITY_AUDIT.md
│   ├── ONAM_MACOS_REMOVAL_AND_WINDOWS_ONLY_CLEANUP_REPORT.md
│   ├── PLATFORM_BUILD_AND_RELEASE_GUIDE.md
│   ├── POSTGRES_MIGRATION_AND_SETUP_GUIDE.md
│   ├── SIGNING_AND_KEY_ROTATION.md
│   ├── SOFTWARE_UPDATE_SYSTEM_ARCHITECTURE.md
│   ├── WINDOWS_BUILD_AND_DEVELOPMENT_GUIDE.md
│   ├── WINDOWS_INSTALLATION_AND_UPDATER_TESTING_CHECKLIST.md
│   └── WINDOWS_PROJECT_ARCHITECTURE.md
│
├── electron/                             # Native Electron desktop shell
│   ├── error.html                        # Native crash / offline recovery fallback page
│   ├── main.js                           # Main process: lifecycle, single-instance lock, supervisor
│   └── preload.js                        # Context-isolated secure IPC bridge
│
├── public/                               # Frontend Single-Page Application (SPA) web assets
│   ├── index.html                        # Single-page HTML containing all 16 views & 20 modals
│   ├── css/
│   │   └── pos.css                       # Custom CSS design tokens, scrollbars, print styles
│   ├── js/                               # Frontend modular JavaScript controllers
│   │   ├── accounting.js                 # Daily Cash-Book & Ledger UI controller
│   │   ├── api.js                        # HTTP client wrapper (fetch, auth headers, error handling)
│   │   ├── app.js                        # Core SPA router, tab navigation, global event listeners
│   │   ├── backupManager.js              # Full-backup & restore UI controller (.onambackup)
│   │   ├── barcode.js                    # Barcode scanner input listener & buffer
│   │   ├── billDesign.js                 # Thermal / A4 receipt customizer modal controller
│   │   ├── cashClosing.js                # Shift opening & daily cash reconciliation UI controller
│   │   ├── customers.js                  # Customer management & Khata dues collection controller
│   │   ├── customise.js                  # Settings feature flags (MLM & Network) UI controller
│   │   ├── dashboard.js                  # Store performance analytics & quick actions controller
│   │   ├── expenses.js                   # Expense submission & Admin approval UI controller
│   │   ├── inventory.js                  # Product catalog, stock adjustments, variant modal controller
│   │   ├── offlineQueue.js               # IndexedDB local storage queue for offline transactions
│   │   ├── offlineSync.js                # Background sync manager replaying queued offline transactions
│   │   ├── payouts.js                    # Customer withdrawal payouts controller (legacy/flagged)
│   │   ├── pos.js                        # Active billing register, cart, tax split, checkout controller
│   │   ├── profitLoss.js                 # Admin Profit & Loss report controller
│   │   ├── receipt.js                    # Thermal (58mm/80mm) and A4 print generator
│   │   ├── reports.js                    # Sales reports, GST breakdown, cashier metrics controller
│   │   ├── settings.js                   # System settings, store info, database status controller
│   │   ├── setup.js                      # Initial store setup wizard controller
│   │   ├── staffAuth.js                  # Staff PIN authentication modal & session manager
│   │   ├── staffManagement.js            # Admin staff user CRUD controller
│   │   ├── staffOperations.js            # Staff operational shortcuts & cash summary helper
│   │   ├── updates.js                    # In-app software update checker & downloader UI
│   │   └── workspaceSwitcher.js          # Top-Right Admin vs Staff workspace switcher controller
│   └── portal/                           # Customer portal assets (legacy/flagged)
│
├── scripts/                              # Build, packaging, release, and migration scripts
│   ├── backupSupabaseData.js             # Utility to dump Supabase data before local migration
│   ├── buildSafe.js                      # Safe Windows x64 build supervisor with deduplication
│   ├── cleanupArchivePlanA.js            # Release artifact cleanup script
│   ├── clearProductionData.js            # Clean-slate reset utility for production testing
│   ├── migrateToLocalPostgres.js         # Automated SQLite/Supabase -> PostgreSQL 16 migrator
│   ├── migrateToPostgres.js              # Cloud-to-local database migrator
│   ├── prepareWin1015Release.js          # Automated release bundler for v1.0.15
│   ├── releaseSafe.js                    # Production release publisher
│   ├── run_migration.sh                  # Shell script for running SQL migrations
│   └── signRelease.js                    # Ed25519 / RSA release artifact signer
│
├── server/                               # Node.js Express backend source code
│   ├── aiKhataRiskEngine.js              # Random Forest Decision Tree credit risk scoring engine
│   ├── backupEngine.js                   # Scheduled backups & Excel / JSON export generator
│   ├── commissionEngine.js               # 5-Level MLM dividend calculation engine (feature-flagged)
│   ├── dataPath.js                       # Cross-platform persistent OS user data directory resolver
│   ├── db.js                             # PostgreSQL connection pool, SSL negotiator, schema initializer
│   ├── featureFlags.js                   # Centralized feature-flag service (MLM, Network controls)
│   ├── financialCoordinator.js           # Mutex locks for cross-process financial integrity
│   ├── supabaseAdapter.js                # Backward-compatibility layer for Supabase (fallback)
│   ├── updateEngine.js                   # Software updater: manifest check, signature verify, install
│   ├── updateJournal.js                  # Cryptographic update audit log
│   ├── middleware/                       # HTTP request middleware
│   │   └── auth.js                       # JWT/HMAC token signing, verification, and RBAC enforcement
│   ├── migration/                        # Automated database schema migration manager
│   │   ├── migrationEngine.js            # SQL migration runner tracking _schema_migrations
│   │   └── providerTransition.js         # Database engine switch helper
│   ├── offline/                          # Server-side offline transaction store
│   │   └── offlineQueueManager.js        # File-based queue and replay tracking
│   ├── routes/                           # 16 Express REST API router modules
│   │   ├── accounting.js                 # /api/accounting - Daily cash-book ledger & adjustments
│   │   ├── auth.js                       # /api/auth - Staff login, PIN change, session verification
│   │   ├── backups.js                    # /api/backups - .onambackup archive create, validate, restore
│   │   ├── billing.js                    # /api/billing - Checkout, invoices list, invoice details
│   │   ├── cashClosing.js                # /api/cash-closing - Shift opening, daily reconciliation
│   │   ├── customers.js                  # /api/customers - CRUD, Khata dues, FIFO settlement, risk
│   │   ├── expenses.js                   # /api/expenses - Expense submission, approval, categories
│   │   ├── export.js                     # /api/v1/export - Excel & JSON export generation
│   │   ├── payouts.js                    # /api/payouts - Payout request approval/rejection (flagged)
│   │   ├── portalAPI.js                  # /api/portal - Customer portal endpoints (flagged)
│   │   ├── products.js                   # /api/products - Catalog, search, stock, edit, soft-delete
│   │   ├── reports.js                    # /api/reports - Daily sales, GST summary, profit & loss
│   │   ├── settings.js                   # /api/settings - Customise feature flags, store settings
│   │   ├── setup.js                      # /api/setup - Setup wizard, bill design customization
│   │   ├── staff.js                      # /api/staff - Staff user CRUD, PIN reset, activity logs
│   │   └── updates.js                    # /api/updates - Update checks, download, verification, install
│   ├── services/                         # Core business logic services
│   │   ├── accountingService.js          # Cash-book transaction aggregation & running balance
│   │   ├── backupRestoreEngine.js        # Single-file .onambackup generator & atomic restore engine
│   │   ├── cashClosingService.js         # Daily drawer reconciliation, cash isolation, discrepancy
│   │   ├── expenseService.js             # Expense classification, approval, and cash outflow query
│   │   ├── productAuditService.js        # Audit logging of product modifications
│   │   ├── profitCalculationService.js   # Standard accounting Gross/Net Profit & COGS calculation
│   │   ├── staffService.js               # PBKDF2 PIN hashing, failed login lockout, staff lifecycle
│   │   └── stockMovementService.js       # Inventory movement tracking (additions, sales, edits)
│   └── supervisor/                       # Child process supervision & runtime integrity
│       ├── cryptoManifest.js             # Cryptographic manifest validation
│       ├── runtimeContract.js            # Process health & preflight check assertions
│       └── supervisorEngine.js           # Process watcher, auto-restart, and rollback manager
│
└── test/                                 # 36 Automated Test Suites (229 Tests Total)
    ├── fixtures/                         # Test fixtures and mock data
    ├── accountingLedgerModuleTest.js
    ├── adminSecurityAndInventoryEditingTest.js
    ├── adminStaffPortalsAndExpensesTest.js
    ├── aiKhataRiskTest.js
    ├── applicationEvolutionTestSuite.js
    ├── billDesignRegressionTest.js
    ├── buildSafeDeduplicationTest.js
    ├── cashClosingAndNextDayOpeningVerificationTest.js
    ├── checkoutAuditFailureInjectionTest.js
    ├── checkoutRegressionTest.js
    ├── commissionTest.js
    ├── completeBackupRestoreRoundTripTest.js
    ├── customQuantityVariantsAndUndoTest.js
    ├── customerDuesRegressionTest.js
    ├── customerHistoryRegressionTest.js
    ├── dailyCashRegisterAndFinancialReportsTest.js
    ├── databaseFallbackIsolationTest.js
    ├── discountTest.js
    ├── disposableBackupRestoreTest.js
    ├── disposableOtpMigrationTest.js
    ├── endToEndEvolutionVerificationTest.js
    ├── finalCompleteQualityAuditTest.js
    ├── inventoryPricingAndInclusiveGstTest.js
    ├── inventoryTest.js
    ├── khataTest.js
    ├── milestone1PersistentCoordinationTest.js
    ├── offlineSyncTest.js
    ├── payoutTest.js
    ├── postgresConcurrencyIntegrationTest.js
    ├── productionCleanSlateVerificationTest.js
    ├── retailCustomiseFeatureControlsTest.js
    ├── rlsMigrationStaticTest.js
    ├── securityRemediationTest.js
    ├── securityWorkflowTest.js
    ├── softwareUpdateSystemTest.js
    ├── staffAuthDataLoadingRegressionTest.js
    ├── staffPortalWorkspaceSwitcherTest.js
    ├── systemBackupAndRestoreEnhancementsTest.js
    ├── updateDownloaderRegressionTest.js
    ├── updateWorkflowIntegrationTest.js
    ├── v1NoOtpRegressionTest.js
    ├── v1StabilizationTest.js
    ├── windowsPlatformTest.js
    └── windowsRuntimeActivationTest.js
```

---

## 2. Frontend Architecture & Technology Inventory

| Aspect | Implementation Details | Evidence Citation |
| :--- | :--- | :--- |
| **Architecture Pattern** | Single-Page Application (SPA) with declarative view-switching | `public/index.html`, `public/js/app.js` |
| **DOM Manipulation** | Pure Vanilla JavaScript (No React/Vue/Angular dependencies) | `public/js/*.js` |
| **CSS & Design System** | Tailwind CSS utility classes + custom component tokens in `pos.css` | `public/css/pos.css`, `public/index.html` |
| **Icons Library** | FontAwesome 6 Free Webfont Kit | `public/index.html` (CDN link) |
| **Offline Storage** | HTML5 IndexedDB (`RetailPOS_OfflineDB`, schema version 2) | `public/js/offlineQueue.js` (lines 8-48) |
| **Hardware Integration** | USB/Bluetooth HID Barcode Scanners (Keypress accumulator) | `public/js/barcode.js` |
| **Printing Subsystem** | Direct thermal (ESC/POS compatible 58mm/80mm) and A4 window.print | `public/js/receipt.js` |
| **Session Storage** | `sessionStorage` & `localStorage` (`onam_workspace`, `staff_token`) | `public/js/workspaceSwitcher.js` |

---

## 3. Backend Architecture & Technology Inventory

| Aspect | Implementation Details | Evidence Citation |
| :--- | :--- | :--- |
| **Runtime Engine** | Node.js (CommonJS `require` module system) | `package.json`, `server.js` |
| **Web Server Framework**| Express v4.21.2 | `package.json` (dependencies) |
| **API Format** | JSON REST over HTTP (`application/json`) | `server.js` (lines 28-29) |
| **Duplicate API Mounts**| Mounted identically on `/api/*` and `/api/v1/*` for compatibility | `server.js` (lines 35-65) |
| **Process Model** | Single Node.js event loop with dedicated pg worker thread pool | `server.js`, `server/db.js` |
| **Concurrency Lock** | Cross-process financial mutex (`server/financialCoordinator.js`) | `server/routes/billing.js` (lines 157-171) |
| **Background Cron** | `node-cron` v4.6.0 running automated daily database backups | `server/backupEngine.js` |

---

## 4. Dependencies Breakdown (from `package.json`)

### Production Runtime Dependencies

```json
{
  "@supabase/supabase-js": "^2.112.4",  // Cloud database adapter fallback / transition layer
  "axios": "^1.20.0",                   // HTTP client for update downloads and health verification
  "better-sqlite3": "^11.8.1",          // Embedded SQLite fallback (legacy / dev migration)
  "cors": "^2.8.5",                     // Cross-Origin Resource Sharing middleware
  "dotenv": "^17.4.2",                  // Environment variable loader (.env)
  "exceljs": "^4.4.0",                  // Excel .xlsx report generation and backup generator
  "express": "^4.21.2",                 // Core REST API web framework
  "express-rate-limit": "^8.7.0",       // Rate limiter guarding staff authentication
  "node-cron": "^4.6.0",                // Scheduled background tasks (automated backups)
  "pg": "^8.23.0"                       // PostgreSQL pure-JS driver with connection pooling
}
```

### Development & Desktop Build Dependencies

```json
{
  "concurrently": "^10.0.5",            // Simultaneous execution of backend server & Electron shell
  "electron": "^44.4.3",                // Chromium & Node.js desktop application runtime
  "electron-builder": "^26.15.3",       // Native installer packager (NSIS x64)
  "wait-on": "^9.1.0"                   // TCP port listener blocking Electron launch until server is ready
}
```

---

## 5. Application Entry Points & Startup Flow

The application has three distinct operational entry points depending on execution mode:

```mermaid
sequenceDiagram
    autonumber
    actor User as Store Cashier / Admin
    participant Electron as Electron Shell (electron/main.js)
    participant Server as Express Server (server.js)
    participant DB as PostgreSQL 16 (127.0.0.1:5432)
    participant Browser as Chromium Window (public/index.html)

    Note over User,Browser: Desktop Startup (npm run dev:desktop or Installed EXE)
    User->>Electron: Launches ONAM Desktop
    Electron->>Electron: Acquire Single-Instance Lock
    Electron->>Server: Fork Child Process (node server.js)
    Server->>Server: Load App Environment (server/dataPath.js)
    Server->>DB: Test Connection (SELECT 1)
    Server->>DB: Run Migrations / Initialize Missing Tables
    Server->>Server: Mount 16 REST Routers (/api and /api/v1)
    Server->>Server: Listen on 127.0.0.1:3000
    Server-->>Electron: TCP Port 3000 Ready
    Electron->>Browser: Load URL http://127.0.0.1:3000
    Browser->>Browser: Initialize WorkspaceSwitcher (Default: STAFF)
    Browser->>Server: GET /api/products/search & GET /api/reports/dashboard
    Server-->>Browser: Return Catalog & Metrics
    Browser-->>User: Display Active POS / Dashboard View
```

1. **Desktop Shell Entry Point (`electron/main.js`):**
   - Invoked via `npm run dev:desktop` or by the packaged Windows executable (`ONAM.exe`).
   - Obtains a single-instance lock via `app.requestSingleInstanceLock()`. Exits immediately if a duplicate instance is detected.
   - Spawns `server.js` as an isolated child process using `child_process.fork()`.
   - Polls `http://127.0.0.1:3000/health` until the backend responds with `HTTP 200 OK`.
   - Creates a 1280x800 native `BrowserWindow` loading `http://127.0.0.1:3000` with `contextIsolation: true` and `nodeIntegration: false`.
2. **Backend Server Entry Point (`server.js`):**
   - Can be run standalone via `npm start` or `node server.js`.
   - Executes preflight sanity checks via `--preflight` CLI argument if passed.
   - Loads environment variables safely using `server/dataPath.js:loadAppEnvironment()`.
   - Connects to PostgreSQL, checks schema, and dynamically verifies the presence of all 14 required tables.
   - Mounts static frontend assets from `public/` and registers 16 API route modules under both `/api` and `/api/v1`.
   - Binds HTTP listener to `127.0.0.1` (or configured `PORT`, default 3000).
3. **Frontend Application Entry Point (`public/index.html` + `public/js/app.js`):**
   - Loaded into the browser window.
   - Initializes `WorkspaceSwitcher.init()` (`public/js/workspaceSwitcher.js`), defaulting to the `STAFF` workspace.
   - Sets up keyboard shortcuts (F1: POS, F2: Inventory, F3: Customers, F4: Expenses, F6: Cash Closing, F8: Barcode Focus, F9: Checkout).
   - Establishes online/offline network status listeners and initializes the IndexedDB offline queue.

---

## 6. Configuration Management Architecture

Configuration is managed hierarchically to prevent packaged app bundles from overwriting persistent customer business data:

1. **Base Environment (`.env`):**
   - Located in the application root in development, or inside `process.resourcesPath` when packaged.
   - Contains database connection parameters (`PGHOST`, `PGPORT`, `PGDATABASE`, `PGUSER`, `PGPASSWORD`, `PGSSL`).
2. **Persistent User Data Directory (`server/dataPath.js`):**
   - **Windows:** `%APPDATA%\ONAM` (e.g., `C:\Users\<Username>\AppData\Roaming\ONAM`).
   - **macOS / Linux:** `~/Library/Application Support/ONAM` or `~/.config/ONAM`.
   - Contains runtime persistent files:
     - `config.json` (Bill design settings, GSTIN, store address, feature flags).
     - `backups/` (Automated daily snapshots and manual `.onambackup` archives).
     - `logs/` (Audit logs, feature flag changes, update journals).
     - Local JSON fallback stores (`cash_closings_store.json`, `expenses_store.json`, `product_edits_store.json`, `staff_store.json`, `stock_movements_store.json`).
3. **Placeholder Shielding:**
   - `server/dataPath.js:isPlaceholder()` detects dummy values (such as `your_supabase_project_id`, `[YOUR_PASSWORD]`) and prevents them from clobbering active database configurations.

---

## 7. Windows Desktop Packaging & Installer Architecture

Packaging is governed by `scripts/buildSafe.js` and `package.json`:

- **Packaging Tool:** `electron-builder` v26.15.3.
- **Target Specification:** Windows 64-bit executable (`win: { target: ["nsis"], arch: ["x64"] }`).
- **Installer Framework:** NSIS (Nullsoft Scriptable Install System).
- **Installer Settings:**
  - `oneClick: false` (Allows the user to customize the installation destination directory).
  - `allowToChangeInstallationDirectory: true`.
  - `createDesktopShortcut: true`.
  - `createStartMenuShortcut: true`.
  - `shortcutName: "ONAM"`.
- **Safe Build Boundary:**
  - `scripts/buildSafe.js` requires explicit confirmation (`CONFIRM_BUILD=1`).
  - Prior to compiling a new installer, existing `dist/*.exe` installers are automatically moved into `dist/archive/` with SHA-256 deduplication to prevent storage exhaustion.
  - The build script strictly prohibits modifying any installed application in `%LOCALAPPDATA%\Programs\ONAM`.
