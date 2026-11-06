# Retail POS Application — Authorization Gap Inventory

**Document Version:** 1.0.0  
**Milestone:** Milestone 1 — Security Hardening and Safe Process Management  
**Date:** October 2026  
**Status:** Completed Audit & Gap Inventory  

---

## 1. Executive Summary

This inventory documents all HTTP API endpoints currently exposed by the Retail POS backend (`server.js` and `server/routes/*`). It catalogs the current authentication status, role-based authorization status, minimum required role for each endpoint, data/actions exposed, and recommended remediations.

### Critical Architecture Observations:
1. **Frontend Button Hiding is NOT Security:** The current application relies heavily on hiding buttons in HTML/CSS for administrative operations (e.g., export database, complete payouts, delete products). Any client (or attacker on the local network) can issue direct HTTP requests to these endpoints without authentication.
2. **Staff Identity Gap:** There is currently no staff authentication system (no cashier login, manager login, or administrator PIN/JWT). All staff-facing POS routes are completely open.
3. **Customer Portal vs. POS:** Customer Portal routes (`/api/v1/portal/*`) enforce HMAC session token validation via `authenticatePortalUser`, but previously allowed bypass via mock OTPs. The POS backend itself has zero authentication barriers.
4. **Supabase RLS Policy Exposure:** The `otp_verifications` table has Row Level Security enabled with `FOR ALL USING (true) WITH CHECK (true)`, exposing raw verification records if anon keys are accessible.

---

## 2. Comprehensive Endpoint Authorization Inventory

### Group 1: Billing and Checkout (`server/routes/billing.js`)
| Method | Route | Current Authentication | Current Authorization | Required Role | Data / Action Exposed | Recommended Protection |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| `POST` | `/api/billing/checkout` | None | None | Cashier / Store Manager | Creates orders, commits invoices, debits customer wallet, alters inventory stock, and triggers MLM dividend allocations. | Require Staff Session Token (Cashier+), idempotency keys, and session-locked customer validation. |
| `GET` | `/api/billing/invoices` | None | None | Cashier / Store Manager | Lists all customer purchase records, line items, and transaction history. | Require Staff Session Token (Cashier+) with pagination and store scope. |
| `GET` | `/api/billing/invoices/:id` | None | None | Cashier / Store Manager | Returns full customer billing record including invoice items, payments, and dues. | Require Staff Session Token (Cashier+). |

---

### Group 2: Product Catalog Management (`server/routes/products.js`)
| Method | Route | Current Authentication | Current Authorization | Required Role | Data / Action Exposed | Recommended Protection |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| `GET` | `/api/products` | None | None | Cashier / Store Manager | Read entire product catalog including cost prices (`purchase_price`), margins, and stock levels. | Require Cashier+ token. Redact wholesale `purchase_price` for non-managers. |
| `GET` | `/api/products/search` | None | None | Cashier | Search products by name or barcode SKU. | Allow Cashier+ session. |
| `GET` | `/api/products/sku/:sku` | None | None | Cashier | Retrieve single product pricing and tax configuration. | Allow Cashier+ session. |
| `GET` | `/api/products/:id` | None | None | Cashier / Store Manager | Detailed single product inspection. | Allow Cashier+ session. |
| `POST` | `/api/products` | None | None | Store Manager / Admin | Adds new items to product catalog, sets GST rates and purchase/selling prices. | Restrict to Store Manager / Admin role with input schema validation. |
| `PUT` | `/api/products/:id` | None | None | Store Manager / Admin | Modifies product prices, GST categories, names, and barcodes. | Restrict to Store Manager / Admin role with audit logging. |
| `DELETE` | `/api/products/:id` | None | None | Admin | Deactivates or removes product record from catalog. | Restrict strictly to Admin role with confirmation and soft-delete safeguards. |

---

### Group 3: Inventory Adjustments (`server/routes/products.js`)
| Method | Route | Current Authentication | Current Authorization | Required Role | Data / Action Exposed | Recommended Protection |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| `POST` | `/api/products/:id/adjust-stock` | None | None | Store Manager / Inventory Admin | Manually increases or decrements stock quantity. | Require Manager+ authentication with mandatory reason field and immutable audit ledger. |

---

