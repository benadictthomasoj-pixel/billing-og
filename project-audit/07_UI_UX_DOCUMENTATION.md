# BILLING LOGICS / ONAM POS — UI/UX ARCHITECTURE & DESIGN SYSTEM AUDIT

**Document ID:** `AUDIT-07-UIUX`  
**Target Application:** ONAM (`retail-pos-inventory-system`)  
**Version:** `1.0.15`  
**Classification:** `[VERIFIED]` Comprehensive Frontend UI/UX Specification  

---

## 1. Single-Page Application (SPA) Layout Architecture

The ONAM user interface is structured as a responsive, high-performance, single-page application contained within `public/index.html` (4,727 lines of HTML) and styled via Tailwind CSS combined with custom design tokens in `public/css/pos.css`.

### 1.1 Global Layout Wireframe

```
+--------------------------------------------------------------------------------------------------+
| ONAM POS  [Store Brand]          [Network: Online]   [Shift: OPEN]       [Profile: ONAM Staff v] |  <-- Topbar
+-------------------+------------------------------------------------------------------------------+
| [F1] POS Billing  | VIEWPORT CONTAINER (#main-content)                                           |
| [F2] Inventory    |                                                                              |
| [F3] Customers    |   +----------------------------------------------------------------------+   |
| [F4] Expenses     |   | Active View (e.g., view-pos, view-inventory, view-accounting)        |   |
| [F6] Cash Closing |   |                                                                      |   |
| Sales History     |   |                                                                      |   |
| Sales Reports     |   |                                                                      |   |
| Khata Dues        |   |                                                                      |   |
| My Activity       |   |                                                                      |   |
| ----------------- |   +----------------------------------------------------------------------+   |
| (Admin Tabs)      |                                                                              |
| Profit & Loss     |                                                                              |
| Staff Mgmt        | MODALS LAYER (Hidden until triggered)                                        |
| Accounting        | - #product-modal, #admin-auth-modal, #receipt-modal, #shift-opening-modal... |
| Settings          |                                                                              |
+-------------------+------------------------------------------------------------------------------+
| Status Footer: Database Online (127.0.0.1:5432/onam_pos) | User: Cashier Terminal | v1.0.15       |
+--------------------------------------------------------------------------------------------------+
```

1. **Top Navigation Bar (`#topbar`):**
   - Left: Store branding and logo.
   - Center: Real-time network status pill (`Online` / `Offline`), active drawer shift indicator (`Shift: OPEN` / `CLOSED`), and database health status.
   - Right: Software update notification bell and the **Workspace Switcher Dropdown Button**.
2. **Left Navigation Sidebar (`#sidebar`):**
   - Displays accessible operational tabs based on the active workspace.
   - Supports keyboard navigation (F1-F9 hotkeys).
3. **Main Content Container (`#main-content`):**
   - Holds 16 view sections (`#view-pos`, `#view-inventory`, `#view-accounting`, etc.).
   - Exactly one view has class `active` at any time; others are hidden via `display: none`.
4. **Modal Dialogs Container:**
   - Overlay backdrop with 20 specialized modal dialogs.

---

## 2. Dual-Portal Workspace Switcher Architecture

- **Source Code Citation:** `public/js/workspaceSwitcher.js` (Lines 1-360)
- **Classification:** `[VERIFIED]`

The application enforces a dual-workspace paradigm accessible via the Top-Right profile dropdown:

```mermaid
stateDiagram-v2
    [*] --> StaffPortal: Application Launch (Default)
    
    state StaffPortal {
        [*] --> 10PermittedModules
        10PermittedModules: Dashboard, POS, Inventory (Read-Only), Customers,
        10PermittedModules: Sales History, Sales Reports, Expenses, Khata,
        10PermittedModules: Cash Closing, My Activity
        note right of 10PermittedModules
            Cost prices, gross/net profits,
            and store margins strictly hidden.
        end note
    }

    state AdminPortal {
        [*] --> FullAdministrativeModules
        FullAdministrativeModules: Dashboard, Inventory (Full Edit/Delete), Accounting Cash-Book,
        FullAdministrativeModules: Profit & Loss, Staff Management, Settings & Customise,
        FullAdministrativeModules: Expenses Approval, Cash Closing Reconciliation
        note left of FullAdministrativeModules
            POS billing screen is hidden
            to prevent cashier billing under Admin.
        end note
    }

    StaffPortal --> AdminAuthPrompt: Select "ONAM Admin"
    AdminAuthPrompt --> AdminPortal: Correct Password ("1976")
    AdminAuthPrompt --> StaffPortal: Cancel / Incorrect Password
    
    AdminPortal --> StaffPortal: Select "ONAM Staff" (Direct Switch, No Password)
```

