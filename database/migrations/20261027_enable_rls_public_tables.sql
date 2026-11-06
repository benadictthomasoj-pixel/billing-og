-- ============================================================================
-- Migration Proposal: Enable Row Level Security (RLS) on Public Schema Tables
-- File: database/migrations/20261027_enable_rls_public_tables.sql
-- Status: PROPOSAL ONLY — DO NOT APPLY TO PRODUCTION DATABASE WITHOUT STAGING VERIFICATION & DBA SIGN-OFF
-- Objective: Remediate 7 Supabase Security Advisor "RLS Disabled in Public" Warnings
-- Target Tables: users, products, invoices, invoice_items, invoice_payments, commissions, payouts
-- Architecture: Express Backend Gateway (service_role / postgres) with Zero Client Data API Access
-- ============================================================================

-- ============================================================================
-- 1. ARCHITECTURAL CONTEXT & ACCESS MODEL
-- ============================================================================
-- Architecture Summary:
-- 1. Client Applications (Cashier POS, Store Settings, Customer Portal, Electron Desktop)
--    communicate exclusively with the Express Node.js API server (port 3000).
--    NO client application possesses or uses the Supabase anon or service-role keys directly.
-- 2. Direct PostgreSQL Pooler: Connects via port 6543 using role `postgres` (database owner/superuser).
--    `postgres` holds the BYPASSRLS attribute and bypasses RLS by default.
-- 3. Supabase HTTPS Gateway Fallback: Connects via `@supabase/supabase-js` using `SUPABASE_SERVICE_ROLE_KEY`.
--    The `service_role` role also holds the BYPASSRLS attribute and bypasses RLS by default.
-- 4. PostgREST Exposure Risk:
--    Supabase exposes all tables in the `public` schema over HTTPS (/rest/v1/*).
--    Without RLS and with default grants, untrusted requests holding the public `anon` key
--    or any `authenticated` JWT have unrestricted direct CRUD access to customer PII,
--    invoices, wholesale margins, and payout records.
--
-- Least-Privilege Remediation Strategy:
-- - Discretionary Access Control (DAC): Revoke all table & sequence privileges from PUBLIC, anon, and authenticated.
--   PostgREST immediately rejects untrusted requests with HTTP 401/403 Permission Denied.
-- - Mandatory Access Control (MAC / RLS): Enable Row Level Security on all 7 tables.
--   Because the application architecture does not require direct client Data API access, NO permissive
--   policies are created for `anon` or `authenticated`. The default RLS behavior is FAIL-CLOSED (deny all).
-- - Policy Evaluation for service_role:
--   Because `service_role` and `postgres` have BYPASSRLS, creating `FOR ALL TO service_role USING (true)`
--   policies is redundant. Omitting them adheres strictly to the Principle of Least Privilege and avoids
--   accidental privilege expansion. Any existing legacy policies are safely dropped.
-- - Business Records: This migration contains only DDL and grant statements. No business data is modified.
-- ============================================================================

-- ============================================================================
-- 2. PRE-MIGRATION INSPECTION (Diagnostic queries to run prior to migration)
-- ============================================================================
-- Run these queries to document baseline state:
--
-- A. Verify current RLS status on target tables:
-- SELECT c.relname AS table_name, c.relrowsecurity AS rls_enabled, c.relforcerowsecurity AS rls_forced
-- FROM pg_class c
-- JOIN pg_namespace n ON n.oid = c.relnamespace
-- WHERE n.nspname = 'public' 
--   AND c.relname IN ('users', 'products', 'invoices', 'invoice_items', 'invoice_payments', 'commissions', 'payouts')
-- ORDER BY c.relname;
--
-- B. Verify existing table grants to anon, authenticated, and PUBLIC:
-- SELECT grantee, table_schema, table_name, string_agg(privilege_type, ', ') AS privileges
-- FROM information_schema.role_table_grants
-- WHERE table_schema = 'public'
--   AND table_name IN ('users', 'products', 'invoices', 'invoice_items', 'invoice_payments', 'commissions', 'payouts')
--   AND grantee IN ('anon', 'authenticated', 'PUBLIC')
-- GROUP BY grantee, table_schema, table_name
-- ORDER BY table_name, grantee;
-- ============================================================================

BEGIN;

-- ============================================================================
-- 3. MIGRATION DDL: ENABLE RLS, REVOKE UNTRUSTED ACCESS, GRANT BACKEND ROLES
-- ============================================================================

-- ----------------------------------------------------------------------------
-- Table 1: public.users
-- Risk: Customer PII (name, phone, sponsor hierarchy, wallet balances)
-- ----------------------------------------------------------------------------
ALTER TABLE public.users ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.users FROM PUBLIC;
REVOKE ALL ON TABLE public.users FROM anon;
REVOKE ALL ON TABLE public.users FROM authenticated;

GRANT ALL ON TABLE public.users TO service_role;
GRANT ALL ON TABLE public.users TO postgres;

-- Clean up any legacy or redundant policies
DROP POLICY IF EXISTS "Allow service_role full access to users" ON public.users;
DROP POLICY IF EXISTS "Allow anon read users" ON public.users;
DROP POLICY IF EXISTS "Allow authenticated read users" ON public.users;

-- ----------------------------------------------------------------------------
-- Table 2: public.products
-- Risk: Wholesale purchase prices, dealer costs, inventory stock levels
-- ----------------------------------------------------------------------------
ALTER TABLE public.products ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.products FROM PUBLIC;
REVOKE ALL ON TABLE public.products FROM anon;
REVOKE ALL ON TABLE public.products FROM authenticated;

GRANT ALL ON TABLE public.products TO service_role;
GRANT ALL ON TABLE public.products TO postgres;

-- Clean up any legacy or redundant policies
DROP POLICY IF EXISTS "Allow service_role full access to products" ON public.products;
DROP POLICY IF EXISTS "Allow anon read products" ON public.products;
DROP POLICY IF EXISTS "Allow authenticated read products" ON public.products;

-- ----------------------------------------------------------------------------
-- Table 3: public.invoices
-- Risk: Customer sales records, net profit margins, Khata debt balances
-- ----------------------------------------------------------------------------
ALTER TABLE public.invoices ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.invoices FROM PUBLIC;
REVOKE ALL ON TABLE public.invoices FROM anon;
REVOKE ALL ON TABLE public.invoices FROM authenticated;

GRANT ALL ON TABLE public.invoices TO service_role;
GRANT ALL ON TABLE public.invoices TO postgres;

-- Clean up any legacy or redundant policies
DROP POLICY IF EXISTS "Allow service_role full access to invoices" ON public.invoices;
DROP POLICY IF EXISTS "Allow anon read invoices" ON public.invoices;
DROP POLICY IF EXISTS "Allow authenticated read invoices" ON public.invoices;

-- ----------------------------------------------------------------------------
-- Table 4: public.invoice_payments
-- Risk: Payment transaction receipts, collection audit trail, cash notes
-- ----------------------------------------------------------------------------
ALTER TABLE public.invoice_payments ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.invoice_payments FROM PUBLIC;
REVOKE ALL ON TABLE public.invoice_payments FROM anon;
REVOKE ALL ON TABLE public.invoice_payments FROM authenticated;

GRANT ALL ON TABLE public.invoice_payments TO service_role;
GRANT ALL ON TABLE public.invoice_payments TO postgres;

-- Clean up any legacy or redundant policies
DROP POLICY IF EXISTS "Allow service_role full access to invoice_payments" ON public.invoice_payments;
DROP POLICY IF EXISTS "Allow anon read invoice_payments" ON public.invoice_payments;
DROP POLICY IF EXISTS "Allow authenticated read invoice_payments" ON public.invoice_payments;

-- ----------------------------------------------------------------------------
-- Table 5: public.invoice_items
-- Risk: Transaction line-item costs, discounts, and individual product margins
-- ----------------------------------------------------------------------------
ALTER TABLE public.invoice_items ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.invoice_items FROM PUBLIC;
REVOKE ALL ON TABLE public.invoice_items FROM anon;
REVOKE ALL ON TABLE public.invoice_items FROM authenticated;

GRANT ALL ON TABLE public.invoice_items TO service_role;
GRANT ALL ON TABLE public.invoice_items TO postgres;

-- Clean up any legacy or redundant policies
DROP POLICY IF EXISTS "Allow service_role full access to invoice_items" ON public.invoice_items;
DROP POLICY IF EXISTS "Allow anon read invoice_items" ON public.invoice_items;
DROP POLICY IF EXISTS "Allow authenticated read invoice_items" ON public.invoice_items;

-- ----------------------------------------------------------------------------
-- Table 6: public.commissions
-- Risk: Multi-level marketing referral distributions and internal affiliate logs
-- ----------------------------------------------------------------------------
ALTER TABLE public.commissions ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.commissions FROM PUBLIC;
REVOKE ALL ON TABLE public.commissions FROM anon;
REVOKE ALL ON TABLE public.commissions FROM authenticated;

GRANT ALL ON TABLE public.commissions TO service_role;
GRANT ALL ON TABLE public.commissions TO postgres;

-- Clean up any legacy or redundant policies
DROP POLICY IF EXISTS "Allow service_role full access to commissions" ON public.commissions;
DROP POLICY IF EXISTS "Allow anon read commissions" ON public.commissions;
DROP POLICY IF EXISTS "Allow authenticated read commissions" ON public.commissions;

-- ----------------------------------------------------------------------------
-- Table 7: public.payouts
-- Risk: Customer banking details, UPI VPAs, payout status, transaction references
-- ----------------------------------------------------------------------------
ALTER TABLE public.payouts ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.payouts FROM PUBLIC;
REVOKE ALL ON TABLE public.payouts FROM anon;
REVOKE ALL ON TABLE public.payouts FROM authenticated;

GRANT ALL ON TABLE public.payouts TO service_role;
GRANT ALL ON TABLE public.payouts TO postgres;

-- Clean up any legacy or redundant policies
DROP POLICY IF EXISTS "Allow service_role full access to payouts" ON public.payouts;
DROP POLICY IF EXISTS "Allow anon read payouts" ON public.payouts;
DROP POLICY IF EXISTS "Allow authenticated read payouts" ON public.payouts;

-- ----------------------------------------------------------------------------
-- Table 8 (Defensive): public.otp_verifications (if present)
-- Ensure OTP session tokens are never readable or writable via PostgREST
-- ----------------------------------------------------------------------------
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_tables WHERE schemaname = 'public' AND tablename = 'otp_verifications') THEN
    ALTER TABLE public.otp_verifications ENABLE ROW LEVEL SECURITY;
    REVOKE ALL ON TABLE public.otp_verifications FROM PUBLIC;
    REVOKE ALL ON TABLE public.otp_verifications FROM anon;
    REVOKE ALL ON TABLE public.otp_verifications FROM authenticated;
    GRANT ALL ON TABLE public.otp_verifications TO service_role;
    GRANT ALL ON TABLE public.otp_verifications TO postgres;
  END IF;
END $$;

-- ----------------------------------------------------------------------------
-- Sequences: Ensure auto-increment sequences cannot be enumerated or advanced by untrusted roles
-- ----------------------------------------------------------------------------
REVOKE ALL ON ALL SEQUENCES IN SCHEMA public FROM PUBLIC;
REVOKE ALL ON ALL SEQUENCES IN SCHEMA public FROM anon;
REVOKE ALL ON ALL SEQUENCES IN SCHEMA public FROM authenticated;

GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO service_role;
GRANT ALL ON ALL SEQUENCES IN SCHEMA public TO postgres;

-- ----------------------------------------------------------------------------
-- Routines & Functions: Revoke public execution on all functions in public schema
-- Prevents direct PostgREST RPC invocation (/rest/v1/rpc/*) by untrusted callers
-- ----------------------------------------------------------------------------
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA public FROM PUBLIC;
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA public FROM anon;
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA public FROM authenticated;

GRANT ALL ON ALL FUNCTIONS IN SCHEMA public TO service_role;
GRANT ALL ON ALL FUNCTIONS IN SCHEMA public TO postgres;

-- ----------------------------------------------------------------------------
-- Step 9: Prevent Future Tables, Sequences & Functions from Granting Public Privileges
-- Enforce least-privilege defaults for future migrations and objects created in public schema
-- ----------------------------------------------------------------------------
ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE ALL ON TABLES FROM PUBLIC;
ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE ALL ON TABLES FROM anon;
ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE ALL ON TABLES FROM authenticated;

ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE ALL ON SEQUENCES FROM PUBLIC;
ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE ALL ON SEQUENCES FROM anon;
ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE ALL ON SEQUENCES FROM authenticated;

ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE ALL ON ROUTINES FROM PUBLIC;
ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE ALL ON ROUTINES FROM anon;
ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE ALL ON ROUTINES FROM authenticated;

ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL ON TABLES TO service_role;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL ON TABLES TO postgres;

ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT USAGE, SELECT ON SEQUENCES TO service_role;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL ON SEQUENCES TO postgres;

ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL ON ROUTINES TO service_role;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL ON ROUTINES TO postgres;

COMMIT;

-- ============================================================================
-- 4. POST-MIGRATION VERIFICATION QUERIES (Run After Staging Application)
-- ============================================================================
-- A. Verify RLS is enabled on all 7 tables:
-- SELECT c.relname AS table_name, c.relrowsecurity AS rls_enabled
-- FROM pg_class c
-- JOIN pg_namespace n ON n.oid = c.relnamespace
-- WHERE n.nspname = 'public' 
--   AND c.relname IN ('users', 'products', 'invoices', 'invoice_items', 'invoice_payments', 'commissions', 'payouts')
-- ORDER BY c.relname;
-- Expected: rls_enabled = true for all 7 rows.
--
-- B. Verify zero table grants remain for anon, authenticated, or PUBLIC:
-- SELECT grantee, table_name, privilege_type
-- FROM information_schema.role_table_grants
-- WHERE table_schema = 'public'
--   AND table_name IN ('users', 'products', 'invoices', 'invoice_items', 'invoice_payments', 'commissions', 'payouts')
--   AND grantee IN ('anon', 'authenticated', 'PUBLIC');
-- Expected: 0 rows returned.
--
-- C. Verify zero unexpected RLS policies exist on target tables:
-- SELECT schemaname, tablename, policyname, roles, cmd, qual
-- FROM pg_policies
-- WHERE schemaname = 'public'
--   AND tablename IN ('users', 'products', 'invoices', 'invoice_items', 'invoice_payments', 'commissions', 'payouts');
-- Expected: 0 rows returned (pure fail-closed RLS).
--
-- ============================================================================
-- 5. SAFE CONTROLLED ROLLBACK PLAN (DO NOT RESTORE PUBLIC PRIVILEGES)
-- ============================================================================
-- If unexpected backend issues occur during staging validation, NEVER restore
-- unrestricted public access to `anon` or `authenticated`.
-- Instead, temporarily disable RLS while maintaining revoked public grants.
-- This allows backend postgres / service_role queries to proceed without RLS checks
-- while PostgREST continues to reject untrusted public requests at the grant level.
--
-- BEGIN;
-- ALTER TABLE public.users DISABLE ROW LEVEL SECURITY;
-- ALTER TABLE public.products DISABLE ROW LEVEL SECURITY;
-- ALTER TABLE public.invoices DISABLE ROW LEVEL SECURITY;
-- ALTER TABLE public.invoice_items DISABLE ROW LEVEL SECURITY;
-- ALTER TABLE public.invoice_payments DISABLE ROW LEVEL SECURITY;
-- ALTER TABLE public.commissions DISABLE ROW LEVEL SECURITY;
-- ALTER TABLE public.payouts DISABLE ROW LEVEL SECURITY;
-- COMMIT;
-- ============================================================================