### Group 4: Customer Management & Khata Debt Collection (`server/routes/customers.js`)
| Method | Route | Current Authentication | Current Authorization | Required Role | Data / Action Exposed | Recommended Protection |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| `GET` | `/api/customers` | None | None | Cashier / Store Manager | Enumerates all registered customers, phone numbers, wallet balances, and Khata dues. | Restrict to Cashier+ with data masking for non-admin exports. |
| `GET` | `/api/customers/search` | None | None | Cashier | Search customer by name or 10-digit mobile number. | Restrict to Cashier+. |
| `GET` | `/api/customers/mobile/:mobile` | None | None | Cashier | Looks up individual customer profile and credit balance. | Restrict to Cashier+. |
| `GET` | `/api/customers/:id` | None | None | Cashier | Fetches customer details by ID. | Restrict to Cashier+. |
| `POST` | `/api/customers` | None | None | Cashier / Store Manager | Enrolls new customer into database and MLM sponsorship tree. | Restrict to Cashier+; validate sponsor hierarchy. |
| `GET` | `/api/customers/:id/unpaid-invoices` | None | None | Cashier | Lists all outstanding credit invoices for customer Khata ledger. | Restrict to Cashier+. |
| `POST` | `/api/customers/:id/pay-dues` | None | None | Cashier / Store Manager | Records cash/UPI debt settlement, adjusts customer ledger, and unlocks pending MLM commissions. | Restrict to Cashier+; record staff operator ID on payment transaction. |
| `GET` | `/api/customers/:id/lineage` | None | None | Store Manager / Admin | Exposes up to 5 generations of customer referral lineage. | Restrict to Manager+ or authenticated self-customer in portal. |
| `GET` | `/api/customers/:id/commissions` | None | None | Store Manager / Admin | Exposes commission earnings breakdown per invoice. | Restrict to Manager+ or authenticated self-customer. |
| `GET` | `/api/customers/:id/khata-risk` | None | None | Store Manager / Admin | Exposes AI credit risk score, default probability, and max credit recommendation. | Restrict to Manager+. |
| `POST` | `/api/customers/:id/khata-risk-assessment` | None | None | Store Manager / Admin | Triggers full AI risk evaluation recalculation. | Restrict to Manager+. |

---

### Group 5: Analytics and Financial Reports (`server/routes/reports.js`)
| Method | Route | Current Authentication | Current Authorization | Required Role | Data / Action Exposed | Recommended Protection |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| `GET` | `/api/reports/dashboard` | None | None | Store Manager / Admin | Aggregated store sales, revenue, profit margins, outstanding debts, and top products. | Strictly restrict to Manager / Admin role. |
| `GET` | `/api/reports/sales` | None | None | Store Manager / Admin | Detailed periodic sales numbers, payment method breakdowns (Cash, UPI, Khata). | Strictly restrict to Manager / Admin role. |
| `GET` | `/api/reports/commissions` | None | None | Store Manager / Admin | Complete 5-generation MLM commission distribution logs and pending payouts. | Strictly restrict to Manager / Admin role. |
| `GET` | `/api/reports/gst` | None | None | Store Manager / Admin / Accountant | Tax liability report, input tax credit, CGST, SGST, IGST summaries for filing. | Restrict to Accountant / Admin role. |
| `GET` | `/api/reports/settings/storage` | None | None | Admin | Exposes database table row counts and disk storage usage metrics. | Restrict to Admin role. |

---

### Group 6: Database Backups and Data Exports (`server/routes/export.js`)
| Method | Route | Current Authentication | Current Authorization | Required Role | Data / Action Exposed | Recommended Protection |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| `GET` | `/api/v1/export/excel` | None | None | Admin | Full database dump of products, customers, sales, and commissions in Excel format. | Critical risk. Restrict strictly to authenticated Administrator with MFA/PIN verification. |
| `GET` | `/api/v1/export/json` | None | None | Admin | Full database dump in raw JSON format. | Critical risk. Restrict strictly to authenticated Administrator with MFA/PIN verification. |
| `GET` | `/api/v1/export/list` | None | None | Admin | Lists all automated backup file names stored in local backup directory. | Restrict strictly to Admin role. |
| `GET` | `/api/v1/export/download/:filename` | None | None | Admin | Direct binary download of entire SQLite / Supabase automated backup archive. | Critical risk. Restrict strictly to Admin with path traversal guards and session checks. |

---

### Group 7: MLM Dividend Payout Approvals and Rejections (`server/routes/payouts.js`)
| Method | Route | Current Authentication | Current Authorization | Required Role | Data / Action Exposed | Recommended Protection |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| `GET` | `/api/payouts` | None | None | Store Manager / Admin | Lists all pending, completed, and rejected customer dividend payout requests. | Restrict to Store Manager / Admin. |
| `GET` | `/api/payouts/:id` | None | None | Store Manager / Admin | Inspects single payout request details. | Restrict to Store Manager / Admin. |
| `POST` | `/api/payouts/:id/complete` | None | None | Admin | Approves financial payout, marks payout completed, and updates financial audit log. | High risk. Require Admin role, staff PIN confirmation, and transaction reference. |
| `POST` | `/api/payouts/:id/reject` | None | None | Admin | Rejects payout request and refunds balance back to customer wallet. | High risk. Require Admin role with mandatory rejection reason. |

---

### Group 8: Customer Portal APIs (`server/routes/portalAPI.js`)
*Note: Customer Portal is intended for end-customers to view their own purchases and MLM commissions. Customers must NOT access staff POS APIs.*

