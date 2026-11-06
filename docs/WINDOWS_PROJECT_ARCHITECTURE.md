# ONAM Windows Project Architecture

## 1. Official Target Platform
- **Target OS:** Windows 10 (64-bit) & Windows 11 (64-bit)
- **Runtime Environment:** Electron Desktop Shell (`electron/main.js`) + Node.js/Express Backend (`server.js`)
- **Frontend Stack:** Pure Vanilla JavaScript (ES6+), HTML5, CSS3 (No heavyweight frontend frameworks, zero build step for client assets)
- **Primary Architecture:** Offline-first Retail Billing, Inventory Management, Khata Ledger, Expense Tracking, and Dual-Role Portals (Admin & Staff)

---

## 2. Application Entry Points
- **Desktop Entry Point:** [`electron/main.js`](file:///Users/benadict/Documents/antigravity%20projects/billing%20logic/electron/main.js)
  - Configures BrowserWindow (1280x800 default, 1024x768 minimum)
  - Resolves Windows persistent user data directory: `%APPDATA%\ONAM`
  - Spawns and manages Express server background child process or in-process server
  - Handles window lifecycle, single instance lock, and clean shutdown
- **Backend Entry Point:** [`server.js`](file:///Users/benadict/Documents/antigravity%20projects/billing%20logic/server.js)
  - Initializes Express application on port 3000 (or `PORT` env)
  - Configures JSON/urlencoded body parsing, CORS, static file serving (`public/`)
  - Mounts API routes under `/api/...` and `/api/v1/...`
  - Initializes scheduled automated daily backups via `node-cron`

---

## 3. Frontend Architecture (`public/`)
- **Main Shell & UI:** [`public/index.html`](file:///Users/benadict/Documents/antigravity%20projects/billing%20logic/public/index.html)
  - Navigation tabs: POS / Billing, Customers, Products / Inventory, Expenses, Daily Sales, Reports, Settings, Portals
- **POS & Billing:** [`public/js/pos.js`](file:///Users/benadict/Documents/antigravity%20projects/billing%20logic/public/js/pos.js)
  - Product scanning, cart management, instant item discounts
  - Inclusive GST calculation display
  - Payment modes: Cash, UPI, Card, Khata (Credit), Split Payments
  - Thermal receipt printing and PDF generation ([`public/js/receipt.js`](file:///Users/benadict/Documents/antigravity%20projects/billing%20logic/public/js/receipt.js))
- **Customer Management & Khata:** [`public/js/customers.js`](file:///Users/benadict/Documents/antigravity%20projects/billing%20logic/public/js/customers.js)
  - Customer directory, search by phone/name, khata outstanding dues
  - Dues settlement via FIFO allocation
- **Product & Inventory:** [`public/js/inventory.js`](file:///Users/benadict/Documents/antigravity%20projects/billing%20logic/public/js/inventory.js)
  - Stock addition, stock adjustments, batch/expiry tracking, low stock alerts
- **Expenses & Cash Closing:** [`public/js/expenses.js`](file:///Users/benadict/Documents/antigravity%20projects/billing%20logic/public/js/expenses.js)
  - Daily shop expense logging (tea/refreshments, electricity, repairs, delivery, staff advance)
  - Cash closing calculator (Opening Cash + Cash Sales - Cash Expenses = Expected Drawer Cash)
- **Authentication & Role Switching:** [`public/js/auth.js`](file:///Users/benadict/Documents/antigravity%20projects/billing%20logic/public/js/auth.js)
  - Staff / Admin login modal, session persistence, role badge display

---

## 4. Backend Routing & Core Modules (`server/`)
- **Billing API:** [`server/routes/billing.js`](file:///Users/benadict/Documents/antigravity%20projects/billing%20logic/server/routes/billing.js)
  - Checkout processing with transactional stock deduction
  - Invoice generation, inclusive GST calculations, idempotency checking (`client_txn_id`)
- **Customers API:** [`server/routes/customers.js`](file:///Users/benadict/Documents/antigravity%20projects/billing%20logic/server/routes/customers.js)
  - Profile CRUD, Khata transaction history, dues settlement
- **Expenses API:** [`server/routes/expenses.js`](file:///Users/benadict/Documents/antigravity%20projects/billing%20logic/server/routes/expenses.js)
  - Expense creation, categories, staff recording, admin expense summaries
- **Daily Sales & Cash Closing API:** [`server/routes/sales.js`](file:///Users/benadict/Documents/antigravity%20projects/billing%20logic/server/routes/sales.js)
  - Daily sales reconciliation, tender breakdown (Cash, UPI, Card, Khata)
- **Settings & Feature Controls:** [`server/routes/settings.js`](file:///Users/benadict/Documents/antigravity%20projects/billing%20logic/server/routes/settings.js)
  - Store profile, invoice customization, feature flag toggles
- **Software Updates:** [`server/routes/updates.js`](file:///Users/benadict/Documents/antigravity%20projects/billing%20logic/server/routes/updates.js) & [`server/updateEngine.js`](file:///Users/benadict/Documents/antigravity%20projects/billing%20logic/server/updateEngine.js)
  - Dedicated Windows update channel checking `https://github.com/benadictthomasoj-pixel/ONAM-updates-for-Windows`

---

## 5. Database Architecture
- **Adapter Layer:** [`database/supabaseAdapter.js`](file:///Users/benadict/Documents/antigravity%20projects/billing%20logic/database/supabaseAdapter.js)
  - Universal SQL abstraction supporting PostgreSQL / Supabase with offline SQLite fallback
  - Parametrized query translation ($1 -> ?, ANY($1) array unnesting)
- **Local Fallback:** [`database/sqlite.js`](file:///Users/benadict/Documents/antigravity%20projects/billing%20logic/database/sqlite.js)
  - High-performance embedded SQLite database using `better-sqlite3`
  - Automated schema migration scripts in `database/`
- **Data Protection:** Customer data, invoices, and transaction logs persist in `%APPDATA%\ONAM` and are backed up automatically to `backups/`.

---

## 6. Admin vs Staff Portals & Financial Privacy
- **Staff Role Permissions:**
  - Can perform: New billing, customer registration, product search, stock additions, daily sales review, expense recording, cash closing.
  - **Financial Privacy Guard:** Staff are strictly blocked from viewing business profit, gross profit, net profit margins, product cost prices, total business operating expenses, and admin financial P&L reports.
- **Admin Role Permissions:**
  - Complete business visibility: Full P&L reports, purchase cost analytics, profit margins, expense breakdown, store settings, feature controls.

---

## 7. Feature Controls & MLM Flags
- **Module:** [`server/featureFlags.js`](file:///Users/benadict/Documents/antigravity%20projects/billing%20logic/server/featureFlags.js)
- **Flags:**
  - `MLM_FEATURE_ENABLED`: `false` (Default OFF)
  - `CUSTOMER_NETWORK_ENABLED`: `false` (Default OFF)
- **Design Invariant:** Both features remain fully implemented in the source code but dormant. The shop owner can activate them anytime via **Settings → Customise** without code changes or rebuilding.

---

## 8. Windows Packaging & Automatic Updates
- **Packaging Config:** [`platforms/windows/electron-builder.json`](file:///Users/benadict/Documents/antigravity%20projects/billing%20logic/platforms/windows/electron-builder.json)
  - Generates NSIS 64-bit installer (`ONAM Setup <version>.exe`) and unpacked binaries (`dist/windows/win-unpacked/ONAM.exe`).
  - RFC 3161 timestamping authority integration.
- **Update Verification:**
  - Manifest cryptographic verification via Ed25519 signatures (`official_release_2026.pub`).
  - Preflight validation of staged Windows runtimes before activation.
  - Safe rename with retry to handle Windows file locking (`EPERM`/`EBUSY`).
- **Release Directory:** `dist/windows/`
  - Retains all unique Windows release packages (`ONAM-1.0.1-win.zip` through `ONAM-1.0.10-win.zip`).

---

## 9. Protected Items (NEVER DELETE)
1. **Production Databases & Records:** `backups/`, `.db` files, transaction logs.
2. **Ed25519 Signing Keys:** `*.pub`, `*.key` update verification keys.
3. **Windows Releases & Manifests:** `dist/windows/*.zip`, `manifest.json`, `manifest.sig`.
4. **Historical Windows Archives:** `dist/archive/*-win-*.zip` and corresponding `.json` sidecars.
5. **Business Logic & Retail Engine:** Financial formulas, GST calculation, FIFO Khata settlement.

