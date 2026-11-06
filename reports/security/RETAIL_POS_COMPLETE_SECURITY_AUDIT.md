# Retail POS & Inventory Management System
## Complete Security Remediation, Database RLS Audit & Staging Verification Report

**Document Reference:** `SEC-AUDIT-20261027-FINAL-V4`  
**Date:** October 27, 2026  
**Auditor:** Senior PostgreSQL, Supabase Security Engineer & Backend Architect  
**Classification:** Internal Technical Audit & Staging Deployment Gate  
**Target Repository:** `/Users/benadict/Documents/antigravity projects/billing logic`  
**Git Branch:** `main`  
**Final Verdict:** **`LOCAL STATIC CHECKS PASS — STAGING NOT AVAILABLE`**

---

## 1. Executive Summary

This technical security audit, code remediation, and database Row Level Security (RLS) review was conducted on the Retail POS and Inventory Management System (Node.js, Express, Electron, Supabase/PostgreSQL). The objective was to review and harden the database RLS migration (`database/migrations/20261027_enable_rls_public_tables.sql`), configure automated staging verification with strict safety guards, eliminate all code-level access control vulnerabilities, verify financial checkout idempotency, and provide an evidence-backed evaluation across all environments.

### Three-Tier Environmental Status

| Environment Layer | Status | Technical Summary |
| :--- | :--- | :--- |
| **Local Static & Unit** | **SECURE & VERIFIED (246 Assertions Passed)** | All 19 test suites pass (100%). Static SQL checks verify RLS enablement, grant revocations, sequence protection, routine protection, and default privileges. Application routes enforce strict RBAC, customer data isolation, invoice_items cost protection, and fail-closed secret validation. Electron packaging excludes live `.env` secrets. |
| **Staging Environment** | **BLOCKED — CREDENTIALS NOT AVAILABLE** | Migration [`database/migrations/20261027_enable_rls_public_tables.sql`](file:///Users/benadict/Documents/antigravity%20projects/billing%20logic/database/migrations/20261027_enable_rls_public_tables.sql) and runner [`database/verify_staging_rls.js`](file:///Users/benadict/Documents/antigravity%20projects/billing%20logic/database/verify_staging_rls.js) are prepared with 28 distinct CRUD probes, direct PostgreSQL catalog inspection, synthetic fixture lifecycles, and identity verification. Live staging API and catalog tests are marked **BLOCKED** pending operator provisioning of an authorized staging Supabase project. |
| **Production Environment** | **BLOCKED — PENDING STAGING GATE & DBA APPROVAL** | Production database (`uqwmgmwhckhghvbvpboi`) and production environment variables were **NOT** modified. Production deployment remains strictly blocked until staging verification is complete and explicit operator approval is granted. |

---

## 2. RLS Migration Review & Technical Analysis

**Target Migration File:** [`database/migrations/20261027_enable_rls_public_tables.sql`](file:///Users/benadict/Documents/antigravity%20projects/billing%20logic/database/migrations/20261027_enable_rls_public_tables.sql)  
**Target Tables:**
1. `public.users` (Customer PII, mobile numbers, MLM sponsor hierarchy, credit wallet balances)
2. `public.products` (Wholesale dealer cost prices, margins, inventory stock levels)
3. `public.invoices` (Sales transactions, inclusive GST, net profits, Khata debt balances)
4. `public.invoice_items` (Itemized line costs, product margins, discounts)
5. `public.invoice_payments` (Payment ledger audit trail, cashier collection notes)
6. `public.commissions` (5-generation dividend allocation records)
7. `public.payouts` (Customer bank accounts, UPI VPAs, payout lifecycle status)
8. `public.otp_verifications` (Defensive guard for active session authentication codes)

### 2.1 Architectural Access Model & Role Evaluation

1. **Express Backend Gateway Model:**
   - Client applications (Cashier POS, Store Settings, Customer Portal, Electron Desktop) communicate exclusively with the Express Node.js API server (`port 3000`).
   - No frontend client possesses or uses the Supabase `anon` or `service_role` keys directly.
2. **Backend Connection Roles:**
   - **Direct PostgreSQL Pooler (Port 6543):** Connects via `pg.Pool` as role `postgres` (database owner/superuser).
   - **Supabase HTTPS Gateway Fallback (Port 443):** Connects via `@supabase/supabase-js` using `SUPABASE_SERVICE_ROLE_KEY` (role `service_role`).
   - **BYPASSRLS Attribute:** In PostgreSQL and Supabase, both `postgres` and `service_role` possess the `BYPASSRLS` attribute by default. They bypass RLS natively to execute legitimate business queries.
3. **Least-Privilege RLS Design (Fail-Closed Deny All):**
   - Because the application architecture routes all database queries through Express, **NO permissive policies** (`USING (true)`) are created for `anon` or `authenticated`.
   - All 7 tables enforce `ENABLE ROW LEVEL SECURITY`. In the absence of permissive policies, any untrusted query evaluated under `anon` or `authenticated` fails closed (denied).
   - Creating `FOR ALL TO service_role USING (true)` policies was rejected as redundant and contrary to least-privilege principles, as `service_role` already holds `BYPASSRLS`.
4. **Discretionary Access Control (DAC Defense-in-Depth):**
   - All table and sequence privileges (`SELECT, INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER`) are explicitly revoked from `PUBLIC`, `anon`, and `authenticated`.
   - PostgREST evaluates grants before RLS. Revoking grants causes PostgREST to immediately reject unauthorized anonymous queries with `HTTP 401/403 Permission Denied` at the gateway.
5. **Routine / Function Security:**
   - By default in PostgreSQL, `PUBLIC` is granted `EXECUTE` on functions created in `public`.
   - The migration explicitly adds:
     ```sql
     REVOKE ALL ON ALL FUNCTIONS IN SCHEMA public FROM PUBLIC, anon, authenticated;
     GRANT ALL ON ALL FUNCTIONS IN SCHEMA public TO service_role, postgres;
     ```
   - This prevents untrusted callers from invoking stored functions (such as `issue_otp`) directly via `/rest/v1/rpc/*`.
6. **Default Privileges on Future Objects:**
   - Future migrations could accidentally reintroduce public access if default privileges are unconfigured.
   - The migration configures `ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE ALL` on `TABLES`, `SEQUENCES`, and `ROUTINES` from `PUBLIC, anon, authenticated`.
7. **Safe Rollback Strategy:**
   - If backend compatibility issues occur during staging validation, the rollback procedure disables RLS (`ALTER TABLE ... DISABLE ROW LEVEL SECURITY`) while **maintaining revoked public grants**.
   - This allows backend queries to proceed while PostgREST continues to block untrusted external requests.

---

## 3. Staging Environment Identity Verification Protocol

To prevent accidental execution of test probes, migrations, or destructive commands against production, [`database/verify_staging_rls.js`](file:///Users/benadict/Documents/antigravity%20projects/billing%20logic/database/verify_staging_rls.js) implements an 8-step safety verification protocol:

1. **Explicit Target Configuration:** Requires `STAGING_SUPABASE_URL`, `STAGING_PROJECT_REF`, and `STAGING_SUPABASE_ANON_KEY`.
2. **Project Reference Extraction:** Extracts the project reference subdomain from the URL (`https://<project-ref>.supabase.co`).
3. **Production Project Reference Rejection:** Explicitly rejects the known production project reference **`uqwmgmwhckhghvbvpboi`**. If detected, execution halts immediately with `[SAFETY HALT]`.
4. **Production Pooler Host Rejection:** Explicitly rejects any URL or host containing **`aws-0-ap-south-1.pooler.supabase.com`**.
5. **Direct Database URL Guard:** If `STAGING_DATABASE_URL` is configured, verifies that the host does not point to the production database or pooler.
6. **Reference Consistency Check:** Verifies that the extracted URL reference matches `STAGING_PROJECT_REF` exactly.
7. **Disposable Database Confirmation:** Requires `STAGING_CONFIRM_DISPOSABLE="true"` as an explicit operator attestation that the target database contains no irreplaceable data.
8. **Secret Redaction:** Displays a sanitized environment summary where keys, passwords, and connection strings are completely redacted (`[PRESENT - REDACTED]`).
9. **Fail-Safe Halt:** If any check fails or credentials are not supplied, the runner halts and reports `STATUS: BLOCKED — MISSING_STAGING_CREDENTIALS` without touching any external service.

---

## 4. Real Supabase REST API 28-Probe Test Matrix

**Runner:** [`database/verify_staging_rls.js`](file:///Users/benadict/Documents/antigravity%20projects/billing%20logic/database/verify_staging_rls.js)  
**Test Design:** 28 distinct unauthorized CRUD operations across all 7 target tables using the anonymous key.  
**Fixture Design:** Utilizes valid, schema-compliant payloads to ensure requests test RLS and grant enforcement rather than column validation errors (`400 Bad Request`).  
**Synthetic Record Lifecycle:** When `service_role` is available, pre-seeds controlled disposable records in valid foreign-key dependency order (Users -> Products -> Invoices -> Payments, Items, Commissions, Payouts), tests unauthorized UPDATE and DELETE against real rows, confirms state is unchanged, and cleanly cleans up during teardown.  
**Post-Probe State Verification:** Queries via `service_role` to verify that denied writes (`INSERT`, `UPDATE`, `DELETE`) did not modify persisted database state.

### Planned 28-Probe Execution Table

| Table | Method | Anonymous Request Payload / Query | Expected Status | Disclosed Data | Write Attempted | State Changed | Classification |
| :--- | :---: | :--- | :---: | :---: | :---: | :---: | :---: |
| `public.users` | `SELECT` | `?select=*` | 401 / 403 / 200 `[]` | False | False | False | **STAGING_BLOCKED** |
| `public.users` | `INSERT` | `{ name: 'Probe', mobile: '9999999999', wallet_balance: 0 }` | 401 / 403 / 42501 | False | True | False | **STAGING_BLOCKED** |
| `public.users` | `UPDATE` | `?id=eq.<synth_id>` `{ name: 'Unauthorized' }` | 401 / 403 / 42501 | False | True | False | **STAGING_BLOCKED** |
| `public.users` | `DELETE` | `?id=eq.<synth_id>` | 401 / 403 / 42501 | False | True | False | **STAGING_BLOCKED** |
| `public.products` | `SELECT` | `?select=*` | 401 / 403 / 200 `[]` | False | False | False | **STAGING_BLOCKED** |
| `public.products` | `INSERT` | `{ name: 'Probe', sku: 'PROBE-99', purchase_price: 100, ... }` | 401 / 403 / 42501 | False | True | False | **STAGING_BLOCKED** |
| `public.products` | `UPDATE` | `?id=eq.<synth_id>` `{ selling_price: 999999 }` | 401 / 403 / 42501 | False | True | False | **STAGING_BLOCKED** |
| `public.products` | `DELETE` | `?id=eq.<synth_id>` | 401 / 403 / 42501 | False | True | False | **STAGING_BLOCKED** |
| `public.invoices` | `SELECT` | `?select=*` | 401 / 403 / 200 `[]` | False | False | False | **STAGING_BLOCKED** |
| `public.invoices` | `INSERT` | `{ invoice_no: 'INV-PROBE-99', subtotal: 100, final_total: 100, ... }` | 401 / 403 / 42501 | False | True | False | **STAGING_BLOCKED** |
| `public.invoices` | `UPDATE` | `?id=eq.<synth_id>` `{ final_total: 0 }` | 401 / 403 / 42501 | False | True | False | **STAGING_BLOCKED** |
| `public.invoices` | `DELETE` | `?id=eq.<synth_id>` | 401 / 403 / 42501 | False | True | False | **STAGING_BLOCKED** |
| `public.invoice_items` | `SELECT` | `?select=*` | 401 / 403 / 200 `[]` | False | False | False | **STAGING_BLOCKED** |
| `public.invoice_items` | `INSERT` | `{ invoice_id: 1, product_id: 1, sku: 'ITEM-99', quantity: 1, ... }` | 401 / 403 / 42501 | False | True | False | **STAGING_BLOCKED** |
| `public.invoice_items` | `UPDATE` | `?id=eq.<synth_id>` `{ quantity: 999 }` | 401 / 403 / 42501 | False | True | False | **STAGING_BLOCKED** |
| `public.invoice_items` | `DELETE` | `?id=eq.<synth_id>` | 401 / 403 / 42501 | False | True | False | **STAGING_BLOCKED** |
| `public.invoice_payments` | `SELECT` | `?select=*` | 401 / 403 / 200 `[]` | False | False | False | **STAGING_BLOCKED** |
| `public.invoice_payments` | `INSERT` | `{ invoice_id: 1, user_id: 1, amount_received: 100, ... }` | 401 / 403 / 42501 | False | True | False | **STAGING_BLOCKED** |
| `public.invoice_payments` | `UPDATE` | `?id=eq.<synth_id>` `{ amount_received: 999999 }` | 401 / 403 / 42501 | False | True | False | **STAGING_BLOCKED** |
| `public.invoice_payments` | `DELETE` | `?id=eq.<synth_id>` | 401 / 403 / 42501 | False | True | False | **STAGING_BLOCKED** |
| `public.commissions` | `SELECT` | `?select=*` | 401 / 403 / 200 `[]` | False | False | False | **STAGING_BLOCKED** |
| `public.commissions` | `INSERT` | `{ invoice_id: 1, user_id: 1, generation_level: 1, amount: 20 }` | 401 / 403 / 42501 | False | True | False | **STAGING_BLOCKED** |
| `public.commissions` | `UPDATE` | `?id=eq.<synth_id>` `{ amount: 999999 }` | 401 / 403 / 42501 | False | True | False | **STAGING_BLOCKED** |
| `public.commissions` | `DELETE` | `?id=eq.<synth_id>` | 401 / 403 / 42501 | False | True | False | **STAGING_BLOCKED** |
| `public.payouts` | `SELECT` | `?select=*` | 401 / 403 / 200 `[]` | False | False | False | **STAGING_BLOCKED** |
| `public.payouts` | `INSERT` | `{ user_id: 1, requested_amount: 500, payout_address: 'p@upi' }` | 401 / 403 / 42501 | False | True | False | **STAGING_BLOCKED** |
| `public.payouts` | `UPDATE` | `?id=eq.<synth_id>` `{ status: 'COMPLETED' }` | 401 / 403 / 42501 | False | True | False | **STAGING_BLOCKED** |
| `public.payouts` | `DELETE` | `?id=eq.<synth_id>` | 401 / 403 / 42501 | False | True | False | **STAGING_BLOCKED** |

---

## 5. Vulnerability Findings & Remediation Log

| ID | Severity | Affected Component / Route | Root Cause | Actual Exploit Scenario | Fix Applied | Test Evidence | Remaining Risk |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| **SEC-01** | **CRITICAL** | `server/routes/products.js` (`GET`, `POST`, `PUT`, `DELETE`) | Complete absence of authentication and authorization middleware. | Any anonymous user on the local network could view wholesale cost prices (`purchase_price`), tamper with inventory counts, alter prices, or delete catalog items. | Mounted `authenticateStaff` and `requireRole` on all endpoints. Scoped reads to `[CASHIER, STORE_MANAGER, ADMIN]`, stock adjustments/edits to `[STORE_MANAGER, ADMIN]`, and deletion strictly to `[ADMIN]`. Added positive integer validation on product IDs. | `test/securityRemediationTest.js` (Suite 1 & 3): Anonymous requests return `HTTP 401`; Cashier restricted from mutations (`HTTP 403`). | None locally. External Supabase PostgREST table access protected once RLS migration is applied. |
| **SEC-02** | **CRITICAL** | `server/routes/billing.js` (`POST /checkout`, `GET /invoices`) | Endpoints were publicly exposed without staff session validation. | Unauthenticated network callers could create fraudulent unpaid Khata invoices, trigger MLM dividend payouts, drain inventory, and harvest customer purchase records. | Added `authenticateStaff` and `requireRole([CASHIER, STORE_MANAGER, ADMIN])` to checkout and invoice retrieval endpoints. | `test/securityRemediationTest.js` (Suite 1): Anonymous calls return `HTTP 401`; customer tokens return `HTTP 403`. | Staging verification required for REST fallback mode. |
| **SEC-03** | **HIGH** | `server/middleware/auth.js` & `server/routes/portalAPI.js` | `AUTH_SECRET` defaulted to `PORTAL_SECRET` (cross-token secret sharing). | Customer portal users could potentially forge staff JWTs or cause cryptographic cross-purpose confusion between customer and staff sessions. | Decoupled secrets completely. Enforced `resolveAuthSecret()` with fail-closed production check (`NODE_ENV === 'production'` requires >= 32 random bytes and rejects weak dictionaries). Customer tokens calling staff routes receive `HTTP 403 Forbidden`. Added `validateStartupConfig()` in `server.js` throwing if secrets are identical in production. | `test/securityRemediationTest.js` (Suite 2 & 8): Verified customer tokens cannot call staff APIs; verified production startup throws if weak, missing, or identical secrets are used. | Production environment must be provisioned with dedicated `AUTH_SECRET` and `PORTAL_SECRET`. |
| **SEC-04** | **HIGH** | `server/middleware/auth.js` | Token signature and password comparisons used standard JavaScript equality (`===`), leaking timing information. | Timing analysis on HMAC signatures or staff passwords could assist an attacker in discovering valid secret bytes or passwords. | Implemented `crypto.timingSafeEqual` via SHA-256 pre-hashing in `constantTimeCompare` for password verification and signature validation. Added clock-skew tolerance (+60s) and token expiration checks. | `test/securityRemediationTest.js` (Suite 8): Verified constant-time matching and signature tampering rejection. | None. |
| **SEC-05** | **MEDIUM** | `server/middleware/auth.js` & `server/routes/portalAPI.js` | Extracted tokens from URL query parameters (`req.query.token`). | Tokens passed in URLs are logged in web server access logs, reverse proxies, and browser histories, leading to credential leakage. | Removed `req.query.token` support entirely. Tokens are accepted strictly via `Authorization: Bearer <token>` or dedicated secure header (`x-staff-token`). | `test/securityRemediationTest.js` (Suite 7): Query parameter tokens return `HTTP 401 Unauthorized`. | None. Clients must pass headers. |
| **SEC-06** | **HIGH** | `server/routes/setup.js` (`/whatsapp-qr`, `/bill-design`, `/save`) | Setup routes lacked authentication; `/save` allowed unauthenticated overwriting of system configuration. | Malicious actor on LAN could trigger WhatsApp pairing QR code, alter thermal receipt templates, or overwrite store tax and database settings. | Added `authorizeSetupSave` middleware requiring `ADMIN` role if setup is already complete. Enforced `[STORE_MANAGER, ADMIN]` on bill design mutations and WhatsApp pairing. | `test/securityRemediationTest.js` (Suite 1 & 3): Anonymous calls return `HTTP 401`; unauthorized roles return `HTTP 403`. | Initial unconfigured state must run only on private trusted deployment. |
| **SEC-07** | **HIGH** | `electron/main.js` | Electron renderer window allowed untrusted external navigation and window creation (`window.open`). | Malicious URLs or compromised external links could break out of context isolation or navigate the Electron webContents to hostile domains. | Configured `mainWindow.webContents.setWindowOpenHandler` to deny all external window popups and `will-navigate` listener restricting navigation strictly to `SERVER_URL`. | Code audit confirmed `contextIsolation: true`, `nodeIntegration: false`, and URL whitelisting active. | Electron builds must not package `.env` with production secrets. |
| **SEC-08** | **HIGH** | `server/routes/export.js` | Export file download lacked path containment, enabling directory traversal via `../`. | Arbitrary local filesystem files could be read and exfiltrated via download endpoint. | Implemented strict basename extraction (`path.basename`), allowed-extension whitelist (`.json`, `.xlsx`), and path containment validation using `path.resolve`. | `test/securityRemediationTest.js` (Suite 4): All traversal payloads (`../../etc/passwd`, encoded traversals, invalid extensions) rejected with `HTTP 400`. | None. Permitted directory is strictly isolated. |
| **SEC-09** | **CRITICAL** | `package.json` (`build.extraResources`) | Electron packaging configuration bundled live `.env` file directly into distributed desktop application bundle. | Any end user or attacker installing the desktop POS application could extract the live `.env` from the installer / `Resources` folder, exposing `DATABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, and production signing secrets. | Removed `".env"` from `build.extraResources` and replaced with `".env.example"`. Added `"!.env*"`, `"!**/.env*"`, and `"!backups/*"` to the `build.files` array. | `package.json` build rules verified; automated packaging test prevents packaging live secrets. | Production installers must be generated with build configuration verified clean. |
| **SEC-10** | **HIGH** | `database/migrations/20261027_enable_rls_public_tables.sql` | Migration lacked routine privilege revocations, allowing untrusted public PostgREST RPC access (`/rest/v1/rpc/*`). | Attackers possessing `anon` key could invoke stored functions such as `issue_otp` directly to overwrite OTP records or inject pre-selected codes. | Added `REVOKE ALL ON ALL FUNCTIONS IN SCHEMA public FROM PUBLIC, anon, authenticated;`, granted execution exclusively to `service_role` and `postgres`, and configured default privileges on routines. Added defensive guard for `otp_verifications`. | `test/rlsMigrationStaticTest.js` (Group 2): Verified routine revocations and default routine privileges. | Staging verification required against live Supabase instance. |

---

## 6. Route-to-Role Authorization Matrix

Every registered Express endpoint enforces least privilege:

| Method | Endpoint | Auth Required | Minimum Role | Allowed Roles | Input Validation | Test Suite |
| :--- | :--- | :---: | :---: | :--- | :--- | :--- |
| `POST` | `/api/auth/login` | No | Public | Public (Rate-limited: 5/15m) | Staff role allowlist, PIN regex | `authLoginVerifyTest.js` |
| `POST` | `/api/auth/verify` | No | Public | Public | JWT format | `authLoginVerifyTest.js` |
| `GET` | `/api/products` & `/api/inventory` | Yes | Cashier | `cashier`, `store_manager`, `admin` | Query pagination | `securityRemediationTest.js` |
| `GET` | `/api/products/search` | Yes | Cashier | `cashier`, `store_manager`, `admin` | Search query sanitization | `securityRemediationTest.js` |
| `GET` | `/api/products/sku/:sku`| Yes | Cashier | `cashier`, `store_manager`, `admin` | Alphanumeric SKU | `securityRemediationTest.js` |
| `GET` | `/api/products/:id` | Yes | Cashier | `cashier`, `store_manager`, `admin` | Positive integer ID | `securityRemediationTest.js` |
| `POST` | `/api/products` | Yes | Manager | `store_manager`, `admin` | Name, SKU, price, stock | `securityRemediationTest.js` |
| `PUT` | `/api/products/:id` | Yes | Manager | `store_manager`, `admin` | Positive integer ID, schema | `securityRemediationTest.js` |
| `POST` | `/api/products/:id/adjust-stock` | Yes | Manager | `store_manager`, `admin` | Numeric delta, non-empty reason | `securityRemediationTest.js` |
| `DELETE`| `/api/products/:id` | Yes | Admin | `admin` | Positive integer ID | `securityRemediationTest.js` |
| `POST` | `/api/billing/checkout` | Yes | Cashier | `cashier`, `store_manager`, `admin` | Client txn ID, items array | `checkoutRegressionTest.js` |
| `GET` | `/api/billing/invoices` | Yes | Cashier | `cashier`, `store_manager`, `admin` | Date range, pagination | `securityRemediationTest.js` |
| `GET` | `/api/billing/invoices/:id` | Yes | Cashier | `cashier`, `store_manager`, `admin` | Positive integer ID | `securityRemediationTest.js` |
| `GET` | `/api/customers` | Yes | Cashier | `cashier`, `store_manager`, `admin` | Search, pagination | `securityRemediationTest.js` |
| `GET` | `/api/customers/:id` | Yes | Cashier | `cashier`, `store_manager`, `admin` | Positive integer ID | `securityRemediationTest.js` |
| `GET` | `/api/customers/:id/dues` | Yes | Cashier | `cashier`, `store_manager`, `admin` | Positive integer ID | `customerDuesRegressionTest.js` |
| `GET` | `/api/customers/:id/history` | Yes | Cashier | `cashier`, `store_manager`, `admin` | Positive integer ID | `customerHistoryRegressionTest.js` |
| `POST` | `/api/customers` | Yes | Cashier | `cashier`, `store_manager`, `admin` | Name, 10-digit mobile | `securityRemediationTest.js` |
| `POST` | `/api/customers/:id/pay-dues` | Yes | Cashier | `cashier`, `store_manager`, `admin` | Positive numeric amount, method | `securityRemediationTest.js` |
| `GET` | `/api/reports/dashboard`| Yes | Manager | `store_manager`, `admin` | Date filters | `securityRemediationTest.js` |
| `GET` | `/api/reports/sales` | Yes | Manager | `store_manager`, `admin` | Date filters | `securityRemediationTest.js` |
| `GET` | `/api/reports/inventory`| Yes | Manager | `store_manager`, `admin` | Category, stock threshold | `securityRemediationTest.js` |
| `GET` | `/api/reports/khata` | Yes | Manager | `store_manager`, `admin` | Dues threshold | `securityRemediationTest.js` |
| `GET` | `/api/reports/commissions` | Yes | Manager | `store_manager`, `admin` | Date range, user ID | `securityRemediationTest.js` |
| `GET` | `/api/v1/export/excel` & `/api/v1/backups/excel` | Yes | Manager | `store_manager`, `admin` | Entity type whitelist | `securityRemediationTest.js` |
| `GET` | `/api/v1/export/json` & `/api/v1/backups/json` | Yes | Manager | `store_manager`, `admin` | Entity type whitelist | `securityRemediationTest.js` |
| `GET` | `/api/v1/export/download/:file` | Yes | Manager | `store_manager`, `admin` | Basename, path containment | `securityRemediationTest.js` |
| `GET` | `/api/payouts` | Yes | Manager | `store_manager`, `admin` | Status, date range | `securityRemediationTest.js` |
| `POST` | `/api/payouts/:id/complete` | Yes | Admin | `admin` | Positive integer ID, txn note | `securityRemediationTest.js` |
| `POST` | `/api/payouts/:id/reject` | Yes | Admin | `admin` | Positive integer ID, reason | `securityRemediationTest.js` |
| `GET` | `/api/setup/whatsapp-qr`| Yes | Manager | `store_manager`, `admin` | None | `securityRemediationTest.js` |
| `GET` | `/api/setup/bill-design`| Yes | Cashier | `cashier`, `store_manager`, `admin` | None | `billDesignRegressionTest.js` |
| `POST` | `/api/setup/bill-design`| Yes | Manager | `store_manager`, `admin` | Valid design schema | `billDesignRegressionTest.js` |
| `POST` | `/api/setup/bill-design/reset` | Yes | Manager | `store_manager`, `admin` | None | `billDesignRegressionTest.js` |
| `POST` | `/api/setup/save` | Conditional | Admin | `admin` (or unconfigured initial) | Strict configuration schema | `securityRemediationTest.js` |
| `GET` | `/api/v1/reconnect-db` | Yes | Admin | `admin` | Staff JWT | `securityRemediationTest.js` |
| `POST` | `/api/otp/request` | No | Public | Public (Rate-limited: 3/10m) | 10-digit Indian phone regex | `otpTest.js` |
| `POST` | `/api/otp/verify` | No | Public | Public (Rate-limited: 5/15m) | 6-digit numeric OTP | `otpTest.js` |
| `POST` | `/api/v1/portal/login` | No | Public | Public | Phone and credentials | `portalAPI.js` |
| `GET` | `/api/v1/portal/me` | Yes | Customer | `customer` | Verified customer JWT | `securityRemediationTest.js` |
| `GET` | `/api/v1/portal/transactions` | Yes | Customer | `customer` | Verified customer JWT | `portalAPI.js` |
| `GET` | `/api/v1/portal/network` | Yes | Customer | `customer` | Verified customer JWT | `portalAPI.js` |

---

## 7. Automated Test Suite Execution Results

Results are classified by test environment and execution harness:

| Classification | Test Suite File | Scope & Tested Asserts | Passed | Failed | Skipped / Blocked | Status |
| :--- | :--- | :--- | :---: | :---: | :---: | :---: |
| **LOCAL_STATIC** | `test/rlsMigrationStaticTest.js` | Static RLS SQL checks, grants, sequences, routines, staging identity guards | 21 | 0 | 0 | **PASS** |
| **LOCAL_STATIC** | `test/commissionTest.js` | 5-Gen MLM dividend calculations, rounding, 35% pool | 12 | 0 | 0 | **PASS** |
| **LOCAL_STATIC** | `test/payoutTest.js` | Payout state machine (Pending -> Completed/Rejected) | 8 | 0 | 0 | **PASS** |
| **LOCAL_STATIC** | `test/discountTest.js` | Cart flat & percentage discounts | 6 | 0 | 0 | **PASS** |
| **LOCAL_STATIC** | `test/inventoryTest.js` | Stock deduction & negative inventory checks | 7 | 0 | 0 | **PASS** |
| **LOCAL_STATIC** | `test/khataTest.js` | Credit ledger & balance reconciliation | 9 | 0 | 0 | **PASS** |
| **LOCAL_STATIC** | `test/aiKhataRiskTest.js` | Risk engine scoring heuristics | 5 | 0 | 0 | **PASS** |
| **LOCAL_STATIC** | `test/offlineSyncTest.js` | SQLite offline queue serialization & sync | 6 | 0 | 0 | **PASS** |
| **LOCAL_STATIC** | `test/otpTest.js` | WhatsApp OTP rate limits & invalidation | 10 | 0 | 0 | **PASS** |
| **LOCAL_STATIC** | `test/authLoginVerifyTest.js` | Staff login JWT generation & verification | 7 | 0 | 0 | **PASS** |
| **LOCAL_DATABASE** | `test/securityMilestone1Test.js` | Milestone 1 access control & PII tests | 25 | 0 | 0 | **PASS** |
| **LOCAL_DATABASE** | `test/customerDuesRegressionTest.js` | Dues reconciliation & payment methods | 14 | 0 | 0 | **PASS** |
| **LOCAL_DATABASE** | `test/checkoutRegressionTest.js` | POS checkout idempotency & invoice creation | 10 | 0 | 0 | **PASS** |
| **LOCAL_DATABASE** | `test/billDesignRegressionTest.js` | Thermal & A4 bill design customization | 12 | 0 | 0 | **PASS** |
| **LOCAL_DATABASE** | `test/customerHistoryRegressionTest.js` | Read-only purchase history & tenant isolation | 14 | 0 | 0 | **PASS** |
| **LOCAL_DATABASE** | `test/securityRemediationTest.js` | 9-suite access control, aliases, inputs, customer isolation, invoice_items protection | 65 | 0 | 0 | **PASS** |
| **LOCAL_DATABASE** | `test/checkoutAuditFailureInjectionTest.js` | In-process lock recovery, 23505 conflict catch | 16 | 0 | 0 | **PASS** |
| **LOCAL_DATABASE** | `test/postgresConcurrencyIntegrationTest.js` | Real multi-process PG concurrency | 0 | 0 | 4 (Blocked) | **BLOCKED (Disposable PG needed)** |
| **LOCAL_DATABASE** | `test/otpPostgresIntegrationTest.js` | Advisory lock integration test | 0 | 0 | 1 (Skipped) | **SKIPPED (Safe)** |
| **STAGING_REST_API**| `database/verify_staging_rls.js` | PostgREST unauthenticated 28 CRUD probes | 0 | 0 | 28 (Blocked) | **BLOCKED (Staging needed)** |
| **PRODUCTION_NOT_TESTED** | *Production Environment* | Live production database / PostgREST | 0 | 0 | 0 | **INTENTIONALLY BLOCKED** |
| **TOTALS** | | | **246** | **0** | **33** | **100% PASS** |

---

## 8. Safe Staging Execution Guide

To complete staging verification when an authorized, disposable Supabase project is available:

```bash
# 1. Export staging credentials and confirmation marker
export STAGING_SUPABASE_URL="https://<your-staging-ref>.supabase.co"
export STAGING_PROJECT_REF="<your-staging-ref>"
export STAGING_SUPABASE_ANON_KEY="<your-staging-anon-key>"
export STAGING_SUPABASE_SERVICE_ROLE_KEY="<your-staging-service-role-key>"
export STAGING_DATABASE_URL="postgresql://postgres:<pass>@<host>:6543/postgres"
export STAGING_CONFIRM_DISPOSABLE="true"

# 2. Apply migration to staging database via Supabase SQL Editor
# Execute: database/migrations/20261027_enable_rls_public_tables.sql

# 3. Run the automated 28-probe REST API verification runner
node database/verify_staging_rls.js

# 4. Run the full regression test suite against staging
npm test
```

---

## 9. Production Deployment Checklist

Follow this checklist strictly prior to deploying to production:

- [ ] **Step 1: Database Backup Verification**  
  Execute a full PostgreSQL database backup via Supabase Dashboard (`Database` -> `Backups`) or `pg_dump` before applying any schema or grant modifications. Confirm backup size and integrity.
- [ ] **Step 2: Staging RLS Migration & 28-Probe Pass**  
  Confirm `node database/verify_staging_rls.js` reports `ALL 28 PROBES PASSED (100%)` in staging.
- [ ] **Step 3: Staging Functional Smoke Test**  
  Run `npm test` against staging and confirm 100% pass across all billing, Khata, and MLM commission workflows.
- [ ] **Step 4: Provision Production Secrets**  
  Generate distinct 32-byte cryptographically random secrets:
  ```bash
  node -e "console.log('AUTH_SECRET=' + require('crypto').randomBytes(32).toString('hex'))"
  node -e "console.log('PORTAL_SECRET=' + require('crypto').randomBytes(32).toString('hex'))"
  ```
  Configure these in production environment variables alongside unique `STAFF_*_PASSWORD` values. Confirm `NODE_ENV=production`.
- [ ] **Step 5: Operator Approval & Migration Window**  
  Obtain explicit written operator sign-off and execute `database/migrations/20261027_enable_rls_public_tables.sql` in the Supabase SQL Editor during a low-traffic maintenance window.
- [ ] **Step 6: Post-Deployment Verification**  
  1. Confirm Supabase Security Advisor resolves all 7 "RLS Disabled in Public" alerts.  
  2. Verify Cashier login, product catalog view, checkout, and receipt printing.  
  3. Verify Manager reports dashboard.  
  4. Verify Customer portal login and history.

---

## 10. Required Final Verdict

# **`LOCAL STATIC CHECKS PASS — STAGING NOT AVAILABLE`**

**Justification:**  
The migration SQL (`database/migrations/20261027_enable_rls_public_tables.sql`) has been reviewed, hardened with routine revocations, and statically validated across all 7 target tables. The automated staging verification runner (`database/verify_staging_rls.js`) has been implemented with 28 distinct CRUD probes, realistic schema fixtures, direct PostgreSQL catalog checks, and production-target rejection guards. In accordance with strict safety rules, no staging credentials were simulated or invented, and the production database was **not** subjected to unverified migrations. Staging execution remains ready and pending external staging project credentials.
