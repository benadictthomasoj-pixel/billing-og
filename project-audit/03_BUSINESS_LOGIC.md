# BILLING LOGICS / ONAM POS — BUSINESS LOGIC & DOMAIN RULES AUDIT

**Document ID:** `AUDIT-03-LOGIC`  
**Target Application:** ONAM (`retail-pos-inventory-system`)  
**Version:** `1.0.15`  
**Classification:** `[VERIFIED]` Comprehensive Business Logic & Operational Rules Audit  

---

## 1. Domain Architecture & Business Core

The ONAM system governs the financial, transactional, and inventory lifecycle of a retail point-of-sale environment. All business rules are implemented within the backend domain services (`server/services/*`) and route handlers (`server/routes/*`), with client-side UI mirroring to provide immediate visual feedback.

The business domain is anchored by five fundamental invariants:
1. **Integer-Paise Monetary Arithmetic:** Zero floating-point rounding errors. All prices, taxes, discounts, totals, cash collections, and ledger adjustments are computed and stored as integer paise.
2. **ACID Transaction Isolation:** Checkouts and dues settlements run within PostgreSQL transactions (`BEGIN ... COMMIT`). Stock deductions and financial records succeed or fail as an indivisible unit.
3. **Idempotent Operations:** All client financial operations accept an idempotency token (`client_txn_id`) ensuring network retries never cause duplicate charges or double stock deductions.
4. **Role-Based Privacy Boundary:** Staff floor operators are strictly prohibited from viewing product cost prices, profit margins, store profitability, or approving expenses.
5. **Historical Non-Destructive Integrity:** Product deletion is soft (`is_deleted = TRUE`), ensuring historical invoices and tax reports retain full relational integrity forever.

---

## 2. Pricing & Taxation Business Rules

### 2.1 GST Calculation Modes (Inclusive vs Exclusive)
Indian retail establishments predominantly display consumer-facing prices with Goods and Services Tax (GST) already included on price tags. ONAM supports two GST modes governed by `products.gst_mode` (`INCLUSIVE` [default] or `EXCLUSIVE`):

```mermaid
flowchart TD
    Start["Item in Cart<br/>(Selling Price SP, Qty Q, Rate R)"] --> ModeCheck{"GST Mode?"}
    
    ModeCheck -->|INCLUSIVE (Default)| IncLine["Line Total = SP * Q<br/>Taxable Value = Round(Line Total / (1 + R / 100))<br/>GST Amount = Line Total - Taxable Value"]
    ModeCheck -->|EXCLUSIVE| ExcLine["Taxable Value = SP * Q<br/>GST Amount = Round(Taxable Value * R / 100)<br/>Line Total = Taxable Value + GST Amount"]
    
    IncLine --> TaxSplit{"Place of Supply?"}
    ExcLine --> TaxSplit
    
    TaxSplit -->|INTRA_STATE (Same State)| Split50["CGST = Floor(GST / 2)<br/>SGST = GST - CGST<br/>IGST = 0"]
    TaxSplit -->|INTER_STATE (Different State)| Split100["IGST = GST<br/>CGST = 0<br/>SGST = 0"]
```

- **Inclusive Mode (Default Retail Rule):**
  - **Source Citation:** `server/routes/billing.js` (Lines 353-358)
  - The shelf selling price (`actualSellingPrice`) is the gross price payable by the customer.
  - Formula:
    $$\text{LineTotal} = \text{SellingPrice} \times \text{Quantity}$$
    $$\text{TaxableValue} = \text{Round}\left(\frac{\text{LineTotal}}{1 + \frac{\text{GstRate}}{100}}\right)$$
    $$\text{GstAmount} = \text{LineTotal} - \text{TaxableValue}$$
  - **Key Invariant:** The sum of Taxable Value and GST Amount exactly equals the Line Total, preventing 1-paise discrepancies on invoices.
