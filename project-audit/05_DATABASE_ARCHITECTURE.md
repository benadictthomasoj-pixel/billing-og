# BILLING LOGICS / ONAM POS — DATABASE ARCHITECTURE & SCHEMA SPECIFICATION

**Document ID:** `AUDIT-05-DATA`  
**Target Application:** ONAM (`retail-pos-inventory-system`)  
**Database Engine:** PostgreSQL 16.x (Local Engine `127.0.0.1:5432/onam_pos`)  
**Classification:** `[VERIFIED]` Live PostgreSQL Schema Introspection  

---

## 1. Database Architecture & Design Principles

The ONAM data architecture utilizes a local instance of PostgreSQL 16 as its authoritative relational transactional store. The schema is normalized into Third Normal Form (3NF) across 14 public tables.

### Key Architectural Characteristics
1. **Integer Paise Financial Fields:** All currency columns (`purchase_price`, `selling_price`, `mrp`, `subtotal`, `gst_total`, `final_total`, `amount_paid`, `balance_due`, `amount_paise`) are stored as 64-bit `BIGINT` or `INTEGER` representing values in Indian paise.
2. **Referential Integrity:** Primary keys are strictly indexed auto-incrementing serials (`INTEGER` / `BIGINT`), and foreign keys enforce strict relational constraints (`invoices.user_id -> users.id`, `invoice_items.invoice_id -> invoices.id`, etc.).
3. **Soft-Delete Architecture:** The `products` table implements non-destructive soft-deletion via `is_deleted BOOLEAN DEFAULT FALSE` and `deleted_at TIMESTAMP WITH TIME ZONE`. This prevents cascading deletion from destroying sales transaction history.
4. **Idempotency Tracking:** The `invoices` table includes a unique index on `client_txn_id VARCHAR(100)` to eliminate double-spend and duplicate bill generation across network retries.
5. **Hybrid Persistence:** Local JSON stores in the OS application data path (`cash_closings_store.json`, `expenses_store.json`, `product_edits_store.json`, `staff_store.json`, `stock_movements_store.json`) provide rapid desktop caching and recovery.

---

## 2. Comprehensive Table Catalog (All 14 Tables)

### 2.1 Table: `_schema_migrations`

**Total Columns:** 3 | **Foreign Keys:** 0 | **Indexes:** 2

#### Columns Specification
| Column Name | Data Type | Nullable | Default Value | Description / Purpose |
| :--- | :--- | :---: | :--- | :--- |
| `id` | `integer` | No | `nextval('_schema_migrations_id_seq'::regclass)` | Primary key (Auto-incrementing integer) |
| `migration_name` | `character varying` | No | None | System attribute |
| `applied_at` | `timestamp with time zone` | No | `now()` | System attribute |

#### Indexes
| Index Name | Definition |
| :--- | :--- |
| `_schema_migrations_pkey` | `CREATE UNIQUE INDEX _schema_migrations_pkey ON public._schema_migrations USING btree (id)` |
| `_schema_migrations_migration_name_key` | `CREATE UNIQUE INDEX _schema_migrations_migration_name_key ON public._schema_migrations USING btree (migration_name)` |

---

### 2.accounting_adjustments Table: `accounting_adjustments`

**Total Columns:** 13 | **Foreign Keys:** 0 | **Indexes:** 3

#### Columns Specification
| Column Name | Data Type | Nullable | Default Value | Description / Purpose |
| :--- | :--- | :---: | :--- | :--- |
| `id` | `integer` | No | `nextval('accounting_adjustments_id_seq'::regclass)` | Primary key (Auto-incrementing integer) |
| `adjustment_uid` | `character varying` | No | None | System attribute |
| `entry_date` | `date` | No | None | ISO timestamp / Date attribute |
| `entry_type` | `character varying` | No | None | System attribute |
| `category` | `character varying` | No | None | System attribute |
| `amount_paise` | `bigint` | No | None | Financial amount stored in integer paise (₹1 = 100 paise) |
| `reference_no` | `character varying` | Yes | None | System attribute |
| `description` | `text` | No | None | System attribute |
| `reason` | `text` | No | None | System attribute |
| `created_by_staff_id` | `character varying` | No | None | System attribute |
| `created_by_name` | `character varying` | No | None | System attribute |
| `created_at` | `timestamp with time zone` | No | `now()` | ISO timestamp / Date attribute |
| `updated_at` | `timestamp with time zone` | No | `now()` | ISO timestamp / Date attribute |