| Method | Route | Current Authentication | Current Authorization | Required Role | Data / Action Exposed | Recommended Protection |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| `POST` | `/api/v1/portal/login` | OTP Verification (Rate-limited, real OTP required) | Public / Unauthenticated | Any Registered Mobile | Issues customer portal HMAC session token. | Hardened in Milestone 1 (master bypass removed, rate limited). |
| `GET` | `/api/v1/portal/me` | HMAC Token (`authenticatePortalUser`) | Customer Self-Access | Authenticated Customer | Profile info, wallet balance, sponsor info. | Enforce that `req.user.id === token.userId` (active). |
| `GET` | `/api/v1/portal/orders` | HMAC Token (`authenticatePortalUser`) | Customer Self-Access | Authenticated Customer | Lists only invoices belonging to `req.user.id`. | Maintained; ensure customer cannot query other customer invoices. |
| `GET` | `/api/v1/portal/orders/:id` | HMAC Token (`authenticatePortalUser`) | Customer Self-Access | Authenticated Customer | Detailed invoice view. | Verify invoice `user_id === req.user.id` to prevent IDOR vulnerabilities. |
| `GET` | `/api/v1/portal/network` | HMAC Token (`authenticatePortalUser`) | Customer Self-Access | Authenticated Customer | Downline referral tree and generation dividends. | Scoped to customer downline only. |
| `GET` | `/api/v1/portal/commissions` | HMAC Token (`authenticatePortalUser`) | Customer Self-Access | Authenticated Customer | Commission earnings breakdown. | Scoped to customer only. |
| `GET` | `/api/v1/portal/payouts` | HMAC Token (`authenticatePortalUser`) | Customer Self-Access | Authenticated Customer | Customer payout history. | Scoped to customer only. |
| `POST` | `/api/v1/portal/payouts/request` | HMAC Token (`authenticatePortalUser`) | Customer Self-Access | Authenticated Customer | Submits request to withdraw wallet dividends. | Scoped to customer wallet balance with minimum threshold check. |

---

### Group 9: Setup, Onboarding & Hardware (`server/routes/setup.js`)
| Method | Route | Current Authentication | Current Authorization | Required Role | Data / Action Exposed | Recommended Protection |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| `GET` | `/api/setup/status` | None | None | Cashier / Admin | Exposes store name, address, GSTIN, and WhatsApp connection state. | Restrict write settings; allow status for health check. |
| `POST` | `/api/setup/save` | None | None | Admin | Overwrites `config.json` store settings, receipt headers, and tax parameters. | High risk. Restrict strictly to Admin role. |
| `GET` | `/api/setup/whatsapp-qr` | None | None | Admin | Exposes active WhatsApp QR code pairing string. | Restrict to Admin role to prevent unauthorized device linking. |

---

### Group 10: Server Administration (`server.js`)
| Method | Route | Current Authentication | Current Authorization | Required Role | Data / Action Exposed | Recommended Protection |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| `GET` | `/api/v1/reconnect-db` | None | None | Admin | Forcefully closes and resets PostgreSQL / Supabase connection pool. | Restrict strictly to Admin role or internal localhost loopback. |

---

## 3. Database Security Policy Gap Analysis

### Current Insecure Policy on `otp_verifications`:
In `database/otp_verifications.sql`:
```sql
ALTER TABLE otp_verifications ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Allow server-side access to otp_verifications" 
ON otp_verifications 
FOR ALL 
USING (true)
WITH CHECK (true);
```

### Risk Assessment:
- Because the policy uses `FOR ALL USING (true) WITH CHECK (true)`, any client possessing the Supabase anonymous public key (`anon_key`) can query, insert, or delete from `otp_verifications` via Supabase PostgREST endpoints (`https://<project>.supabase.co/rest/v1/otp_verifications`).
- This completely compromises OTP confidentiality if client-side keys are used or leaked.

### Remediation & Deployment Implications (For Future Migration):
1. **Drop permissive policy:**
   ```sql
   DROP POLICY IF EXISTS "Allow server-side access to otp_verifications" ON otp_verifications;
   ```
2. **Restrict access to service role only:**
   ```sql
   CREATE POLICY "Restrict otp_verifications to service role"
   ON otp_verifications
   FOR ALL
   TO service_role
   USING (true)
   WITH CHECK (true);
   ```
3. **Deployment Implications:**
   - The Node.js POS backend connects using `DATABASE_URL` (direct PostgreSQL connection via `pg.Pool`), which bypasses RLS when connected as the Postgres admin/service user.
   - If the HTTPS Supabase Gateway fallback is invoked via `@supabase/supabase-js`, it must use `SUPABASE_SERVICE_ROLE_KEY` (never the anon public key) to ensure continuous access to `otp_verifications`.
   - No customer or cashier client should ever query `otp_verifications` directly via Supabase client-side SDKs.

---

## 4. Recommendations for Next Milestone (Staff Authentication & RBAC)

1. **Staff Roles:**
   - `CASHIER`: Can run `/api/billing/checkout`, lookup products, search customers, and collect Khata payments.
   - `STORE_MANAGER`: Can view sales reports, perform stock adjustments, and view risk scores.
   - `ADMINISTRATOR`: Can manage product catalog, export database, configure store settings, approve payouts, and pair WhatsApp.
   - `PORTAL_CUSTOMER`: Strictly limited to `/api/v1/portal/*` endpoints.

2. **Authentication Middleware:**
   - Introduce `authenticateStaff` middleware using signed JWTs stored in `httpOnly` cookies or Authorization Bearer headers.
   - Introduce `requireRole(['ADMIN', 'MANAGER'])` guards on sensitive administrative endpoints.
