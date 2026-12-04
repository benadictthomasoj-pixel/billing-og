-- Migration: 20261107_remove_wallet_feature.sql
-- Description: Completely removes customer wallet, credit-balance, advance-payment, and wallet-payment fields and tables.

BEGIN;

-- 1. Remove wallet_balance column from users table
ALTER TABLE users DROP COLUMN IF EXISTS wallet_balance;

-- 2. Remove wallet_deducted column from invoices table
ALTER TABLE invoices DROP COLUMN IF EXISTS wallet_deducted;

-- 3. Drop unused payouts table (MLM wallet withdrawal requests)
DROP TABLE IF EXISTS payouts CASCADE;

COMMIT;