#### Indexes
| Index Name | Definition |
| :--- | :--- |
| `accounting_adjustments_pkey` | `CREATE UNIQUE INDEX accounting_adjustments_pkey ON public.accounting_adjustments USING btree (id)` |
| `accounting_adjustments_adjustment_uid_key` | `CREATE UNIQUE INDEX accounting_adjustments_adjustment_uid_key ON public.accounting_adjustments USING btree (adjustment_uid)` |
| `idx_accounting_adjustments_date` | `CREATE INDEX idx_accounting_adjustments_date ON public.accounting_adjustments USING btree (entry_date)` |

---

### 2.cash_closings Table: `cash_closings`

**Total Columns:** 26 | **Foreign Keys:** 0 | **Indexes:** 3

#### Columns Specification
| Column Name | Data Type | Nullable | Default Value | Description / Purpose |
| :--- | :--- | :---: | :--- | :--- |
| `id` | `integer` | No | `nextval('cash_closings_id_seq'::regclass)` | Primary key (Auto-incrementing integer) |
| `closing_uid` | `character varying` | No | None | System attribute |
| `shift_date` | `date` | No | None | ISO timestamp / Date attribute |
| `opening_time` | `timestamp with time zone` | No | None | System attribute |
| `closing_time` | `timestamp with time zone` | Yes | None | System attribute |
| `opened_by_staff_id` | `character varying` | No | None | System attribute |
| `opened_by_name` | `character varying` | No | None | System attribute |
| `closed_by_staff_id` | `character varying` | Yes | None | System attribute |
| `closed_by_name` | `character varying` | Yes | None | System attribute |
| `opening_balance_paise` | `bigint` | No | `0` | Financial amount stored in integer paise (₹1 = 100 paise) |
| `closing_balance_paise` | `bigint` | Yes | None | Financial amount stored in integer paise (₹1 = 100 paise) |
| `expected_closing_paise` | `bigint` | Yes | None | Financial amount stored in integer paise (₹1 = 100 paise) |
| `cash_sales_paise` | `bigint` | No | `0` | Financial amount stored in integer paise (₹1 = 100 paise) |
| `digital_sales_paise` | `bigint` | No | `0` | Financial amount stored in integer paise (₹1 = 100 paise) |
| `total_sales_paise` | `bigint` | No | `0` | Financial amount stored in integer paise (₹1 = 100 paise) |
| `cash_expenses_paise` | `bigint` | No | `0` | Financial amount stored in integer paise (₹1 = 100 paise) |
| `discrepancy_paise` | `bigint` | Yes | `0` | Financial amount stored in integer paise (₹1 = 100 paise) |
| `status` | `character varying` | No | `'OPEN'::character varying` | Lifecycle state enumeration |
| `notes` | `text` | Yes | None | System attribute |
| `created_at` | `timestamp with time zone` | No | `now()` | ISO timestamp / Date attribute |
| `updated_at` | `timestamp with time zone` | No | `now()` | ISO timestamp / Date attribute |
| `next_day_date` | `date` | Yes | None | ISO timestamp / Date attribute |
| `next_day_opening_balance` | `bigint` | Yes | None | Financial amount stored in integer paise (₹1 = 100 paise) |
| `overnight_cash_taken_out_paise` | `bigint` | Yes | `0` | Financial amount stored in integer paise (₹1 = 100 paise) |
| `audit_trail` | `jsonb` | Yes | `'[]'::jsonb` | System attribute |
| `closing_date` | `date` | Yes | None | ISO timestamp / Date attribute |

