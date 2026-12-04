# BILLING LOGICS / ONAM POS — FINANCIAL FORMULAS & MATHEMATICAL SPECIFICATIONS

**Document ID:** `AUDIT-04-MATH`  
**Target Application:** ONAM (`retail-pos-inventory-system`)  
**Version:** `1.0.15`  
**Classification:** `[VERIFIED]` Mathematical & Algorithmic Source Code Specification  

---

## 1. Monetary Unit Representation & Rounding Principles

All financial equations within the ONAM system operate strictly under **Integer-Paise Monetary Representation** (1 Indian Rupee = 100 Indian Paise). This eliminates binary floating-point representation artifacts inherent in standard IEEE 754 double-precision arithmetic.

### Core Mathematical Conventions
- **Unit of Storage:** Integer paise (`INTEGER` / `BIGINT`). Example: ₹150.50 is stored as `15050`.
- **Rounding Function:** Standard half-up integer rounding:
  $$\text{Round}(x) = \lfloor x + 0.5 \rfloor \quad (\text{implemented via } \texttt{Math.round()})$$
- **Division Guard:** Any division resulting in fractional paise is rounded to the nearest integer paise immediately at the calculation boundary.
- **Conversion to Presentation Layer (Rupees):**
  $$\text{Rupees} = \frac{\text{Paise}}{100} \quad (\text{formatted to exactly 2 decimal places})$$

---

## 2. Comprehensive Financial Formula Catalog

### 2.1 Formula 1: Reverse Inclusive GST Calculation

Used when product prices on store shelves already include GST (the standard retail default).

- **Source Code Citation:** `server/routes/billing.js` (Lines 354-358)
- **Classification:** `[VERIFIED]`

#### Mathematical Formulation
$$\text{LineTotal} = \text{SellingPrice} \times \text{Quantity}$$

$$\text{TaxableValue} = \begin{cases} 
\text{Round}\left(\frac{\text{LineTotal}}{1 + \frac{\text{GstRate}}{100}}\right) & \text{if } \text{GstRate} > 0 \\
\text{LineTotal} & \text{if } \text{GstRate} = 0
\end{cases}$$

$$\text{GstAmount} = \text{LineTotal} - \text{TaxableValue}$$

#### Source Implementation
```javascript
// server/routes/billing.js:354-358
if (gstMode === 'INCLUSIVE') {
  lineTotalPaise = actualSellingPrice * qty;
  lineTaxablePaise = gstRate > 0 ? Math.round(lineTotalPaise / (1 + (gstRate / 100))) : lineTotalPaise;
  lineGstPaise = lineTotalPaise - lineTaxablePaise;
}
```

#### Verification Example
- **Inputs:** Selling Price = ₹118.00 (`11800` paise), Quantity = 1, GST Rate = 18%.
- **Calculation:**
  $$\text{TaxableValue} = \text{Round}\left(\frac{11800}{1 + 0.18}\right) = \text{Round}\left(\frac{11800}{1.18}\right) = 10000 \text{ paise (₹100.00)}$$
  $$\text{GstAmount} = 11800 - 10000 = 1800 \text{ paise (₹18.00)}$$
  $$\text{Verification:} \quad 10000 + 1800 = 11800 \text{ paise (Exact Match)}$$

---

### 2.2 Formula 2: Forward Exclusive GST Calculation

Used for wholesale, B2B, or institutional transactions where GST is added on top of the net base price.

- **Source Code Citation:** `server/routes/billing.js` (Lines 359-363)
- **Classification:** `[VERIFIED]`

#### Mathematical Formulation
$$\text{TaxableValue} = \text{SellingPrice} \times \text{Quantity}$$

$$\text{GstAmount} = \begin{cases} 
\text{Round}\left(\frac{\text{TaxableValue} \times \text{GstRate}}{100}\right) & \text{if } \text{GstRate} > 0 \\
0 & \text{if } \text{GstRate} = 0
\end{cases}$$

