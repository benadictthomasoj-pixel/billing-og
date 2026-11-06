-- ============================================================================
-- Migration: Permanently Drop OTP and WhatsApp OTP Infrastructure
-- File: database/migrations/20261028_drop_otp_infrastructure.sql
-- Status: PRODUCTION-READY (Idempotent & Safe)
-- Date: 2026-10-28
-- Description:
--   Permanently drops all database objects associated with OTP generation,
--   verification, and lifecycle management for Retail POS V1.
--   Preserves all core business tables (users, products, invoices,
--   invoice_items, invoice_payments, commissions, payouts) with zero disruption.
-- ============================================================================

-- ============================================================================
-- UP MIGRATION (Execute to permanently remove OTP database objects)
-- ============================================================================

-- Step 1: Drop Row-Level Security (RLS) policies on otp_verifications (if present)
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_tables WHERE schemaname = 'public' AND tablename = 'otp_verifications') THEN
    DROP POLICY IF EXISTS "Allow server-side access to otp_verifications" ON public.otp_verifications;
    DROP POLICY IF EXISTS "Allow service_role full access to otp_verifications" ON public.otp_verifications;
  END IF;
END $$;

-- Step 2: Drop Indexes associated with otp_verifications
DROP INDEX IF EXISTS public.idx_otp_verifications_lookup;
DROP INDEX IF EXISTS public.idx_otp_verifications_mobile;
DROP INDEX IF EXISTS public.idx_otp_verifications_expires_at;

-- Step 3: Drop Stored Functions associated with OTP issuance & verification
DROP FUNCTION IF EXISTS public.issue_otp(VARCHAR, VARCHAR, TIMESTAMPTZ) CASCADE;
DROP FUNCTION IF EXISTS public.issue_otp(character varying, character varying, timestamp with time zone) CASCADE;
DROP FUNCTION IF EXISTS public.issue_otp CASCADE;
DROP FUNCTION IF EXISTS public.verify_otp(VARCHAR, VARCHAR) CASCADE;
DROP FUNCTION IF EXISTS public.verify_otp CASCADE;

-- Step 4: Drop the otp_verifications table (CASCADE ensures dependent constraints are cleared)
DROP TABLE IF EXISTS public.otp_verifications CASCADE;

-- ============================================================================
-- VERIFICATION QUERY
-- ============================================================================
-- SELECT 
--   EXISTS (SELECT 1 FROM pg_tables WHERE schemaname = 'public' AND tablename = 'otp_verifications') AS otp_table_exists,
--   EXISTS (SELECT 1 FROM pg_proc WHERE proname IN ('issue_otp', 'verify_otp')) AS otp_functions_exist;
-- (Expected result: otp_table_exists = false, otp_functions_exist = false)

-- ============================================================================
-- DOWN MIGRATION (Reversible Rollback — Proposal Only)
-- ============================================================================
/*
CREATE TABLE IF NOT EXISTS public.otp_verifications (
  id BIGSERIAL PRIMARY KEY,
  mobile VARCHAR(15) NOT NULL,
  otp_code VARCHAR(10) NOT NULL,
  expires_at TIMESTAMP WITH TIME ZONE NOT NULL,
  is_verified BOOLEAN DEFAULT FALSE,
  created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
  verified_at TIMESTAMP WITH TIME ZONE
);

CREATE INDEX IF NOT EXISTS idx_otp_verifications_lookup
ON public.otp_verifications (mobile, is_verified, expires_at DESC);

CREATE OR REPLACE FUNCTION public.issue_otp(
    p_mobile VARCHAR(15),
    p_otp_code VARCHAR(10),
    p_expires_at TIMESTAMP WITH TIME ZONE
)
RETURNS TABLE (
    id BIGINT,
    mobile VARCHAR(15),
    otp_code VARCHAR(10),
    expires_at TIMESTAMP WITH TIME ZONE,
    created_at TIMESTAMP WITH TIME ZONE
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
    p_mobile := RIGHT(REGEXP_REPLACE(p_mobile, '\D', '', 'g'), 10);
    IF length(p_mobile) <> 10 THEN
        RAISE EXCEPTION 'Invalid mobile: exactly 10 digits required';
    END IF;

    PERFORM pg_advisory_xact_lock(hashtext(p_mobile));

    UPDATE public.otp_verifications
    SET expires_at = NOW()
    WHERE otp_verifications.mobile = p_mobile
      AND otp_verifications.is_verified = false
      AND otp_verifications.expires_at > NOW();

    RETURN QUERY
    INSERT INTO public.otp_verifications (mobile, otp_code, expires_at, is_verified, created_at)
    VALUES (p_mobile, p_otp_code, p_expires_at, false, NOW())
    RETURNING 
        otp_verifications.id,
        otp_verifications.mobile,
        otp_verifications.otp_code,
        otp_verifications.expires_at,
        otp_verifications.created_at;
END;
$$;

ALTER TABLE public.otp_verifications ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.otp_verifications FROM PUBLIC, anon, authenticated;
GRANT ALL ON TABLE public.otp_verifications TO service_role, postgres;
GRANT EXECUTE ON FUNCTION public.issue_otp(VARCHAR, VARCHAR, TIMESTAMPTZ) TO service_role, postgres;
*/

