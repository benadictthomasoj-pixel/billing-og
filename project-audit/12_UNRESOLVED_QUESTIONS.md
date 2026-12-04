# BILLING LOGICS / ONAM POS — UNRESOLVED QUESTIONS, TECHNICAL DEBT & EDGE CASES

**Document ID:** `AUDIT-12-RISK`  
**Target Application:** ONAM (`retail-pos-inventory-system`)  
**Version:** `1.0.15`  
**Classification:** `[INFERRED]` Critical Architecture Findings & Recommendations  

---

## 1. Technical Debt & Architectural Ambiguities

During the exhaustive read-only inspection of the ONAM codebase, seven architectural questions, legacy remnants, and edge-case behaviors were identified. These findings require stakeholder clarification before executing a future production rewrite or enterprise migration.

---

### Item 1: Hybrid Persistence Divergence (PostgreSQL vs Local JSON Stores)
- **Observation:** The application employs a hybrid storage pattern. While PostgreSQL 16 is the primary database, several domain services (`cashClosingService.js`, `expenseService.js`, `staffService.js`, `stockMovementService.js`) also maintain local JSON files in `server/dataPath.js:getDataDir()` (`cash_closings_store.json`, `expenses_store.json`, `staff_store.json`, etc.).
- **Potential Risk:** If external database administration scripts or background migrations insert, update, or delete records directly in PostgreSQL, the corresponding JSON stores will fall out of synchronization, leading to UI discrepancies on desktop restarts.
- **Architectural Question:** What was the intended role of these JSON files? Were they temporary staging buffers during the transition from SQLite/Supabase to PostgreSQL, or are they an intentional local cache?
- **Migration Recommendation:** For the Angular + C# ASP.NET Core target, **eliminate all secondary JSON stores**. Make PostgreSQL the sole, authoritative source of truth.

---

### Item 2: Legacy Supabase Adapter & Cloud Sync Dead Code
- **Observation:** The codebase contains `server/supabaseAdapter.js` (34 KB), references in `server/db.js`, and a legacy configuration file `.env.supabase.old`.
- **Potential Risk:** In v1.0.15, the local PostgreSQL connection pool is fully established and operational. However, if database credentials fail, `server/db.js` attempts to fall back to the Supabase client. If cloud sync is not actively configured, this causes confusing console warnings or connection timeouts.
- **Architectural Question:** Is cloud synchronization via Supabase still a desired feature for multi-store reporting, or has ONAM permanently pivoted to a local-only PostgreSQL architecture?
- **Migration Recommendation:** If multi-store cloud sync is desired, implement a dedicated, secure background synchronization service in ASP.NET Core rather than relying on a legacy fallback adapter.

---

### Item 3: Residual `better-sqlite3` Dependency & Database Artifacts
- **Observation:** `package.json` lists `better-sqlite3: ^11.8.1` as a production dependency, and root contains `pos_store.db` (57 KB) and `pos_store.db-shm` (32 KB).
- **Potential Risk:** `better-sqlite3` requires native C++ compilation during `npm install`, which frequently causes packaging failures on Windows machines lacking Visual Studio C++ Build Tools. However, the runtime server (`server.js`) connects exclusively to PostgreSQL.
- **Architectural Question:** Does any active production workflow rely on `pos_store.db`?
- **Migration Recommendation:** Safely remove `better-sqlite3` and delete legacy `.db` files to streamline build times and eliminate native compilation dependencies.

---

### Item 4: Five-Level MLM Dividend Engine — Product Identity Ambiguity
- **Observation:** `server/commissionEngine.js` implements a 5-generation MLM commission calculation engine, and the database contains `commissions` and `payouts` tables. In v1.0.15, this entire subsystem is disabled by default via `server/featureFlags.js` (`MLM_FEATURE_ENABLED: false`).
- **Potential Risk:** MLM logic introduces complexity into checkout transactions, including dividend pool deductions, upline lineage lookups, and Khata commission locking.
- **Architectural Question:** Is ONAM intended strictly as a standard retail store POS (supermarkets, pharmacies), or is the MLM subsystem intended for direct-selling commercial distributions?
- **Migration Recommendation:** Decouple the MLM commission engine into an optional plug-in module or separate microservice. In the core retail POS C# solution, keep the checkout pipeline clean and focused on standard retail accounting.