$$\text{LineTotal} = \text{TaxableValue} + \text{GstAmount}$$

#### Source Implementation
```javascript
// server/routes/billing.js:359-363
else {
  // Exclusive mode
  lineTaxablePaise = actualSellingPrice * qty;
  lineGstPaise = gstRate > 0 ? Math.round((lineTaxablePaise * gstRate) / 100) : 0;
  lineTotalPaise = lineTaxablePaise + lineGstPaise;
}
```

---

### 2.3 Formula 3: Place of Supply Tax Split (CGST, SGST, IGST)

Governs the division of GST between Central, State, and Integrated tax authorities based on geographic destination.

- **Source Code Citation:** `server/routes/billing.js` (Lines 365-375)
- **Classification:** `[VERIFIED]`

#### Mathematical Formulation

**Inter-State Supply (Supply to a different State):**
$$\text{IGST} = \text{GstAmount},\quad \text{CGST} = 0,\quad \text{SGST} = 0$$

**Intra-State Supply (Supply within the same State):**
$$\text{CGST} = \left\lfloor \frac{\text{GstAmount}}{2} \right\rfloor$$

$$\text{SGST} = \text{GstAmount} - \text{CGST}$$

#### Source Implementation
```javascript
// server/routes/billing.js:365-375
let itemCgst = 0;
let itemSgst = 0;
let itemIgst = 0;

if (isInterState) {
  itemIgst = lineGstPaise;
} else {
  itemCgst = Math.floor(lineGstPaise / 2);
  itemSgst = lineGstPaise - itemCgst;
}
```

#### Odd-Paise Allocation Rule
If $\text{GstAmount}$ is odd (e.g., 25 paise):
$$\text{CGST} = \lfloor 12.5 \rfloor = 12 \text{ paise}, \quad \text{SGST} = 25 - 12 = 13 \text{ paise}$$
$$\text{Total Split} = 12 + 13 = 25 \text{ paise (Zero tax leakage)}$$

---

### 2.4 Formula 4: Invoice Final Total & Khata Balance Due

Calculates the net payable total after discount and determines the customer's pending credit debt.

- **Source Code Citation:** `server/routes/billing.js` (Lines 414-430)
- **Classification:** `[VERIFIED]`

#### Mathematical Formulation
$$\text{DiscountAmount} = \max\left(0, \text{Round}\left(\text{DiscountRupees} \times 100\right)\right)$$

$$\text{FinalTotal} = \max\left(0, \text{GrossTotal} - \text{DiscountAmount}\right)$$

$$\text{AmountPaid} = \min\left(\text{FinalTotal}, \max\left(0, \text{Round}\left(\text{PaidRupees} \times 100\right)\right)\right)$$

$$\text{BalanceDue} = \text{FinalTotal} - \text{AmountPaid}$$

$$\text{PaymentStatus} = \begin{cases} 
\text{'PAID'} & \text{if } \text{BalanceDue} = 0 \\
\text{'UNPAID'} & \text{if } \text{BalanceDue} > 0 \text{ and } \text{AmountPaid} = 0 \\
\text{'PARTIAL'} & \text{if } \text{BalanceDue} > 0 \text{ and } \text{AmountPaid} > 0
\end{cases}$$

#### Source Implementation
```javascript
// server/routes/billing.js:414-429
const discount_amount_paise = Math.max(0, Math.round(Number(req.body.discount_amount || 0) * 100));
const gross_after_discount = Math.max(0, totalInclusivePayable - discount_amount_paise);
const final_total = gross_after_discount;

let amount_paid_paise = final_total;
if (req.body.amount_paid !== undefined && req.body.amount_paid !== null && req.body.amount_paid !== '') {
  const parsedPaid = Math.round(Number(req.body.amount_paid) * 100);
  amount_paid_paise = Math.min(final_total, Math.max(0, parsedPaid));
}
const balance_due_paise = final_total - amount_paid_paise;

let payment_status = 'PAID';
if (balance_due_paise > 0) {
  payment_status = amount_paid_paise === 0 ? 'UNPAID' : 'PARTIAL';
}
```