- **Exclusive Mode (Wholesale / B2B Rule):**
  - **Source Citation:** `server/routes/billing.js` (Lines 359-363)
  - Formula:
    $$\text{TaxableValue} = \text{SellingPrice} \times \text{Quantity}$$
    $$\text{GstAmount} = \text{Round}\left(\frac{\text{TaxableValue} \times \text{GstRate}}{100}\right)$$
    $$\text{LineTotal} = \text{TaxableValue} + \text{GstAmount}$$

### 2.2 Place of Supply & Tax Distribution Rules
- **Source Citation:** `server/routes/billing.js` (Lines 282-300, 365-375)
- **Store State Code Identification:** The system inspects `config.json:billDesign.gstin_number`. The first 2 digits of the store's 15-character GSTIN represent the State Code (e.g., `32` for Kerala, `29` for Karnataka, `27` for Maharashtra). Defaults to `32` if unconfigured.
- **Supply Type Determination:**
  - If `supply_type === 'INTER_STATE'` OR (`customer_state_code` is provided and $\neq$ `storeStateCode`), the transaction is classified as **Inter-State**.
  - Otherwise, the transaction is classified as **Intra-State**.
- **Tax Allocation & Odd-Paise Handling:**
  - **Inter-State:** Entire GST amount is allocated to Integrated GST:
    $$\text{IGST} = \text{GstAmount},\quad \text{CGST} = 0,\quad \text{SGST} = 0$$
  - **Intra-State:** GST is split equally between Central GST (CGST) and State GST (SGST):
    $$\text{CGST} = \text{Floor}\left(\frac{\text{GstAmount}}{2}\right)$$
    $$\text{SGST} = \text{GstAmount} - \text{CGST}$$
  - **Odd-Paise Rule:** If $\text{GstAmount}$ is an odd number of paise (e.g., 15 paise), SGST receives the extra 1 paise (CGST = 7, SGST = 8). CGST + SGST always equals total GST with 0 loss.

---

## 3. Flexible Selling Price Override Rules

- **Source Citation:** `server/routes/billing.js` (Lines 318-343)
- Cashiers can modify the selling price of any item directly in the active cart for bargaining or seasonal discounts.
- **Guardrail 1: Price Above Acquisition Cost:**
  - If $\text{NewPrice} \ge \text{purchase\_price}$, any authenticated cashier can override the price. The system marks `is_price_overridden = TRUE` and records `overrideReason = 'Cashier flexible price override for this bill'`.
- **Guardrail 2: Price Below Acquisition Cost (Loss Prevention):**
  - If $\text{NewPrice} < \text{purchase\_price}$, cashiers are strictly blocked from submitting the checkout unless an elevated administrator authorization token (`admin_override_token` or `authorized_by`) is supplied.
  - An Admin user (`ROLES.ADMIN` or `ROLES.STORE_MANAGER`) can approve below-cost sales. The reason is explicitly recorded in `invoice_items.price_override_reason` for auditing.

---

## 4. Invoice Checkout Lifecycle & ACID Transaction Workflow

The checkout endpoint (`POST /api/billing/checkout`) executes an atomic multi-step pipeline wrapped inside a PostgreSQL transaction:

```mermaid
sequenceDiagram
    autonumber
    participant Client as POS Frontend (pos.js)
    participant Route as Billing Route (billing.js)
    participant Lock as Financial Coordinator
    participant PG as PostgreSQL (Client)

    Client->>Route: POST /api/billing/checkout (Payload + client_txn_id)
    Route->>Route: Check Active In-Memory Checkout Set (activeCheckoutTxns)
    Route->>Lock: acquireFinancialLock('CHECKOUT', client_txn_id)
    Route->>PG: Check Idempotency (invoices.client_txn_id or payments)
    alt Transaction Previously Processed
        Route-->>Client: HTTP 200 (duplicate: true, return existing invoice)
    end
    Route->>PG: BEGIN
    Route->>PG: Validate Customer & Lock Stock (SELECT * FROM products WHERE id = ANY)
    Route->>Route: Validate Sufficient Stock for all items
    Route->>Route: Calculate Line Taxes, Discounts & Profit
    Route->>PG: Decrement Stock (UPDATE products SET stock = stock - qty)
    Route->>PG: Insert Invoice (INSERT INTO invoices RETURNING id)
    Route->>PG: Batch Insert Invoice Items (batchInsertInvoiceItems)
    Route->>PG: Insert Initial Payment Record (INSERT INTO invoice_payments)
    Route->>PG: COMMIT
    Route->>Lock: Release Financial Lock
    Route-->>Client: HTTP 201 (success: true, invoice data)
```