### Operational Behavior
- **Default Startup Workspace:** Automatically defaults to **ONAM Staff** on launch to allow floor cashiers to begin billing immediately without requiring the store owner's administrative password.
- **Switching to ONAM Admin:**
  - Clicking *"ONAM Admin"* opens `#admin-auth-modal`.
  - Prompts for the Admin password (default: `1976`).
  - Verifies credentials against backend `POST /api/auth/staff-login`.
  - Upon success, renders the Admin sidebar and unlocks Profit & Loss, Accounting Cash-Book, Staff Management, and Settings.
- **Switching to ONAM Staff:**
  - Clicking *"ONAM Staff"* immediately transitions the application to the Staff portal without prompting for a password.
  - Automatically redirects any open Admin-only tab to the operational Dashboard.

---

## 3. Screen-by-Screen Breakdown (All 16 Views)

### 3.1 `#view-pos` — Active Billing Register
- **Primary Users:** Cashier, Store Manager.
- **Layout:** Two-column split layout:
  - **Left Column (60%):** Real-time product search bar (`#pos-search-input`), HID barcode accumulator input (`#pos-barcode-input`), and live product search result cards.
  - **Right Column (40%):** Active cart table with line items, quantity increment/decrement buttons, flexible price override button, customer selection dropdown with mobile search, discount input, payment mode buttons (Cash, UPI, Split, Khata), and prominent `[F9] Complete Checkout` button.

### 3.2 `#view-inventory` — Product Catalog & Stock Management
- **Primary Users:** Store Admin, Store Manager, Cashier (Read-Only).
- **Features:**
  - Filterable, searchable data table displaying SKU, Name, Variant Description (Pack Size & Unit), Category, Stock Quantity, MRP, Selling Price, and GST Rate.
  - **Staff View:** Cost price (`purchase_price`) and Margin % columns are completely removed. Action buttons (`Edit`, `Delete`) are hidden.
  - **Admin View:** Displays Cost Price, Margin %, `+ Add Product` button, `Edit` button (triggers password confirmation), `Stock Adjust` modal, and `Delete` button.
  - Floating 60-second undo countdown toast appears when an item is deleted.

### 3.3 `#view-customers` — Customer Management
- Displays customer directory with search by name or 10-digit mobile number.
- Shows total lifetime spend, paid amounts, and current outstanding credit debt.
- `+ Add Customer` button triggers `#customer-modal`.
- `History` button opens customer ledger modal (`#customer-history-modal`).

### 3.4 `#view-khata` — Credit Dues Management
- Dedicated credit management dashboard.
- Highlights total pending store dues across all customers.
- Table lists customers with non-zero debt (`balance_due > 0`) ordered by debt descending.
- `Collect Dues` button opens `#collect-dues-modal` executing the FIFO debt settlement algorithm.
- AI Risk badge indicates default probability based on payment delay history.

### 3.5 `#view-sales-history` — Past Invoices Ledger
- Chronological list of all generated sales bills.
- Status badges: `PAID` (Green), `PARTIAL` (Amber), `UNPAID` (Red).
- Action buttons: `View Invoice`, `Reprint Thermal Bill`, `Reprint A4 Invoice`.

### 3.6 `#view-sales-reports` — Operational Sales Analytics
- Accessible to both Staff and Admin.
- Displays Total Sales Volume (Rupees), Total Bill Count, Average Bill Value, and Payment Mode Split.
- **Strict Privacy Guard:** Does not display Gross Profit, Net Operating Profit, or Product Cost Margins.

### 3.7 `#view-expenses` — Expense Voucher Manager
- **Staff View:** Displays a form to submit expense vouchers (Tea/Snacks, Store Supplies, Local Transport) with payment mode (Cash/UPI) and classification. Lists only vouchers submitted by the current user with status `PENDING`.
- **Admin View:** Displays all submitted vouchers across all staff. Shows `Approve` and `Reject` action buttons. Approved cash expenses automatically subtract from the daily cash drawer closing.

### 3.8 `#view-cash-closing` — Shift & Drawer Reconciliation
- Displays physical cash status cards: Opening Float, Cash Sales, Khata Dues Collected, Cash Expenses Paid, Expected Cash Balance.
- **Opening Shift:** Prompts cashier to enter counted morning float.
- **Closing Shift:** Form to enter physical counted cash, overnight cash withdrawal, and handover float for tomorrow.
- Highlights cash discrepancy with colored badge: `BALANCED` (Green), `OVER` (Blue), `SHORT` (Red).