---

### Item 5: Customer Wallet Column Discrepancy
- **Observation:** Migration `20261107_remove_wallet_feature.sql` removed customer wallet UI controls from the frontend, transitioning customer balances to standard Khata credit ledgers. However, the `users` table still maintains a `wallet_balance BIGINT DEFAULT 0` column.
- **Potential Risk:** New developers might mistakenly write logic against `users.wallet_balance` instead of querying unpaid invoice balances via `invoices.balance_due`.
- **Architectural Question:** Should `wallet_balance` be formally deprecated and dropped from the schema in the next migration?
- **Migration Recommendation:** Maintain customer credit exclusively through the normalized `invoices` and `invoice_payments` tables. Drop `users.wallet_balance` during the EF Core entity modeling phase.

---

### Item 6: Offline-to-Online Inventory Race Conditions
- **Observation:** The client-side IndexedDB queue (`public/js/offlineQueue.js`) allows cashiers to bill items while offline. When connectivity is restored, `public/js/offlineSync.js` replays queued bills against the backend.
- **Potential Risk:** If multiple cashiers bill the same limited-stock item while offline, replaying the offline transactions online will cause the product's inventory stock to become negative (`stock < 0`).
- **Architectural Question:** What is the preferred store policy when offline sales exceed physical stock? Should the system allow negative stock (representing backordered inventory), or should the replay reject the bill and alert the cashier?
- **Migration Recommendation:** Implement explicit business rules for offline stock depletion: allow negative inventory with an automated *"Negative Stock Audit Alert"* flag in `stock_movements`.

---

### Item 7: Multi-Till / Multi-Counter Store Scalability
- **Observation:** Currently, invoice numbers are generated sequentially (`INV-YYYYMMDD-XXXXX`), and drawer closing assumes a single cash till per day (`cash_closings`).
- **Potential Risk:** If a larger supermarket deploys multiple cashier terminals connected to the same local PostgreSQL database, simultaneous checkouts will conflict on sequential bill numbering, and drawer cash reconciliation will combine all cashiers into one till.
- **Architectural Question:** Does the client plan to operate multi-counter stores with separate physical cash drawers per cashier?
- **Migration Recommendation:** Introduce a `terminal_id` or `counter_id` concept into `invoices` and `cash_closings`. Partition invoice numbers as `INV-{TerminalId}-{YYYYMMDD}-{Sequence}` to allow concurrent, conflict-free multi-till operation.

---

### Item 8: Bootstrap Admin PIN Test Drift (2307 vs 1976)
- **Observation:** In `test/adminStaffPortalsAndExpensesTest.js` (Lines 99-105), the test suite expects a historical bootstrap PIN of `2307`. However, in accordance with Admin security specifications, the production default Admin password and PIN were standardized to `1976` in `server/services/staffService.js` and `server/routes/auth.js`.
- **Potential Risk:** Running the entire global test suite (`npm test`) sequentially triggers a failure in `adminStaffPortalsAndExpensesTest.js` because `staff_store.json` is seeded with hash for `1976`, not `2307`. Meanwhile, the dedicated newer security test suite `test/adminSecurityAndInventoryEditingTest.js` passes 100% against `1976`.
- **Architectural Question:** Should legacy test suites be updated to use the configured credentials rather than hardcoded bootstrap pins?
- **Migration Recommendation:** In the C# test suite, inject test credentials through `WebApplicationFactory` configuration rather than hardcoding credentials inside individual test cases.
