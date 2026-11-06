-- ============================================================================
-- [ARCHIVED & SUPERSEDED]
-- File: database/migrations/20261022_otp_verifications_hardening.sql
-- Status: DEPRECATED — OTP INFRASTRUCTURE PERMANENTLY REMOVED IN V1 (See 20261028_drop_otp_infrastructure.sql)
-- ============================================================================

-- ============================================================================
-- 1. TECHNICAL AUDIT & POSTGRESQL LIMITATION EXPLANATION
-- ============================================================================
-- In Milestone 1F, an initial proposal suggested creating a partial unique index on:
--   (mobile) with predicate: (is_verified = false AND expires_at > NOW())
--
-- WHY THIS IS INVALID IN POSTGRESQL:
-- 1. PostgreSQL enforces that all expressions and predicates in indexes MUST be IMMUTABLE.
--    The functions NOW(), CURRENT_TIMESTAMP, and clock_timestamp() are marked STABLE
--    or VOLATILE because their values depend on the current wall-clock / transaction time.
-- 2. When attempting to execute an index predicate with NOW(), PostgreSQL halts with:
--    ERROR: functions in index predicate must be marked IMMUTABLE (SQLSTATE 42P17).
-- 3. Architecturally, index pages are only written or updated during DML (INSERT/UPDATE/DELETE).
--    An index predicate cannot dynamically evaluate or "age out" records as real time elapses.
-- 4. An unconditional UNIQUE constraint on (mobile) is also forbidden because the system
--    retains historical OTP records for 24 hours for audit, forensics, and automated pruning.
--
-- ============================================================================
-- 2. CORRECTED ARCHITECTURAL SOLUTION
-- ============================================================================
-- To achieve 100% reliable database-level concurrency serialization across multiple
-- application processes, servers, and multi-tenant instances without time-dependent indexes:
--
-- 1. Transaction-Scoped Advisory Locks (pg_advisory_xact_lock):
--    By locking on hashtext(p_mobile), all concurrent OTP generation requests for the
--    same mobile are strictly serialized at the database transaction boundary.
--    Different mobile numbers hash to different lock keys and proceed concurrently
--    with zero contention. The lock automatically releases on COMMIT or ROLLBACK.
--
-- 2. Atomic Invalidation and Insertion inside Stored Function (issue_otp):
--    Within the serialized transaction:
--    a) Mark all prior unconsumed active OTPs for this mobile as expired (expires_at = NOW()).
--    b) Insert the newly generated OTP record.
--    c) Return the newly persisted record metadata (id, mobile, otp_code, expires_at, created_at).
--
-- 3. Valid Immutable Composite Lookup Index:
--    CREATE INDEX idx_otp_verifications_lookup ON otp_verifications (mobile, is_verified, expires_at DESC);
--    This index contains only immutable column references and accelerates candidate OTP
--    retrieval, verification updates, and invalidation scans without violating PostgreSQL rules.

-- ============================================================================
-- 3. MIGRATION DDL & PL/pgSQL DEFINITIONS
-- ============================================================================

-- Step 0: Ensure base table exists with correct schema
CREATE TABLE IF NOT EXISTS otp_verifications (
  id BIGSERIAL PRIMARY KEY,
  mobile VARCHAR(15) NOT NULL,
  otp_code VARCHAR(10) NOT NULL,
  expires_at TIMESTAMP WITH TIME ZONE NOT NULL,
  is_verified BOOLEAN DEFAULT FALSE,
  created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
  verified_at TIMESTAMP WITH TIME ZONE
);

-- Step 1: Create the immutable composite index for high-performance lookup
CREATE INDEX IF NOT EXISTS idx_otp_verifications_lookup
ON otp_verifications (mobile, is_verified, expires_at DESC);

