# BILLING LOGICS / ONAM POS — DATABASE ENTITY-RELATIONSHIP (ER) DIAGRAM & DATA DICTIONARY

**Document ID:** `AUDIT-14-ERD`  
**Target Application:** ONAM (`retail-pos-inventory-system`)  
**Database Engine:** PostgreSQL 16.x (`127.0.0.1:5432/onam_pos`)  
**Classification:** `[VERIFIED]` Authoritative Relational Schema Model  

---

## 1. Visual Entity-Relationship Diagram (Mermaid)

```mermaid
erDiagram
    users ||--o{ invoices : "places (1:N)"
    users ||--o{ invoice_payments : "makes (1:N)"
    users ||--o{ commissions : "receives (1:N)"
    users ||--o{ payouts : "requests (1:N)"
    users ||--o{ users : "sponsors (1:N)"

    products ||--o{ invoice_items : "contains line items (1:N)"
    products ||--o{ stock_movements : "tracks inventory (1:N)"
    products ||--o{ product_audit_history : "logs admin edits (1:N)"

    invoices ||--|{ invoice_items : "has items (1:N)"
    invoices ||--o{ invoice_payments : "receives payments (1:N)"
    invoices ||--o{ commissions : "generates dividends (1:N)"

    users {
        int id PK
        string name
        string mobile UK
        int sponsor_id FK
        bigint wallet_balance
    }

    products {
        int id PK
        string name
        string sku UK
        string category
        numeric pack_size
        string measurement_unit
        bigint purchase_price
        bigint mrp
        bigint selling_price
        int stock
        int gst_rate
        string gst_mode
        string hsn_code
        boolean is_deleted
        timestamptz deleted_at
    }

    invoices {
        int id PK
        string invoice_no UK
        int user_id FK
        bigint subtotal
        bigint gst_total
        bigint discount_amount
        bigint final_total
        bigint amount_paid
        bigint balance_due
        string payment_status
        string client_txn_id UK
        string place_of_supply
        bigint cgst_total
        bigint sgst_total
        bigint igst_total
        timestamptz created_at
    }

    invoice_items {
        int id PK
        int invoice_id FK
        int product_id FK
        string product_name
        string sku
        string hsn_code
        int quantity
        bigint purchase_price
        bigint selling_price
        bigint item_subtotal
        bigint item_gst
        bigint item_total
        bigint cgst
        bigint sgst
        bigint igst
        boolean is_price_overridden
    }

    invoice_payments {
        int id PK
        int invoice_id FK
        int user_id FK
        bigint amount_received
        string payment_note
        timestamptz payment_date
    }

    commissions {
        int id PK
        int invoice_id FK
        int user_id FK
        int generation_level
        int percentage
        bigint amount
        timestamptz created_at
    }

    payouts {
        int id PK
        int user_id FK
        bigint amount
        string status
        timestamptz requested_at
    }

    staff_users {
        int id PK
        string username UK
        string name
        string role
        string pin_hash
        string salt
        boolean must_change_pin
        boolean is_active
        timestamptz created_at
    }

    expenses {
        int id PK
        string expense_uid UK
        timestamptz date_time
        string category
        string description
        bigint amount_paise
        string payment_mode
        string classification
        string status
        string created_by_name
    }

    cash_closings {
        int id PK
        date closing_date UK
        bigint opening_balance
        bigint cash_sales
        bigint cash_payments_received
        bigint cash_expenses_paid
        bigint expected_closing_balance
        bigint actual_closing_balance
        bigint discrepancy
        bigint overnight_cash_taken_out_paise
        bigint next_day_opening_balance
        string status
        timestamptz closed_at
    }

    stock_movements {
        int id PK
        int product_id FK
        string product_name
        string movement_type
        int quantity_changed
        int previous_stock
        int new_stock
        bigint purchase_price
        timestamptz created_at
    }

    accounting_adjustments {
        int id PK
        string adjustment_uid UK
        date entry_date
        string entry_type
        string category
        bigint amount_paise
        string reference_no
        string description
        string reason
        string created_by_name
        timestamptz created_at
    }

    product_audit_history {
        int id PK
        int product_id FK
        string admin_username
        string changed_fields
        jsonb previous_values
        jsonb new_values
        timestamptz modified_at
    }

    _schema_migrations {
        string version PK
        string name
        timestamptz applied_at
    }
```

---

## 2. Core Relational Clusters & Relationship Narrative

The schema forms five logical clusters:

### 2.1 The Billing & Revenue Cluster
- **`invoices` (Parent) -> `invoice_items` (Child, 1:N):** Represents the line-item breakdown of every sales invoice. When a bill is finalized, items capture the historical purchase price, selling price, and tax amounts.
- **`invoices` (Parent) -> `invoice_payments` (Child, 1:N):** Tracks installments paid toward the bill. A cash sale produces 1 payment row at checkout. A Khata sale produces 0 or 1 partial payment row initially, followed by subsequent dues payment rows as the customer clears their debt.
- **`users` (Parent) -> `invoices` (Child, 1:N):** Associates each invoice with a customer. Walk-in customers are assigned to a default retail customer ID (`1`).

### 2.2 The Product & Inventory Cluster
- **`products` (Parent) -> `stock_movements` (Child, 1:N):** Complete historical audit of all stock additions, deductions, checkout decrements, and manual adjustments.
- **`products` (Parent) -> `product_audit_history` (Child, 1:N):** Preserves an immutable JSON snapshot of fields changed by store administrators.
- **Soft Delete Safeguard:** Because `products` uses soft-deletion (`is_deleted = TRUE`), references from `invoice_items.product_id` to `products.id` are never broken by deletions.

### 2.3 The Customer & Credit (Khata) Cluster
- Customer credit debt is dynamic and calculated directly from the relational tables:
  $$\text{TotalOutstandingDebt} = \sum \text{invoices.balance\_due} \quad (\text{for } \text{invoices.user\_id} = \text{Customer.Id})$$
- When dues are paid via `POST /api/customers/:id/pay-dues`, entries are appended to `invoice_payments` and `invoices.balance_due` is decremented in chronological order.

### 2.4 The Cash Drawer & Daily Reconciliation Cluster
- **`cash_closings` (Standalone Ledger):** Maintains a row per calendar date (`closing_date`). Tracks shift open time, opening float, computed sales, cash expenses, counted physical cash, over/short discrepancy, overnight cash withdrawal, and next-day opening float handover.

### 2.5 The Accounting & Audit Cluster
- **`accounting_adjustments`:** Stores manual cash-book debits and credits with mandatory audit reasons.
- **`expenses`:** Records operating and non-operating cash/bank outflows with approval status.