1. **In-Flight Lock Check:** If `client_txn_id` is already being processed, the server immediately returns `HTTP 409 Conflict` to prevent race conditions.
2. **Cross-Process Mutex:** `financialCoordinator.acquireFinancialLock()` acquires an exclusive system lock to prevent database interference during system maintenance.
3. **Idempotency Verification:** If `client_txn_id` already exists in `invoices` or `invoice_payments`, the server returns the existing invoice record with `HTTP 200 OK (duplicate: true)` without deducting inventory a second time.
4. **Stock Validation:** The server queries all product IDs in parallel. If any product's current `stock < requested_quantity`, the transaction immediately aborts with an error: `"Insufficient stock for [Product Name]" `.
5. **Stock Deduction:** `UPDATE products SET stock = stock - qty WHERE id = product_id` decrements inventory directly in the active transaction.
6. **Payment Status Determination:**
   - If $\text{amount\_paid} == \text{final\_total}$: `payment_status = 'PAID'`, $\text{balance\_due} = 0$.
   - If $\text{amount\_paid} == 0$: `payment_status = 'UNPAID'`, $\text{balance\_due} = \text{final\_total}$ (Khata Credit).
   - If $0 < \text{amount\_paid} < \text{final\_total}$: `payment_status = 'PARTIAL'`, $\text{balance\_due} = \text{final\_total} - \text{amount\_paid}$.
7. **Payment Recording:** An initial payment entry is logged in `invoice_payments` recording the exact cash or credit received at the counter.

---

## 5. Product Variants, Custom Units & Soft Deletion

### 5.1 Custom Quantity & Measurement Units
- **Source Citation:** `server/routes/products.js` (Lines 158-180, 370-384)
- **Pack Size Precision:** `products.pack_size` is stored as `NUMERIC(15,4)`. This allows store owners to define arbitrary quantities:
  - Small fractions: `0.25`, `0.5`, `1.25`.
  - Bulk / industrial quantities: `50`, `100`, `1000`, `15000`.
- **Measurement Units:** Supported standard units include `PCS`, `KG`, `G`, `L`, `ML`, `BOX`, `PACK`, `BOTTLE`, `METER`, `BUNDLE`, `ROLL`, `CAN`, `STRIP`, `DOZEN`, as well as arbitrary custom text units.
- **Variant Identification:** When multiple products share the same root name (e.g. *"Basmati Rice"*), the system resolves the billing label as:
  $$\text{ResolvedName} = \text{ProductName} + \text{" - "} + \text{PackSize} + \text{" "} + \text{MeasurementUnit}$$
  *(e.g., "Basmati Rice - 5 KG" vs "Basmati Rice - 10 KG")*.

### 5.2 Secure Product Editing & Audit Trail
- **Source Citation:** `server/routes/products.js` (Lines 251-496)
- **Role Enforcement:** Staff cashiers are blocked (`HTTP 403 Forbidden`). Only `ADMIN` or `STORE_MANAGER` roles can edit product parameters.
- **Mandatory Admin Password Confirmation:** Even authenticated administrators must provide their current password (`1976` or configured secret) in the edit request payload.
- **Stock Movement Auditing:** If an edit alters the `stock` quantity, `stockMovementService.recordMovement()` automatically records an `ADMIN_EDIT_ADD` or `ADMIN_EDIT_DEDUCT` entry in `stock_movements`.
- **Field Change Auditing:** `productAuditService.recordAudit()` logs previous values vs new values for every modified field in `product_audit_history`.