### 3.9 `#view-my-activity` — Cashier Accountability Ledger
- Tailored for the logged-in cashier terminal.
- Displays bills generated during the cashier's active session, cash collected, and pending dues logged.

### 3.10 `#view-accounting` — Daily Cash-Book Ledger (Admin Only)
- Modeled after traditional merchant cash registers.
- 18-column financial grid displaying: Date, Bill Ref, Particulars, Purchase Amount, Sales Amount, Debit-Note, Bill Amount Received, Credit Due, Other Cash Received, Cash Amount Received, Total Received, Amount Payable, Purchase Paid, Return Paid, Advance Paid, Other Expenses, Total Expenses, and **Running Cash Balance**.
- Action buttons: `Record Adjustment` (opens `#acc-adjustment-modal`) and `Export CSV`.

### 3.11 `#view-profit-loss` — Profit & Loss Statement (Admin Only)
- Computes standard accounting P&L:
  - Gross Billing Sales (₹)
  - Sales Revenue Excluding GST (₹)
  - Discounts Given (₹)
  - Net Sales (₹)
  - Cost of Goods Sold / COGS (₹)
  - **Gross Profit (₹ & % Margin)**
  - Approved Operating Expenses (₹)
  - **Net Operating Profit (₹ & % Margin)**
- Filterable by Today, This Week, This Month, This Year, or Custom Date Range.

### 3.12 `#view-staff-management` — Staff Directory (Admin Only)
- Lists all staff accounts (`admin`, `manager`, `cashier`).
- Shows account role, active status, last login timestamp, and PIN lock status.
- `Add Staff Member` and `Reset PIN` actions.

### 3.13 `#view-settings` — System Settings & Customization
- Contains three major sections:
  1. **Store Identity & Bill Design:** Configures store name, address, contact, GSTIN, thermal receipt margins, font sizes, and footer text.
  2. **Customise Feature Controls:** Centralized toggles for 5-Level MLM and Customer Network features with dependency validation.
  3. **Full Backup & Restore:** Creates single-file `.onambackup` archives, validates backup manifests, and performs disaster recovery restores.

### 3.14 `#view-dashboard` — Executive KPI Overview
- Overview screen displaying top-selling products, sales trends, and quick action shortcuts.

### 3.15 `#view-reports` — General Reporting Hub
- Filterable reports for GST breakdowns, category-wise sales, and monthly tax liability.

### 3.16 `#view-payouts` — Legacy Payouts
- Historical customer payout approval table (retained for backward compatibility; hidden when MLM is disabled).

---

## 4. Modal Dialogs Catalog (All 20 Modals)

| Modal ID | Trigger Element | Key Input Fields | Submit Action | Auth Guard |
| :--- | :--- | :--- | :--- | :---: |
| `#admin-auth-modal` | Switcher: "ONAM Admin" | Admin Password Input | Unlocks Admin Portal | Public |
| `#admin-confirm-edit-modal`| Inventory: Edit Save | Admin Password Confirmation | Commits Product Edits | Admin/Mgr |
| `#product-modal` | Inventory: Add/Edit | Name, SKU, Pack Size, Unit, Prices, GST | Saves Product Record | Admin/Mgr |
| `#stock-modal` | Inventory: Adjust Stock | Current Stock, Stock Delta (+/-) | Adjusts Stock Level | Staff/Admin |
| `#customer-modal` | Customers: Add | Name, Mobile Number, Sponsor Mobile | Creates Customer | Staff/Admin |
| `#customer-history-modal` | Customers: History | None (Filterable invoice list) | Inspects Invoices | Staff/Admin |
| `#collect-dues-modal` | Khata: Collect Dues | Amount (₹), Payment Note | FIFO Dues Settlement | Staff/Admin |
| `#receipt-modal` | Checkout / Reprint | Format (Thermal 58/80, A4), Print Btn| Sends to Printer | Staff/Admin |
| `#bill-design-modal` | Settings: Bill Design | Store Name, GSTIN, Margins, Font Size | Saves `config.json` | Admin Only |
| `#shift-opening-modal` | Cash Closing: Open | Opening Float Amount (₹), Notes | Opens Active Shift | Staff/Admin |
| `#shift-previous-unclosed-modal`| Auto on launch | Alert confirmation buttons | Closes Old Shift | Staff/Admin |
| `#expense-modal` | Expenses: Add | Category, Description, Amount, Mode | Submits Voucher | Staff/Admin |
| `#acc-adjustment-modal`| Accounting: Adjust | Date, Type, Category, Amount, **Reason**| Logs Adjustment | Admin Only |
| `#acc-drilldown-modal` | Accounting: Drilldown | None (Read-only item breakdown) | Closes Modal | Admin Only |
| `#staff-login-modal` | Session Expire / Lock | Username, PIN | Authenticates User | Public |
| `#staff-add-modal` | Staff Mgmt: Add | Username, Full Name, Role, Initial PIN | Creates Staff User | Admin Only |
| `#force-change-pin-modal`| Post-login (must_change) | Current PIN, New PIN, Confirm PIN | Updates PIN Hash | Staff/Admin |
| `#full-backup-restore-modal`| Settings: Restore | Backup File Selector, Confirm Checkbox | Executes Restore | Admin Only |
| `#customise-confirm-modal`| Settings: Toggles | Warning Confirmation Checkbox | Updates Features | Admin Only |
| `#lineage-modal` | Customer: Network | None (Tree visualization) | Closes Modal | Flagged |