#### Indexes
| Index Name | Definition |
| :--- | :--- |
| `cash_closings_pkey` | `CREATE UNIQUE INDEX cash_closings_pkey ON public.cash_closings USING btree (id)` |
| `cash_closings_closing_uid_key` | `CREATE UNIQUE INDEX cash_closings_closing_uid_key ON public.cash_closings USING btree (closing_uid)` |
| `idx_cash_closings_date` | `CREATE INDEX idx_cash_closings_date ON public.cash_closings USING btree (closing_date)` |

---

### 2.commissions Table: `commissions`

**Total Columns:** 7 | **Foreign Keys:** 2 | **Indexes:** 1

#### Columns Specification
| Column Name | Data Type | Nullable | Default Value | Description / Purpose |
| :--- | :--- | :---: | :--- | :--- |
| `id` | `integer` | No | `nextval('commissions_id_seq'::regclass)` | Primary key (Auto-incrementing integer) |
| `invoice_id` | `integer` | No | None | System attribute |
| `user_id` | `integer` | No | None | System attribute |
| `generation_level` | `integer` | No | None | System attribute |
| `percentage` | `integer` | No | None | System attribute |
| `amount` | `integer` | No | None | Financial amount stored in integer paise (₹1 = 100 paise) |
| `created_at` | `timestamp with time zone` | Yes | `CURRENT_TIMESTAMP` | ISO timestamp / Date attribute |

#### Foreign Key Constraints
| Column | References Table | Target Column |
| :--- | :--- | :--- |
| `invoice_id` | `invoices` | `id` |
| `user_id` | `users` | `id` |

#### Indexes
| Index Name | Definition |
| :--- | :--- |
| `commissions_pkey` | `CREATE UNIQUE INDEX commissions_pkey ON public.commissions USING btree (id)` |

---

### 2.expenses Table: `expenses`

**Total Columns:** 17 | **Foreign Keys:** 0 | **Indexes:** 3

#### Columns Specification
| Column Name | Data Type | Nullable | Default Value | Description / Purpose |
| :--- | :--- | :---: | :--- | :--- |
| `id` | `integer` | No | `nextval('expenses_id_seq'::regclass)` | Primary key (Auto-incrementing integer) |
| `expense_uid` | `character varying` | No | None | System attribute |
| `date_time` | `timestamp with time zone` | No | `now()` | ISO timestamp / Date attribute |
| `created_by_staff_id` | `character varying` | No | None | System attribute |
| `created_by_name` | `character varying` | No | None | System attribute |
| `category` | `character varying` | No | None | System attribute |
| `description` | `text` | Yes | None | System attribute |
| `amount_paise` | `bigint` | No | None | Financial amount stored in integer paise (₹1 = 100 paise) |
| `payment_mode` | `character varying` | No | `'CASH'::character varying` | System attribute |
| `classification` | `character varying` | No | `'OPERATING_EXPENSE'::character varying` | System attribute |
| `status` | `character varying` | No | `'PENDING'::character varying` | Lifecycle state enumeration |
| `approved_by_staff_id` | `character varying` | Yes | None | System attribute |
| `approved_by_name` | `character varying` | Yes | None | System attribute |
| `rejection_reason` | `text` | Yes | None | System attribute |
| `created_at` | `timestamp with time zone` | No | `now()` | ISO timestamp / Date attribute |
| `updated_at` | `timestamp with time zone` | No | `now()` | ISO timestamp / Date attribute |
| `expense_date` | `date` | Yes | `CURRENT_DATE` | ISO timestamp / Date attribute |

#### Indexes
| Index Name | Definition |
| :--- | :--- |
| `expenses_pkey` | `CREATE UNIQUE INDEX expenses_pkey ON public.expenses USING btree (id)` |
| `expenses_expense_uid_key` | `CREATE UNIQUE INDEX expenses_expense_uid_key ON public.expenses USING btree (expense_uid)` |
| `idx_expenses_date` | `CREATE INDEX idx_expenses_date ON public.expenses USING btree (date_time)` |