### 5.3 Soft Deletion & 60-Second Undo Recovery
- **Source Citation:** `server/routes/products.js` (Lines 608-730)
- **Soft Deletion (`DELETE /api/products/:id`):**
  - Sets `is_deleted = TRUE` and `deleted_at = NOW()`.
  - **Critical Rule:** Hard deletion (`DELETE FROM products`) is strictly prohibited. This ensures all historical `invoice_items` foreign keys remain intact.
- **Undo Restoration (`POST /api/products/:id/restore`):**
  - Restores `is_deleted = FALSE` and `deleted_at = NULL`.
  - Enforces a 60-second undo window (`max_age_seconds: 60`). If elapsed time exceeds 60 seconds, undo restoration fails with `HTTP 410 Gone` unless an administrative `force: true` flag is passed.
  - Verifies that the product's barcode/SKU has not been claimed by another active product while deleted.

---

## 6. Customer Khata Credit & FIFO Payment Allocation

### 6.1 Khata Account Structure
- Customers maintain an ongoing ledger balance represented by unpaid or partially paid invoices.
- **Outstanding Dues Formula:**
  $$\text{TotalOutstanding} = \sum \text{invoices.balance\_due} \quad (\text{where } \text{balance\_due} > 0)$$

### 6.2 FIFO (First-In, First-Out) Dues Debt Allocation
- **Source Citation:** `server/routes/customers.js` (Lines 675-780)
- When a customer pays a partial or lump-sum amount toward their debt via `POST /api/customers/:id/pay-dues`, the payment is **not** applied arbitrarily. It settles outstanding invoices in strict chronological order:

```mermaid
flowchart TD
    Payment["Customer Dues Payment Received: ₹P"] --> Query["SELECT * FROM invoices WHERE user_id = $id AND balance_due > 0 ORDER BY id ASC"]
    Query --> Loop{"Remaining Payment P > 0?"}
    
    Loop -->|Yes| NextInv["Inspect Oldest Unpaid Invoice Inv_k"]
    NextInv --> Alloc["Allocated = Min(P, Inv_k.balance_due)<br/>New Balance = Inv_k.balance_due - Allocated<br/>New Paid = Inv_k.amount_paid + Allocated"]
    Alloc --> StatusCheck{"New Balance == 0?"}
    StatusCheck -->|Yes| SetPaid["Status = 'PAID'"]
    StatusCheck -->|No| SetPart["Status = 'PARTIAL'"]
    SetPaid --> LogPay["INSERT INTO invoice_payments<br/>UPDATE invoices SET balance_due, amount_paid, payment_status"]
    SetPart --> LogPay
    LogPay --> Decr["P = P - Allocated"]
    Decr --> Loop
    
    Loop -->|No| Done["All Payment Distributed.<br/>Recalculate Total Customer Dues."]
```

- **Debt Overpayment Guard:** Payment amount cannot exceed total outstanding debt. If $\text{payment} > \text{total\_dues}$, the transaction immediately rejects.
- **Individual Receipt Allocation:** Each invoice settlement generates a distinct row in `invoice_payments` linked to that specific `invoice_id`, preserving an audit trail of which payments cleared which historical bills.

---

## 7. Cash Drawer & Daily Shift Reconciliation

- **Source Citation:** `server/services/cashClosingService.js` (Lines 80-250)
- The cash drawer system enforces strict separation between physical currency in the till and digital/bank transactions.

### 7.1 Expected Closing Cash Equation
$$\text{ExpectedCash} = \text{OpeningFloat} + \text{CashSales} + \text{KhataCashReceived} - \text{CashRefunds} - \text{CashExpenses} - \text{CashWithdrawals}$$