---

## 5. Receipt Printing Engine (`public/js/receipt.js`)

The receipt engine renders print-ready HTML documents dynamically based on settings configured in `BillDesignManager`:

### Supported Formats
1. **Thermal 58mm (2-inch roll):** Ultra-compact layout, abbreviated product descriptions, compact tax summaries, optimized for 32-column ESC/POS printers.
2. **Thermal 80mm (3-inch roll):** Standard retail receipt format, full product variant descriptions (e.g. *"Basmati Rice - 5 KG"*), itemized GST rate breakdown, store GSTIN, footer greeting.
3. **A4 Tax Invoice:** Full-page landscape/portrait formal GST tax invoice with store header, customer billing details, HSN codes, taxable subtotal, CGST/SGST/IGST breakdown columns, and authorized signatory box.

### Dynamic Customization Capabilities
- Store Name, Address, Contact, and GSTIN Number.
- Configurable logo visibility.
- Font size selection (`small`, `medium`, `large`).
- Custom margins (`narrow`, `standard`, `wide`).
- Itemized tax breakdown toggle (`show_gst_breakdown`).
- Cashier terminal name and timestamp display toggles.
- Custom invoice footer greeting text.

---

## 6. CSS Architecture & Design Tokens (`public/css/pos.css`)

The styling architecture leverages Tailwind utility classes augmented by custom rules in `public/css/pos.css`:

- **Color Palette Tokens:**
  - Primary Brand: Deep Blue (`#1e40af` / `#2563eb`)
  - Success / Cashier Operational: Emerald Green (`#059669` / `#10b981`)
  - Warning / Partial Dues: Amber (`#d97706` / `#f59e0b`)
  - Danger / Unpaid / Loss: Crimson Red (`#dc2626` / `#ef4444`)
  - Slate Dark Mode: Slate 900 (`#0f172a`), Slate 800 (`#1e293b`), Slate 700 (`#334155`)
- **Print Optimization:**
  - Media query `@media print` strips sidebar navigation, topbars, buttons, and shadows.
  - Enforces pure black text on white background with exact millimeter widths (`58mm` or `80mm`).
- **Custom Touch & Keyboard Targets:**
  - Table rows have minimum height of 40px for touch responsiveness.
  - Prominent numpad styling on touch billing terminals.

---

## 7. Keyboard Navigation & Hardware Barcode Workflow

- **Global Hotkeys:**
  - `F1`: Switch to POS Billing Register (`#view-pos`).
  - `F2`: Switch to Inventory Catalog (`#view-inventory`).
  - `F3`: Switch to Customers Directory (`#view-customers`).
  - `F4`: Switch to Expense Management (`#view-expenses`).
  - `F6`: Switch to Cash Closing Reconciliation (`#view-cash-closing`).
  - `F8`: Immediately set focus to Barcode Input (`#pos-barcode-input`).
  - `F9`: Trigger Checkout Confirmation Modal.
  - `Escape`: Close any active modal dialog or dropdown.
- **Hardware Barcode Scanner Support (`public/js/barcode.js`):**
  - Standard USB/Bluetooth handheld barcode scanners emulate Human Interface Devices (HID keyboards).
  - Rapid keystrokes (< 50ms per character) followed by an `Enter` key are captured by the global scanner buffer.
  - Automatically queries `GET /api/products/sku/:sku` and adds the item to the active POS cart without requiring manual text field focus.
