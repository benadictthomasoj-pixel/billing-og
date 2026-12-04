-- Migration: Create accounting_adjustments table for Admin Accounting module
-- Timestamp: 2026-11-07

CREATE TABLE IF NOT EXISTS accounting_adjustments (
  id SERIAL PRIMARY KEY,
  adjustment_uid VARCHAR(64) NOT NULL UNIQUE,
  entry_date DATE NOT NULL,
  entry_type VARCHAR(32) NOT NULL, -- 'INCOMING' or 'OUTGOING'
  category VARCHAR(64) NOT NULL, -- 'CAPITAL_INJECTION', 'SUPPLIER_PAYMENT', 'OWNER_DRAWING', 'MISC_INCOME', 'BANK_DEPOSIT', 'CASH_DISCREPANCY_ADJUSTMENT', 'OTHER'
  amount_paise BIGINT NOT NULL,
  reference_no VARCHAR(128),
  description TEXT NOT NULL,
  reason TEXT NOT NULL,
  created_by_staff_id VARCHAR(64) NOT NULL,
  created_by_name VARCHAR(128) NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_accounting_adjustments_date ON accounting_adjustments(entry_date);

