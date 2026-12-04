-- Migration: 20261109_custom_quantity_variants_and_soft_delete.sql
-- Purpose: Support custom product quantities, pack sizes, product variants with same name,
--          and soft deletion for safe product restoration without affecting historical invoices.

DO $$
BEGIN
    -- 1. Add pack_size to products (NUMERIC(15, 4) allows decimals and large values up to billions)
    IF NOT EXISTS (
        SELECT 1 FROM information_schema.columns 
        WHERE table_name = 'products' AND column_name = 'pack_size'
    ) THEN
        ALTER TABLE products ADD COLUMN pack_size NUMERIC(15, 4) NOT NULL DEFAULT 1.0;
    END IF;

    -- 2. Add is_deleted flag and deleted_at timestamp for recoverable soft deletes
    IF NOT EXISTS (
        SELECT 1 FROM information_schema.columns 
        WHERE table_name = 'products' AND column_name = 'is_deleted'
    ) THEN
        ALTER TABLE products ADD COLUMN is_deleted BOOLEAN NOT NULL DEFAULT FALSE;
    END IF;

    IF NOT EXISTS (
        SELECT 1 FROM information_schema.columns 
        WHERE table_name = 'products' AND column_name = 'deleted_at'
    ) THEN
        ALTER TABLE products ADD COLUMN deleted_at TIMESTAMP WITH TIME ZONE;
    END IF;

    -- 3. Replace global unique SKU constraint with active-only unique index
    --    This allows restoring deleted products and archiving SKUs without conflict
    IF EXISTS (
        SELECT 1 FROM pg_constraint WHERE conname = 'products_sku_key'
    ) THEN
        ALTER TABLE products DROP CONSTRAINT products_sku_key;
    END IF;

END $$;

-- 4. Create active unique index on SKU
CREATE UNIQUE INDEX IF NOT EXISTS idx_products_sku_active ON products (sku) WHERE is_deleted = FALSE;

-- 5. Create index on is_deleted and active name searches
CREATE INDEX IF NOT EXISTS idx_products_is_deleted ON products (is_deleted);
CREATE INDEX IF NOT EXISTS idx_products_name_active ON products (name) WHERE is_deleted = FALSE;