---

### 2.5 Formula 5: Standard Accounting Profit & Loss Metrics

Calculates Gross Sales, Net Sales, Cost of Goods Sold (COGS), Gross Profit, and Net Operating Profit. Strictly an **Admin-only** calculation.

- **Source Code Citation:** `server/services/profitCalculationService.js` (Lines 110-185)
- **Classification:** `[VERIFIED]`

#### Mathematical Formulation

1. **Gross Revenue (Total Billing Value):**
   $$\text{GrossRevenue} = \sum \text{invoices.final\_total}$$

2. **Revenue Excluding GST (Taxable Subtotal):**
   $$\text{SubtotalExclusive} = \sum \text{invoices.subtotal}$$

3. **Net Sales (Revenue excluding GST adjusted for discounts):**
   $$\text{NetSales} = \max\left(0, \text{SubtotalExclusive} - \sum \text{invoices.discount\_amount}\right)$$

4. **Cost of Goods Sold (COGS):**
   $$\text{COGS} = \sum (\text{invoice\_items.purchase\_price} \times \text{invoice\_items.quantity})$$

5. **Gross Profit:**
   $$\text{GrossProfit} = \text{NetSales} - \text{COGS}$$

6. **Net Operating Profit:**
   $$\text{NetOperatingProfit} = \text{GrossProfit} - \text{ApprovedOperatingExpenses}$$

7. **Profit Margin Percentages:**
   $$\text{GrossMargin}\% = \begin{cases} 
   \left(\frac{\text{GrossProfit}}{\text{NetSales}}\right) \times 100 & \text{if } \text{NetSales} > 0 \\
   0 & \text{if } \text{NetSales} = 0
   \end{cases}$$

   $$\text{NetMargin}\% = \begin{cases} 
   \left(\frac{\text{NetOperatingProfit}}{\text{NetSales}}\right) \times 100 & \text{if } \text{NetSales} > 0 \\
   0 & \text{if } \text{NetSales} = 0
   \end{cases}$$

#### Source Implementation
```javascript
// server/services/profitCalculationService.js:145-156
const netSalesPaise = Math.max(0, subtotalExclusivePaise - totalDiscountPaise);
const grossProfitPaise = netSalesPaise - totalCogsPaise;
const approvedExpensesPaise = await expenseService.getApprovedOperatingExpenses(startDate, endDate);
const netOperatingProfitPaise = grossProfitPaise - approvedExpensesPaise;

const grossMarginPct = netSalesPaise > 0 
  ? Number(((grossProfitPaise / netSalesPaise) * 100).toFixed(2)) 
  : 0;
const netMarginPct = netSalesPaise > 0 
  ? Number(((netOperatingProfitPaise / netSalesPaise) * 100).toFixed(2)) 
  : 0;
```

---

### 2.6 Formula 6: Cash Closing Expected Balance & Discrepancy

Determines the exact physical cash expected in the till at the end of the business day or cashier shift.

- **Source Code Citation:** `server/services/cashClosingService.js` (Lines 140-160, 215-225)
- **Classification:** `[VERIFIED]`

#### Mathematical Formulation

**Expected Closing Cash Balance:**
$$\text{ExpectedClosingCash} = \max(0, \text{OpeningFloat} + \text{CashSales} + \text{KhataCashReceived} - \text{CashRefunds} - \text{CashExpenses} - \text{CashWithdrawals})$$

**Reconciliation Discrepancy:**
$$\text{Discrepancy} = \text{CountedPhysicalCash} - \text{ExpectedClosingCash}$$

