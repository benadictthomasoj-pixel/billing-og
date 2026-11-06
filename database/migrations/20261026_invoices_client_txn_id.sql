-- ============================================================================
-- Migration Proposal: Invoices Table Client Transaction ID & Idempotency Uniqueness
-- File: database/migrations/20261026_invoices_client_txn_id.sql
-- Status: PROPOSAL ONLY — DO NOT APPLY TO REMOTE/PRODUCTION DATABASE WITHOUT DBA SIGN-OFF
-- Task: TASK-01 — Fix Checkout Idempotency for Unpaid Khata Invoices
-- ============================================================================

-- ============================================================================
-- 1. TECHNICAL AUDIT & ARCHITECTURAL MOTIVATION
-- ============================================================================
-- Prior to this migration, checkout idempotency was tracked exclusively via
-- payment notes in the `invoice_payments` table (e.g. `[TXN:<id>]`).
--
-- ARCHITECTURAL DEFECT IDENTIFIED (TASK-01):
-- When an invoice is created with `amount_paid = 0` (a 100% Khata credit invoice),
-- the payment insertion was skipped (`if (amount_paid_paise > 0)`). Consequently,
-- the transaction identifier was never recorded in the database.
-- A subsequent retry (caused by a network timeout, socket drop, or cashier double-click)
-- failed to find the previous transaction, resulting in a duplicate invoice and
-- double-deduction of product inventory stock.
--
-- Furthermore, an application-level `SELECT ... WHERE payment_note LIKE ...` followed
-- by an `INSERT` cannot prevent race conditions under concurrent requests arriving
-- at the same millisecond from multiple worker processes or cluster nodes.
--
-- CORRECTED ARCHITECTURAL SOLUTION:
-- 1. Add `client_txn_id VARCHAR(100)` directly to the `invoices` table.
--    Every invoice record stores its initiating client transaction key regardless of
--    whether the bill was paid in cash, paid via UPI, partially paid, or 100% on Khata credit.
-- 2. Create a database-enforced UNIQUE index (`idx_invoices_client_txn_id`) on non-null
--    transaction identifiers.
-- 3. Any concurrent request attempting to create a second invoice with the identical
--    `client_txn_id` is immediately rejected at the PostgreSQL transaction engine level
--    with a unique constraint violation (SQLSTATE 23505), completely preventing duplicate
--    records and double stock deductions across all distributed clients.
-- ============================================================================

-- ============================================================================
-- 2. PRE-MIGRATION DATA INTEGRITY CHECK (Run Before Applying Constraint)
-- ============================================================================
-- Run this check first to identify any historical transaction IDs in invoice_payments
-- that are associated with multiple distinct invoices.
-- (Note: Does not query invoices.client_txn_id before the column exists).
--
-- SELECT 
--     substring(payment_note FROM '\[TXN:([^\]]+)\]') AS txn_id,
--     COUNT(DISTINCT invoice_id) AS distinct_invoices_count,
--     array_agg(DISTINCT invoice_id) AS conflicting_invoice_ids
-- FROM invoice_payments
-- WHERE payment_note LIKE '%[TXN:%'
-- GROUP BY 1
-- HAVING COUNT(DISTINCT invoice_id) > 1;
-- ============================================================================

-- ============================================================================
-- 3. MIGRATION DDL STATEMENTS
-- ============================================================================

-- Step 1: Add client_txn_id column if not already present
ALTER TABLE invoices 
ADD COLUMN IF NOT EXISTS client_txn_id VARCHAR(100);

-- Step 2: Backfill historical client_txn_id from invoice_payments notes where available.
-- SAFETY: Only backfill transaction IDs that are unambiguously associated with exactly ONE invoice.
-- If a historical transaction ID was reused or recorded across multiple invoices, leave it NULL
-- to preserve historical records without violating uniqueness or aborting the migration.
WITH historical_candidates AS (
    SELECT 
        invoice_id,
        substring(payment_note FROM '\[TXN:([^\]]+)\]') AS candidate_txn_id
    FROM invoice_payments
    WHERE payment_note LIKE '%[TXN:%'
      AND payment_note IS NOT NULL
    GROUP BY invoice_id, substring(payment_note FROM '\[TXN:([^\]]+)\]')
),
unique_unambiguous_txns AS (
    SELECT hc.invoice_id, hc.candidate_txn_id
    FROM historical_candidates hc
    WHERE hc.candidate_txn_id IS NOT NULL
      AND hc.candidate_txn_id != ''
      AND hc.candidate_txn_id NOT IN (
          SELECT candidate_txn_id
          FROM historical_candidates
          GROUP BY candidate_txn_id
          HAVING COUNT(DISTINCT invoice_id) > 1
      )
)
UPDATE invoices i
SET client_txn_id = uut.candidate_txn_id
FROM unique_unambiguous_txns uut
WHERE i.id = uut.invoice_id
  AND i.client_txn_id IS NULL;

-- Step 2.5: Verify no duplicate non-null transaction IDs exist in invoices
DO $$
DECLARE
    dup_count INTEGER;
BEGIN
    SELECT COUNT(*) INTO dup_count
    FROM (
        SELECT client_txn_id
        FROM invoices
        WHERE client_txn_id IS NOT NULL
        GROUP BY client_txn_id
        HAVING COUNT(*) > 1
    ) dups;

    IF dup_count > 0 THEN
        RAISE EXCEPTION 'Pre-index validation failed: % duplicate client_txn_id values found in invoices table. Resolve duplicate records before creating unique index.', dup_count;
    END IF;
END $$;

-- Step 3: Create partial unique index on non-null transaction identifiers
-- Partial index allows legacy/historical records with NULL client_txn_id to coexist
CREATE UNIQUE INDEX IF NOT EXISTS idx_invoices_client_txn_id 
ON invoices (client_txn_id) 
WHERE client_txn_id IS NOT NULL;

-- Step 4: Add comment documenting purpose
COMMENT ON COLUMN invoices.client_txn_id IS 
'Client-generated idempotency key (e.g. TXN-<customerId>-<timestamp>-<rand>) ensuring exactly-once execution across network retries and offline sync.';