---

### 2.invoice_items Table: `invoice_items`

**Total Columns:** 18 | **Foreign Keys:** 2 | **Indexes:** 1

#### Columns Specification
| Column Name | Data Type | Nullable | Default Value | Description / Purpose |
| :--- | :--- | :---: | :--- | :--- |
| `id` | `integer` | No | `nextval('invoice_items_id_seq'::regclass)` | Primary key (Auto-incrementing integer) |
| `invoice_id` | `integer` | No | None | System attribute |
| `product_id` | `integer` | No | None | System attribute |
| `product_name` | `text` | No | None | System attribute |
| `sku` | `text` | No | None | System attribute |
| `quantity` | `integer` | No | None | System attribute |
| `purchase_price` | `integer` | No | None | Financial amount stored in integer paise (₹1 = 100 paise) |
| `selling_price` | `integer` | No | None | Financial amount stored in integer paise (₹1 = 100 paise) |
| `gst_rate` | `integer` | No | None | System attribute |
| `item_subtotal` | `integer` | No | None | Financial amount stored in integer paise (₹1 = 100 paise) |
| `item_gst` | `integer` | No | None | System attribute |
| `item_total` | `integer` | No | None | Financial amount stored in integer paise (₹1 = 100 paise) |
| `default_selling_price` | `integer` | Yes | `0` | Financial amount stored in integer paise (₹1 = 100 paise) |
| `is_price_overridden` | `boolean` | Yes | `false` | Financial amount stored in integer paise (₹1 = 100 paise) |
| `price_override_reason` | `text` | Yes | None | Financial amount stored in integer paise (₹1 = 100 paise) |
| `cgst` | `integer` | Yes | `0` | System attribute |
| `sgst` | `integer` | Yes | `0` | System attribute |
| `igst` | `integer` | Yes | `0` | System attribute |

#### Foreign Key Constraints
| Column | References Table | Target Column |
| :--- | :--- | :--- |
| `invoice_id` | `invoices` | `id` |
| `product_id` | `products` | `id` |

#### Indexes
| Index Name | Definition |
| :--- | :--- |
| `invoice_items_pkey` | `CREATE UNIQUE INDEX invoice_items_pkey ON public.invoice_items USING btree (id)` |

---

### 2.invoice_payments Table: `invoice_payments`

**Total Columns:** 6 | **Foreign Keys:** 2 | **Indexes:** 2

#### Columns Specification
| Column Name | Data Type | Nullable | Default Value | Description / Purpose |
| :--- | :--- | :---: | :--- | :--- |
| `id` | `integer` | No | `nextval('invoice_payments_id_seq'::regclass)` | Primary key (Auto-incrementing integer) |
| `invoice_id` | `integer` | No | None | System attribute |
| `user_id` | `integer` | No | None | System attribute |
| `amount_received` | `integer` | No | None | Financial amount stored in integer paise (₹1 = 100 paise) |
| `payment_note` | `text` | Yes | None | System attribute |
| `payment_date` | `timestamp with time zone` | Yes | `CURRENT_TIMESTAMP` | ISO timestamp / Date attribute |

#### Foreign Key Constraints
| Column | References Table | Target Column |
| :--- | :--- | :--- |
| `invoice_id` | `invoices` | `id` |
| `user_id` | `users` | `id` |

#### Indexes
| Index Name | Definition |
| :--- | :--- |
| `invoice_payments_pkey` | `CREATE UNIQUE INDEX invoice_payments_pkey ON public.invoice_payments USING btree (id)` |
| `idx_invoice_payments_date` | `CREATE INDEX idx_invoice_payments_date ON public.invoice_payments USING btree (payment_date)` |

---

### 2.invoices Table: `invoices`

**Total Columns:** 19 | **Foreign Keys:** 1 | **Indexes:** 5

