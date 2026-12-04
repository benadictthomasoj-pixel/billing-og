-- ONAM Billing Software: Admin Inventory Editing and Product Audit History Migration
-- Migration: 20261109_admin_inventory_editing_and_audit.sql

-- 1. Ensure products table supports category and description columns
ALTER TABLE products ADD COLUMN IF NOT EXISTS category VARCHAR(100);
ALTER TABLE products ADD COLUMN IF NOT EXISTS description TEXT;

-- 2. Create product_audit_history table to record administrator product edits
CREATE TABLE IF NOT EXISTS product_audit_history (
  id SERIAL PRIMARY KEY,
  product_id INTEGER NOT NULL REFERENCES products(id) ON DELETE CASCADE,
  admin_id BIGINT,
  admin_name VARCHAR(150),
  admin_username VARCHAR(100),
  changed_fields JSONB NOT NULL,
  previous_values JSONB NOT NULL,
  new_values JSONB NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 3. Create indices for fast lookup
CREATE INDEX IF NOT EXISTS idx_prod_audit_product ON product_audit_history(product_id);
CREATE INDEX IF NOT EXISTS idx_prod_audit_created ON product_audit_history(created_at);

-- 4. Record migration in _schema_migrations if table exists
DO $$
BEGIN
  IF EXISTS (SELECT FROM information_schema.tables WHERE table_name = '_schema_migrations') THEN
    INSERT INTO _schema_migrations (migration_name, applied_at)
    VALUES ('20261109_admin_inventory_editing_and_audit', NOW())
    ON CONFLICT (migration_name) DO NOTHING;
  END IF;
END $$;