-- Step 2: Define the atomic OTP issuance and concurrency serialization function
CREATE OR REPLACE FUNCTION issue_otp(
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
    -- Defensive normalization: ensure exactly 10-digit normalized Indian mobile
    p_mobile := RIGHT(REGEXP_REPLACE(p_mobile, '\D', '', 'g'), 10);
    IF length(p_mobile) <> 10 THEN
        RAISE EXCEPTION 'Invalid mobile: exactly 10 digits required';
    END IF;

    -- 1. Acquire transaction-level advisory lock hashed by normalized mobile number.
    -- Automatically serialized per mobile number across all callers/processes.
    -- Releases automatically when the calling transaction completes (COMMIT or ROLLBACK).
    PERFORM pg_advisory_xact_lock(hashtext(p_mobile));

    -- 2. Invalidate previous eligible, unconsumed OTP records for that mobile
    UPDATE otp_verifications
    SET expires_at = NOW()
    WHERE otp_verifications.mobile = p_mobile
      AND otp_verifications.is_verified = false
      AND otp_verifications.expires_at > NOW();

    -- 3. Insert the new OTP record and return the persisted row
    RETURN QUERY
    INSERT INTO otp_verifications (
        mobile,
        otp_code,
        expires_at,
        is_verified,
        created_at
    )
    VALUES (
        p_mobile,
        p_otp_code,
        p_expires_at,
        false,
        NOW()
    )
    RETURNING 
        otp_verifications.id,
        otp_verifications.mobile,
        otp_verifications.otp_code,
        otp_verifications.expires_at,
        otp_verifications.created_at;
END;
$$;

-- Step 3: Configure function permissions for Supabase PostgREST & Service Role access
-- CRITICAL SECURITY CONTROL:
-- Revoke execution from PUBLIC, anon, and authenticated roles.
-- If anon or authenticated were granted EXECUTE, any untrusted public caller
-- holding the Supabase anon key could directly invoke /rest/v1/rpc/issue_otp
-- to overwrite active codes or inject arbitrary pre-selected OTPs into the database.
REVOKE ALL ON FUNCTION issue_otp(VARCHAR, VARCHAR, TIMESTAMPTZ) FROM PUBLIC;
REVOKE ALL ON FUNCTION issue_otp(VARCHAR, VARCHAR, TIMESTAMPTZ) FROM anon;
REVOKE ALL ON FUNCTION issue_otp(VARCHAR, VARCHAR, TIMESTAMPTZ) FROM authenticated;

-- Grant EXECUTE exclusively to service_role (used by the Node.js backend API gateway)
-- and postgres (database administrator / superuser for direct pooler connections).
GRANT EXECUTE ON FUNCTION issue_otp(VARCHAR, VARCHAR, TIMESTAMPTZ) TO service_role;
GRANT EXECUTE ON FUNCTION issue_otp(VARCHAR, VARCHAR, TIMESTAMPTZ) TO postgres;

COMMENT ON FUNCTION issue_otp(VARCHAR, VARCHAR, TIMESTAMPTZ) IS 
'Atomically serializes OTP issuance per mobile using pg_advisory_xact_lock, invalidates prior active codes, inserts the new code, and returns the persisted record.';

-- Step 4: Configure table permissions and Row Level Security (RLS)
-- CRITICAL SECURITY CONTROL:
-- Prevent direct table access by untrusted clients via Supabase PostgREST (/rest/v1/otp_verifications)
ALTER TABLE otp_verifications ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE otp_verifications FROM PUBLIC;
REVOKE ALL ON TABLE otp_verifications FROM anon;
REVOKE ALL ON TABLE otp_verifications FROM authenticated;

GRANT ALL ON TABLE otp_verifications TO service_role;
GRANT ALL ON TABLE otp_verifications TO postgres;

DROP POLICY IF EXISTS "Allow server-side access to otp_verifications" ON otp_verifications;
DROP POLICY IF EXISTS "Allow service_role full access to otp_verifications" ON otp_verifications;

CREATE POLICY "Allow service_role full access to otp_verifications" 
ON otp_verifications 
FOR ALL 
TO service_role
USING (true)
WITH CHECK (true);