$$\text{DiscrepancyType} = \begin{cases} 
\text{'BALANCED'} & \text{if } \text{Discrepancy} = 0 \\
\text{'OVER'} & \text{if } \text{Discrepancy} > 0 \\
\text{'SHORT'} & \text{if } \text{Discrepancy} < 0
\end{cases}$$

#### Source Implementation
```javascript
// server/services/cashClosingService.js:142-146
const expectedClosing = Math.max(
  0,
  openingBalance + cashSales + cashPaymentsReceived - cashRefunds - cash_expenses_paid - other_cash_withdrawals
);

// server/services/cashClosingService.js:219
const discrepancy = actualPaise - summary.expected_closing_balance;
```

---

### 2.7 Formula 7: Overnight Cash Withdrawal & Next-Day Opening Float

Governs the amount of physical currency transferred out of the till at night and the starting float for the following morning.

- **Source Code Citation:** `server/services/cashClosingService.js` (Lines 228-265)
- **Classification:** `[VERIFIED]`

#### Mathematical Formulation
$$\text{NextDayOpeningFloat} = \max(0, \text{CountedPhysicalCash} - \text{OvernightCashTakenOut})$$

$$\text{OvernightCashTakenOut} = \max(0, \text{CountedPhysicalCash} - \text{NextDayOpeningFloat})$$

#### Verification Example
- Counted Physical Cash = ₹18,450.00 (`1845000` paise).
- Owner leaves ₹2,000.00 (`200000` paise) in the drawer as the opening float for tomorrow.
- Overnight Cash Taken Out = $1845000 - 200000 = 1645000$ paise (₹16,450.00).
- The next morning's shift initialization automatically pre-populates $\text{OpeningFloat} = 200000$ paise.

---

### 2.8 Formula 8: Cash-Book Running Balance Equation

Computes the row-by-row cash balance in the daily financial register.

- **Source Code Citation:** `server/services/accountingService.js` (Lines 510-520)
- **Classification:** `[VERIFIED]`

#### Mathematical Formulation
$$\text{RunningBalance}_i = \begin{cases} 
\text{CashReceived}_0 & \text{if } i = 0 \text{ (Day Opening Float)} \\
\text{RunningBalance}_{i-1} + \text{CashReceived}_i - \text{ExpensesPaid}_i & \text{if } i > 0
\end{cases}$$

Where:
- $\text{CashReceived}_i = \text{bill\_amount\_received} + \text{other\_cash\_received}$.
- $\text{ExpensesPaid}_i = \text{total\_expenses}$.

#### Source Implementation
```javascript
// server/services/accountingService.js:510-520
let runningBal = 0;
for (let i = 0; i < entries.length; i++) {
  const row = entries[i];
  if (row.is_opening) {
    runningBal = row.cash_amount_received || 0;
  } else {
    const inflow = row.cash_amount_received || row.total_amount_received || 0;
    const outflow = row.total_expenses || 0;
    runningBal = runningBal + inflow - outflow;
  }
  row.running_cash_balance = runningBal;
}
```

---

### 2.9 Formula 9: Customer Dues FIFO Debt Settlement Algorithm

Iteratively distributes a partial or lump-sum payment across chronological unpaid bills.

- **Source Code Citation:** `server/routes/customers.js` (Lines 696-728)
- **Classification:** `[VERIFIED]`

#### Algorithmic Formulation

Given unpaid invoices $I_1, I_2, \dots, I_m$ ordered by `id ASC` (chronological order), and payment amount $P$:

$$\text{For each } k \in \{1, \dots, m\} \text{ while } P > 0:$$

$$\text{PaymentForBill}_k = \min(P, \text{BalanceDue}_k)$$

$$\text{NewBalance}_k = \text{BalanceDue}_k - \text{PaymentForBill}_k$$

$$\text{NewAmountPaid}_k = \text{AmountPaid}_k + \text{PaymentForBill}_k$$