#### Columns Specification
| Column Name | Data Type | Nullable | Default Value | Description / Purpose |
| :--- | :--- | :---: | :--- | :--- |
| `id` | `integer` | No | `nextval('invoices_id_seq'::regclass)` | Primary key (Auto-incrementing integer) |
| `invoice_no` | `text` | No | None | System attribute |
| `user_id` | `integer` | Yes | None | System attribute |
| `subtotal` | `integer` | No | None | Financial amount stored in integer paise (₹1 = 100 paise) |
| `gst_total` | `integer` | No | None | Financial amount stored in integer paise (₹1 = 100 paise) |
| `discount_amount` | `integer` | No | `0` | Financial amount stored in integer paise (₹1 = 100 paise) |
| `final_total` | `integer` | No | None | Financial amount stored in integer paise (₹1 = 100 paise) |
| `net_profit` | `integer` | No | None | System attribute |
| `dividend_pool` | `integer` | No | None | System attribute |
| `payment_status` | `text` | No | `'PAID'::text` | Lifecycle state enumeration |
| `amount_paid` | `integer` | No | `0` | Financial amount stored in integer paise (₹1 = 100 paise) |
| `balance_due` | `integer` | No | `0` | Financial amount stored in integer paise (₹1 = 100 paise) |
| `commission_paid` | `integer` | No | `1` | System attribute |
| `created_at` | `timestamp with time zone` | Yes | `CURRENT_TIMESTAMP` | ISO timestamp / Date attribute |
| `client_txn_id` | `text` | Yes | None | Client-generated UUID idempotency token |
| `place_of_supply` | `character varying` | Yes | `'INTRA_STATE'::character varying` | Tax geography (INTRA_STATE or INTER_STATE) |
| `cgst_total` | `integer` | Yes | `0` | Financial amount stored in integer paise (₹1 = 100 paise) |
| `sgst_total` | `integer` | Yes | `0` | Financial amount stored in integer paise (₹1 = 100 paise) |
| `igst_total` | `integer` | Yes | `0` | Financial amount stored in integer paise (₹1 = 100 paise) |

#### Foreign Key Constraints
| Column | References Table | Target Column |
| :--- | :--- | :--- |
| `user_id` | `users` | `id` |

#### Indexes
| Index Name | Definition |
| :--- | :--- |
| `invoices_pkey` | `CREATE UNIQUE INDEX invoices_pkey ON public.invoices USING btree (id)` |
| `invoices_invoice_no_key` | `CREATE UNIQUE INDEX invoices_invoice_no_key ON public.invoices USING btree (invoice_no)` |
| `invoices_client_txn_id_key` | `CREATE UNIQUE INDEX invoices_client_txn_id_key ON public.invoices USING btree (client_txn_id)` |
| `idx_invoices_created_at` | `CREATE INDEX idx_invoices_created_at ON public.invoices USING btree (created_at)` |
| `idx_invoices_invoice_no` | `CREATE INDEX idx_invoices_invoice_no ON public.invoices USING btree (invoice_no)` |

---

### 2.payouts Table: `payouts`

**Total Columns:** 11 | **Foreign Keys:** 1 | **Indexes:** 1

#### Columns Specification
| Column Name | Data Type | Nullable | Default Value | Description / Purpose |
| :--- | :--- | :---: | :--- | :--- |
| `id` | `integer` | No | `nextval('payouts_id_seq'::regclass)` | Primary key (Auto-incrementing integer) |
| `user_id` | `integer` | No | None | System attribute |
| `requested_amount` | `integer` | No | None | Financial amount stored in integer paise (₹1 = 100 paise) |
| `service_fee` | `integer` | No | `500` | System attribute |
| `net_transfer_amount` | `integer` | No | None | Financial amount stored in integer paise (₹1 = 100 paise) |
| `payout_method` | `text` | No | `'UPI'::text` | System attribute |
| `payout_address` | `text` | No | None | System attribute |
| `status` | `text` | No | `'PENDING'::text` | Lifecycle state enumeration |
| `transaction_ref` | `text` | Yes | None | System attribute |
| `created_at` | `timestamp with time zone` | Yes | `CURRENT_TIMESTAMP` | ISO timestamp / Date attribute |
| `processed_at` | `timestamp with time zone` | Yes | None | System attribute |