Where:
- **$\text{OpeningFloat}$:** Counted float entered at the beginning of the shift.
- **$\text{CashSales}$:** Sum of `amount_paid` from POS invoices created today (excluding digital/UPI tags).
- **$\text{KhataCashReceived}$:** Cash dues collected today against past invoices (excluding initial checkout notes).
- **$\text{CashRefunds}$:** Cash returned to customers (defaults to 0 in standard retail mode).
- **$\text{CashExpenses}$:** Shop expenses paid in physical cash today.
- **$\text{CashWithdrawals}$:** Cash withdrawn during the day for owner drawings or bank deposits.

### 7.2 Digital Cash Isolation
Transactions paid via UPI, card, or direct bank transfer are recorded in sales revenue but are strictly excluded from expected physical cash. Cashiers cannot balance physical till shortages by claiming digital inflows.

### 7.3 Discrepancy & Overnight Cash Handover
- **Discrepancy Calculation:**
  $$\text{Discrepancy} = \text{CountedPhysicalCash} - \text{ExpectedClosingCash}$$
  - $\text{Discrepancy} > 0$: **Cash Over** (surplus physical cash in till).
  - $\text{Discrepancy} < 0$: **Cash Short** (missing physical cash from till).
  - $\text{Discrepancy} == 0$: **Balanced Drawer**.
- **Overnight Withdrawal & Next-Day Opening Float:**
  - When closing the till, the store owner or manager removes a portion of the physical cash (Overnight Withdrawal) and leaves a base float in the till.
  - Formula:
    $$\text{NextDayOpeningFloat} = \text{CountedPhysicalCash} - \text{OvernightCashTakenOut}$$
  - The next morning's shift automatically inherits this $\text{NextDayOpeningFloat}$ as its starting cash balance.

---

## 8. Accounting Cash-Book & Ledger Engine

- **Source Citation:** `server/services/accountingService.js` (Lines 250-520)
- The Daily Cash-Book implements a traditional merchant register tracking physical and bank cash flow:

### 8.1 Transaction Aggregation Sources
1. **Invoices:** Sales bills, immediate cash received, and credit amounts due.
2. **Khata Collections:** Past dues collected from credit customers.
3. **Expenses:** Approved shop operational expenses and supplier payments.
4. **Stock Purchases:** Inbound inventory shipments recorded via `stock_movements`.
5. **Cash Closings:** Day opening float entries, shift reconciliations, and discrepancies.
6. **Accounting Adjustments:** Manual audit-logged cash or bank adjustments.

### 8.2 Chronological Running Cash Balance
Entries are ordered chronologically: Opening Float first, then by timestamp ascending, then by ID ascending.
$$\text{RunningBalance}_i = \begin{cases} 
\text{CashReceived}_0 & \text{if } i = 0 \text{ (Opening Float)} \\
\text{RunningBalance}_{i-1} + \text{CashReceived}_i - \text{ExpensesPaid}_i & \text{if } i > 0
\end{cases}$$

### 8.3 Manual Accounting Adjustments Guardrail
Manual adjustments (`POST /api/accounting/adjustments`) allow store owners to correct balances (e.g., cash added for change, bank deposit, unexplained cash correction). Every adjustment **must** include a non-empty `reason` field which is permanently preserved in `accounting_adjustments`.

---

## 9. Feature Flag Dependency Rules

- **Source Citation:** `server/featureFlags.js` (Lines 110-185)
- The application includes two centralized feature flags:
  1. `CUSTOMER_NETWORK_ENABLED` (Customer referral tree & lineage)
  2. `MLM_FEATURE_ENABLED` (5-Level MLM dividend commission engine)
- **Dependency Invariant Rules:**
  - **Rule A:** The 5-Level System cannot be enabled unless Customer Network Features are also enabled.
  - **Rule B:** Customer Network Features cannot be disabled while the 5-Level System is active. The user must disable the 5-Level System first.
  - Both features default to `false` in standard retail POS operation.