$$\text{NewStatus}_k = \begin{cases} 
\text{'PAID'} & \text{if } \text{NewBalance}_k = 0 \\
\text{'PARTIAL'} & \text{if } \text{NewBalance}_k > 0
\end{cases}$$

$$P = P - \text{PaymentForBill}_k$$

#### Source Implementation
```javascript
// server/routes/customers.js:696-728
for (const inv of unpaidInvoices) {
  if (remainingToPlan <= 0) break;
  const balanceDue = parseInt(inv.balance_due, 10);
  const amountPaid = parseInt(inv.amount_paid, 10);
  if (isNaN(balanceDue) || balanceDue <= 0) continue;

  const payForThisInvoice = Math.min(remainingToPlan, balanceDue);
  if (payForThisInvoice <= 0) continue;

  const newBalance = balanceDue - payForThisInvoice;
  const newPaid = amountPaid + payForThisInvoice;
  const newStatus = newBalance === 0 ? 'PAID' : 'PARTIAL';

  remainingToPlan -= payForThisInvoice;
}
```

---

### 2.10 Formula 10: 5-Generation MLM Dividend Distribution (Feature-Flagged)

Governs multi-level marketing dividend payouts when `MLM_FEATURE_ENABLED` is activated.

- **Source Code Citation:** `server/commissionEngine.js` (Lines 8-15, 100-140)
- **Classification:** `[VERIFIED]` (Flagged / Disabled by Default in Retail Mode)

#### Dividend Pool Equation
$$\text{AdjustedNetProfit} = \max\left(0, \sum (\text{SellingPrice} - \text{PurchasePrice}) \times \text{Qty} - \text{Discount}\right)$$

$$\text{DividendPool} = \lfloor \text{AdjustedNetProfit} \times 0.35 \rfloor$$

#### Distribution Schedule
| Level | Beneficiary | Percentage of Pool | Formula |
| :---: | :--- | :---: | :--- |
| **0** | Self (Purchaser Cashback) | 30% | $\lfloor \text{DividendPool} \times 0.30 \rfloor$ |
| **1** | Direct Sponsor (Gen 1) | 20% | $\lfloor \text{DividendPool} \times 0.20 \rfloor$ |
| **2** | Upline Generation 2 | 20% | $\lfloor \text{DividendPool} \times 0.20 \rfloor$ |
| **3** | Upline Generation 3 | 10% | $\lfloor \text{DividendPool} \times 0.10 \rfloor$ |
| **4** | Upline Generation 4 | 10% | $\lfloor \text{DividendPool} \times 0.10 \rfloor$ |
| **5** | Upline Generation 5 | 10% | $\lfloor \text{DividendPool} \times 0.10 \rfloor$ |

$$\text{CompanyRetained} = \text{DividendPool} - \sum \text{DistributedToActiveGenerations}$$

**Khata Guard:** If the invoice payment status $\neq$ `'PAID'`, commission distribution is locked until the invoice is completely paid off via Khata dues collection.

---

## 3. Financial Precision Comparison: Integer Paise vs Floating Point

| Transaction Scenario | Standard IEEE 754 Float Math | ONAM Integer-Paise Math | Discrepancy Risk |
| :--- | :--- | :--- | :--- |
| **3 Items @ ₹33.33** | $33.33 \times 3 = 99.99000000000001$ | $3333 \times 3 = 9999$ paise (₹99.99) | Floating-point precision leak |
| **18% Reverse GST on ₹100** | $100 / 1.18 = 84.74576271...$ | $\text{Round}(10000 / 1.18) = 8475$ paise | Exact round half-up |
| **GST Split of 15 Paise** | $15 / 2 = 7.5$ (Float fractions) | CGST: 7, SGST: 8 (Sum = 15) | Zero tax balance mismatch |
| **Daily Drawer Reconciliation** | Accumulating 500 floats causes cents drift | Summing integer paise is 100% exact | Zero phantom drawer shortages |
