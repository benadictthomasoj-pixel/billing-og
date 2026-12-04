-- Migration: 20261107_inventory_pricing_and_inclusive_gst.sql
-- Description: Targeted enhancements for product pricing, GST-inclusive calculation mode,
--              flexible cart selling prices, and place-of-supply tax splits.
-- Invariants: Minimal, strictly backward-compatible, preserves 100% of existing historical data.

-- 1. Add GST calculation mode to products table
ALTER TABLE public.products 
ADD COLUMN IF NOT EXISTS gst_mode VARCHAR(20) NOT NULL DEFAULT 'INCLUSIVE';

-- 2. Add place of supply and tax breakdown totals to invoices table
ALTER TABLE public.invoices
ADD COLUMN IF NOT EXISTS place_of_supply VARCHAR(50) DEFAULT 'INTRA_STATE',
ADD COLUMN IF NOT EXISTS cgst_total INTEGER DEFAULT 0,
ADD COLUMN IF NOT EXISTS sgst_total INTEGER DEFAULT 0,
ADD COLUMN IF NOT EXISTS igst_total INTEGER DEFAULT 0;

-- 3. Add price override tracking and line-item tax breakdown to invoice_items table
ALTER TABLE public.invoice_items
ADD COLUMN IF NOT EXISTS default_selling_price INTEGER DEFAULT 0,
ADD COLUMN IF NOT EXISTS is_price_overridden BOOLEAN DEFAULT FALSE,
ADD COLUMN IF NOT EXISTS price_override_reason TEXT,
ADD COLUMN IF NOT EXISTS cgst INTEGER DEFAULT 0,
ADD COLUMN IF NOT EXISTS sgst INTEGER DEFAULT 0,
ADD COLUMN IF NOT EXISTS igst INTEGER DEFAULT 0;

