-- Migration: 20261107_admin_staff_portals_expenses.sql
-- Description: Creates staff_users, expenses, and cash_closings tables for Admin/Staff Portals,
--              Daily Sales, Inventory, Expense Management, and Cash Closing.
-- Architectural Safety: Safe idempotent creation (IF NOT EXISTS) with integer-paise financial precision.

-- 1. Staff Users Table
CREATE TABLE IF NOT EXISTS public.staff_users (
  id SERIAL PRIMARY KEY,
  username VARCHAR(50) UNIQUE NOT NULL,
  name VARCHAR(100) NOT NULL,
  role VARCHAR(30) NOT NULL DEFAULT 'STAFF', -- 'ADMIN', 'STAFF', 'STORE_MANAGER', 'CASHIER'
  pin_hash TEXT NOT NULL,
  salt TEXT NOT NULL,
  must_change_pin BOOLEAN NOT NULL DEFAULT FALSE,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_staff_users_username ON public.staff_users (username);
CREATE INDEX IF NOT EXISTS idx_staff_users_role ON public.staff_users (role);

-- 2. Expense Management Table
CREATE TABLE IF NOT EXISTS public.expenses (
  id SERIAL PRIMARY KEY,
  title VARCHAR(200) NOT NULL,
  category VARCHAR(50) NOT NULL,
  classification VARCHAR(50) NOT NULL DEFAULT 'OPERATING_EXPENSE', -- 'OPERATING_EXPENSE', 'OWNER_WITHDRAWAL', 'CASH_TRANSFER', 'SUPPLIER_PAYMENT', 'OTHER_ADJUSTMENT'
  amount BIGINT NOT NULL, -- Integer paise (e.g. ₹500.00 = 50000)
  payment_method VARCHAR(20) NOT NULL DEFAULT 'CASH', -- 'CASH', 'UPI', 'BANK'
  expense_date TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  description TEXT,
  receipt_ref TEXT,
  created_by BIGINT,
  created_by_name VARCHAR(100),
  status VARCHAR(20) NOT NULL DEFAULT 'PENDING', -- 'PENDING', 'APPROVED', 'REJECTED'
  rejection_reason TEXT,
  approved_by BIGINT,
  approved_by_name VARCHAR(100),
  approved_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_expenses_date ON public.expenses (expense_date);
CREATE INDEX IF NOT EXISTS idx_expenses_status ON public.expenses (status);
CREATE INDEX IF NOT EXISTS idx_expenses_created_by ON public.expenses (created_by);
CREATE INDEX IF NOT EXISTS idx_expenses_category ON public.expenses (category);

-- 3. Cash Closing Table
CREATE TABLE IF NOT EXISTS public.cash_closings (
  id SERIAL PRIMARY KEY,
  closing_date DATE NOT NULL,
  opened_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  closed_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  opening_balance BIGINT NOT NULL DEFAULT 0, -- Integer paise
  cash_sales BIGINT NOT NULL DEFAULT 0, -- Integer paise
  cash_payments_received BIGINT NOT NULL DEFAULT 0, -- Integer paise (Khata dues collected in cash)
  cash_refunds BIGINT NOT NULL DEFAULT 0, -- Integer paise
  cash_expenses_paid BIGINT NOT NULL DEFAULT 0, -- Integer paise
  other_cash_withdrawals BIGINT NOT NULL DEFAULT 0, -- Integer paise
  expected_closing_balance BIGINT NOT NULL DEFAULT 0, -- Integer paise
  actual_closing_balance BIGINT NOT NULL DEFAULT 0, -- Integer paise
  discrepancy BIGINT NOT NULL DEFAULT 0, -- Integer paise (actual - expected)
  notes TEXT,
  closed_by BIGINT,
  closed_by_name VARCHAR(100),
  status VARCHAR(20) NOT NULL DEFAULT 'CLOSED',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_cash_closings_date ON public.cash_closings (closing_date);
CREATE INDEX IF NOT EXISTS idx_cash_closings_closed_by ON public.cash_closings (closed_by);

-- 4. Stock Movement Audit History Table (Preserving Stock Audit Trail)
CREATE TABLE IF NOT EXISTS public.stock_movements (
  id SERIAL PRIMARY KEY,
  product_id BIGINT NOT NULL,
  product_name VARCHAR(200) NOT NULL,
  movement_type VARCHAR(50) NOT NULL, -- 'ADDITION', 'PURCHASE', 'ADJUSTMENT', 'SALE', 'RETURN'
  quantity_changed INT NOT NULL,
  previous_stock INT NOT NULL,
  new_stock INT NOT NULL,
  purchase_price BIGINT DEFAULT 0, -- Integer paise
  supplier_name VARCHAR(200),
  notes TEXT,
  created_by BIGINT,
  created_by_name VARCHAR(100),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_stock_movements_product ON public.stock_movements (product_id);
CREATE INDEX IF NOT EXISTS idx_stock_movements_date ON public.stock_movements (created_at);