#### Foreign Key Constraints
| Column | References Table | Target Column |
| :--- | :--- | :--- |
| `user_id` | `users` | `id` |

#### Indexes
| Index Name | Definition |
| :--- | :--- |
| `payouts_pkey` | `CREATE UNIQUE INDEX payouts_pkey ON public.payouts USING btree (id)` |

---

### 2.product_audit_history Table: `product_audit_history`

**Total Columns:** 9 | **Foreign Keys:** 1 | **Indexes:** 3

#### Columns Specification
| Column Name | Data Type | Nullable | Default Value | Description / Purpose |
| :--- | :--- | :---: | :--- | :--- |
| `id` | `integer` | No | `nextval('product_audit_history_id_seq'::regclass)` | Primary key (Auto-incrementing integer) |
| `product_id` | `integer` | No | None | System attribute |
| `admin_id` | `bigint` | Yes | None | System attribute |
| `admin_name` | `character varying` | Yes | None | System attribute |
| `admin_username` | `character varying` | Yes | None | System attribute |
| `changed_fields` | `jsonb` | No | None | System attribute |
| `previous_values` | `jsonb` | No | None | System attribute |
| `new_values` | `jsonb` | No | None | System attribute |
| `created_at` | `timestamp with time zone` | No | `now()` | ISO timestamp / Date attribute |

#### Foreign Key Constraints
| Column | References Table | Target Column |
| :--- | :--- | :--- |
| `product_id` | `products` | `id` |

#### Indexes
| Index Name | Definition |
| :--- | :--- |
| `product_audit_history_pkey` | `CREATE UNIQUE INDEX product_audit_history_pkey ON public.product_audit_history USING btree (id)` |
| `idx_prod_audit_product` | `CREATE INDEX idx_prod_audit_product ON public.product_audit_history USING btree (product_id)` |
| `idx_prod_audit_created` | `CREATE INDEX idx_prod_audit_created ON public.product_audit_history USING btree (created_at)` |

---

### 2.products Table: `products`

**Total Columns:** 21 | **Foreign Keys:** 0 | **Indexes:** 6

#### Columns Specification
| Column Name | Data Type | Nullable | Default Value | Description / Purpose |
| :--- | :--- | :---: | :--- | :--- |
| `id` | `integer` | No | `nextval('products_id_seq'::regclass)` | Primary key (Auto-incrementing integer) |
| `name` | `text` | No | None | System attribute |
| `sku` | `text` | No | None | System attribute |
| `company_name` | `text` | Yes | None | System attribute |
| `chemical_name` | `text` | Yes | None | System attribute |
| `hsn_code` | `text` | Yes | None | System attribute |
| `mfg_date` | `text` | Yes | None | ISO timestamp / Date attribute |
| `exp_date` | `text` | Yes | None | ISO timestamp / Date attribute |
| `measurement_unit` | `text` | Yes | `'PCS'::text` | System attribute |
| `stock` | `integer` | No | `0` | System attribute |
| `purchase_price` | `integer` | No | None | Financial amount stored in integer paise (₹1 = 100 paise) |
| `mrp` | `integer` | No | None | System attribute |
| `selling_price` | `integer` | No | None | Financial amount stored in integer paise (₹1 = 100 paise) |
| `gst_rate` | `integer` | No | `0` | System attribute |
| `created_at` | `timestamp with time zone` | Yes | `CURRENT_TIMESTAMP` | ISO timestamp / Date attribute |
| `gst_mode` | `character varying` | No | `'INCLUSIVE'::character varying` | GST calculation mode (INCLUSIVE or EXCLUSIVE) |
| `category` | `character varying` | Yes | None | System attribute |
| `description` | `text` | Yes | None | System attribute |
| `pack_size` | `numeric` | No | `1.0` | Custom pack quantity / measurement (NUMERIC 15,4) |
| `is_deleted` | `boolean` | No | `false` | Soft-deletion flag (Preserves relational invoice history) |
| `deleted_at` | `timestamp with time zone` | Yes | None | System attribute |

#### Indexes
| Index Name | Definition |
| :--- | :--- |
| `products_pkey` | `CREATE UNIQUE INDEX products_pkey ON public.products USING btree (id)` |
| `idx_products_sku` | `CREATE INDEX idx_products_sku ON public.products USING btree (sku)` |
| `idx_products_name` | `CREATE INDEX idx_products_name ON public.products USING btree (name)` |
| `idx_products_sku_active` | `CREATE UNIQUE INDEX idx_products_sku_active ON public.products USING btree (sku) WHERE (is_deleted = false)` |
| `idx_products_is_deleted` | `CREATE INDEX idx_products_is_deleted ON public.products USING btree (is_deleted)` |
| `idx_products_name_active` | `CREATE INDEX idx_products_name_active ON public.products USING btree (name) WHERE (is_deleted = false)` |

---

### 2.staff_users Table: `staff_users`

**Total Columns:** 10 | **Foreign Keys:** 0 | **Indexes:** 2

#### Columns Specification
| Column Name | Data Type | Nullable | Default Value | Description / Purpose |
| :--- | :--- | :---: | :--- | :--- |
| `id` | `integer` | No | `nextval('staff_users_id_seq'::regclass)` | Primary key (Auto-incrementing integer) |
| `username` | `character varying` | No | None | System attribute |
| `name` | `character varying` | No | None | System attribute |
| `role` | `character varying` | No | `'STAFF'::character varying` | System attribute |
| `pin_hash` | `text` | No | None | System attribute |
| `salt` | `text` | No | None | System attribute |
| `must_change_pin` | `boolean` | No | `false` | System attribute |
| `is_active` | `boolean` | No | `true` | System attribute |
| `created_at` | `timestamp with time zone` | No | `now()` | ISO timestamp / Date attribute |
| `updated_at` | `timestamp with time zone` | No | `now()` | ISO timestamp / Date attribute |

#### Indexes
| Index Name | Definition |
| :--- | :--- |
| `staff_users_pkey` | `CREATE UNIQUE INDEX staff_users_pkey ON public.staff_users USING btree (id)` |
| `staff_users_username_key` | `CREATE UNIQUE INDEX staff_users_username_key ON public.staff_users USING btree (username)` |

---

### 2.stock_movements Table: `stock_movements`

**Total Columns:** 13 | **Foreign Keys:** 0 | **Indexes:** 3

#### Columns Specification
| Column Name | Data Type | Nullable | Default Value | Description / Purpose |
| :--- | :--- | :---: | :--- | :--- |
| `id` | `integer` | No | `nextval('stock_movements_id_seq'::regclass)` | Primary key (Auto-incrementing integer) |
| `product_id` | `bigint` | No | None | System attribute |
| `product_name` | `character varying` | No | None | System attribute |
| `movement_type` | `character varying` | No | None | System attribute |
| `quantity_changed` | `integer` | No | None | System attribute |
| `previous_stock` | `integer` | No | None | System attribute |
| `new_stock` | `integer` | No | None | System attribute |
| `purchase_price` | `bigint` | Yes | `0` | Financial amount stored in integer paise (₹1 = 100 paise) |
| `supplier_name` | `character varying` | Yes | None | System attribute |
| `notes` | `text` | Yes | None | System attribute |
| `created_by` | `bigint` | Yes | None | System attribute |
| `created_by_name` | `character varying` | Yes | None | System attribute |
| `created_at` | `timestamp with time zone` | No | `now()` | ISO timestamp / Date attribute |

#### Indexes
| Index Name | Definition |
| :--- | :--- |
| `stock_movements_pkey` | `CREATE UNIQUE INDEX stock_movements_pkey ON public.stock_movements USING btree (id)` |
| `idx_stock_movements_product` | `CREATE INDEX idx_stock_movements_product ON public.stock_movements USING btree (product_id)` |
| `idx_stock_movements_date` | `CREATE INDEX idx_stock_movements_date ON public.stock_movements USING btree (created_at)` |

---

### 2.users Table: `users`

**Total Columns:** 5 | **Foreign Keys:** 1 | **Indexes:** 2

#### Columns Specification
| Column Name | Data Type | Nullable | Default Value | Description / Purpose |
| :--- | :--- | :---: | :--- | :--- |
| `id` | `integer` | No | `nextval('users_id_seq'::regclass)` | Primary key (Auto-incrementing integer) |
| `name` | `text` | No | None | System attribute |
| `mobile` | `text` | No | None | System attribute |
| `sponsor_id` | `integer` | Yes | None | System attribute |
| `created_at` | `timestamp with time zone` | Yes | `CURRENT_TIMESTAMP` | ISO timestamp / Date attribute |

#### Foreign Key Constraints
| Column | References Table | Target Column |
| :--- | :--- | :--- |
| `sponsor_id` | `users` | `id` |

#### Indexes
| Index Name | Definition |
| :--- | :--- |
| `users_pkey` | `CREATE UNIQUE INDEX users_pkey ON public.users USING btree (id)` |
| `users_mobile_key` | `CREATE UNIQUE INDEX users_mobile_key ON public.users USING btree (mobile)` |

---

## 3. Database Migration History & Schema Evolution

Database migrations are located in `database/migrations/` and tracked within the `_schema_migrations` table:

1. **`20261022_otp_verifications_hardening.sql`:** Hardened authentication and customer verification tables.
2. **`20261026_invoices_client_txn_id.sql`:** Added `client_txn_id` column and unique constraint to `invoices` for idempotency.
3. **`20261027_enable_rls_public_tables.sql`:** Applied PostgreSQL Row-Level Security policies on public tables.
4. **`20261028_drop_otp_infrastructure.sql`:** Removed external SMS/OTP dependencies for fast, local-first retail checkout.
5. **`20261107_admin_staff_portals_expenses.sql`:** Created `expenses`, `cash_closings`, `staff_users`, and `stock_movements` tables for dual-portal isolation.
6. **`20261107_create_accounting_adjustments.sql`:** Created `accounting_adjustments` table for manual cash-book entries with mandatory audit reasons.
7. **`20261107_inventory_pricing_and_inclusive_gst.sql`:** Added `gst_mode`, `cost_price`, `mrp` to `products`, and place of supply split columns to `invoices` and `invoice_items`.
8. **`20261107_remove_wallet_feature.sql`:** Removed customer wallet UI and transitioned customer accounts to standard Khata credit ledgers.
9. **`20261109_admin_inventory_editing_and_audit.sql`:** Created `product_audit_history` table to track all administrator inventory modifications.
10. **`20261109_custom_quantity_variants_and_soft_delete.sql`:** Altered `pack_size` to `NUMERIC(15,4)`, added `is_deleted` and `deleted_at` columns to `products`.

---

## 4. Hybrid Persistence Layer (PostgreSQL + Local JSON Stores)

In addition to PostgreSQL, ONAM maintains five persistent JSON data stores in the application data directory (`server/dataPath.js:getDataDir()`). These files provide desktop resilience and act as an emergency data cache:

| Store Filename | Entity Modeled | Sync Strategy | Purpose |
| :--- | :--- | :--- | :--- |
| `staff_store.json` | Staff Accounts & PBKDF2 PINs | Bidirectional with `staff_users` | Fast desktop startup & offline auth |
| `expenses_store.json` | Staff & Admin Expenses | Synced with `expenses` | Local caching & voucher drafts |
| `cash_closings_store.json` | Daily Drawer Reconciliations | Synced with `cash_closings` | Shift handover & opening float persistence |
| `stock_movements_store.json`| Inventory Movements & Stock Deltas | Synced with `stock_movements` | Quick stock change history |
| `product_edits_store.json` | Product Field Audit Logs | Synced with `product_audit_history` | Offline product edit tracking |
