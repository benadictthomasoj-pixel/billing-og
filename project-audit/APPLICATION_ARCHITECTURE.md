# BILLING LOGICS / ONAM POS — SYSTEM ARCHITECTURE & INTERACTION FLOWS

**Document ID:** `AUDIT-15-ARCH`  
**Target Application:** ONAM (`retail-pos-inventory-system`)  
**Version:** `1.0.15`  
**Classification:** `[VERIFIED]` System Architecture & Interaction Model  

---

## 1. High-Level System Architecture

The diagram below illustrates the end-to-end component architecture of the ONAM desktop POS application:

```mermaid
flowchart TB
    subgraph HostWorkstation ["Windows 10 / 11 Host Machine"]
        subgraph ElectronDesktopShell ["Electron Desktop Container (electron/main.js)"]
            IPC["Secure Preload Bridge<br/>(electron/preload.js)"]
            Menu["Native Menus & App Lifecycle"]
            Supervisor["Process Supervisor<br/>(server/supervisor/*)"]
            BrowserWin["Chromium Window (1280x800)<br/>contextIsolation: true"]
        end

        subgraph PresentationLayer ["Frontend Single-Page Application (public/)"]
            UI["Single-Page HTML (index.html)<br/>Tailwind CSS & pos.css"]
            WSSwitcher["Workspace Switcher<br/>(Admin vs Staff Portals)"]
            POSCtrl["POS Controller (pos.js)"]
            InvCtrl["Inventory Controller (inventory.js)"]
            ReceiptMgr["Receipt Engine (receipt.js)"]
            OfflineQueue["IndexedDB Local Queue<br/>(RetailPOS_OfflineDB v2)"]
        end

        subgraph BackendServer ["Node.js Express Application Server (server.js:3000)"]
            HTTPRouter["Express REST API Router<br/>(16 Mounted Route Handlers)"]
            AuthMW["Auth & RBAC Middleware<br/>(HMAC-SHA256 Token Verify)"]
            FinLock["Cross-Process Financial Lock<br/>(financialCoordinator.js)"]
            
            subgraph CoreServices ["Domain Services (server/services/)"]
                BillingSvc["Billing & Checkout Engine"]
                TaxCalc["Reverse Inclusive GST Engine"]
                FifoSvc["FIFO Dues Settlement Engine"]
                CashCloseSvc["Cash Drawer & Closing Service"]
                AccSvc["Daily Cash-Book Ledger Service"]
                StaffSvc["PBKDF2 Staff Auth Service"]
                BkpEngine["Single-File .onambackup Engine"]
            end
        end

        subgraph PersistenceLayer ["Authoritative Storage"]
            PG[("PostgreSQL 16 Engine<br/>127.0.0.1:5432/onam_pos<br/>(14 Public Tables)")]
            AppData["Persistent OS UserData<br/>%APPDATA%/ONAM/<br/>(config.json, backups/, logs/)"]
        end

        subgraph HardwarePeripherals ["Hardware Devices"]
            Scanner["USB/Bluetooth Barcode Scanner (HID)"]
            Printer["ESC/POS Thermal Receipt Printer (58/80mm)"]
        end
    end

    Scanner -->|HID Keystrokes| BrowserWin
    BrowserWin --> UI
    UI --> WSSwitcher
    UI --> POSCtrl
    UI --> InvCtrl
    POSCtrl -->|Receipt Print Command| ReceiptMgr
    ReceiptMgr -->|Raw Print Data| Printer

    POSCtrl -->|Offline Mode| OfflineQueue
    OfflineQueue -.->|Background Replay| HTTPRouter

    UI -->|HTTP / JSON REST API| HTTPRouter
    HTTPRouter --> AuthMW
    AuthMW --> FinLock
    FinLock --> CoreServices
    CoreServices -->|Parameterized SQL Queries| PG
    CoreServices -->|Read/Write Config & Backups| AppData
    Supervisor -->|Spawns & Monitors| BackendServer
```

---

## 2. Dual Workspace & Authorization Flow

Demonstrates the security boundary separating store owners from floor cashiers:

```mermaid
sequenceDiagram
    autonumber
    actor User as Store Operator
    participant UI as Workspace Switcher (public/js/workspaceSwitcher.js)
    participant Auth as Auth Router (server/routes/auth.js)
    participant Svc as Staff Service (server/services/staffService.js)

    User->>UI: Clicks Top-Right Profile Dropdown
    alt Operator Selects "ONAM Staff"
        UI->>UI: Sets currentWorkspace = 'STAFF'
        UI->>UI: Renders 10 Staff Modules (POS, Khata, Expenses, Cash Closing...)
        UI->>UI: Hides Admin Tabs (Profit & Loss, Accounting, Staff Mgmt, Settings)
        UI->>User: Switches Workspace Immediately (Zero Password Required)
    else Operator Selects "ONAM Admin"
        UI->>User: Renders #admin-auth-modal (Prompts for Admin Password)
        User->>UI: Enters Password "1976"
        UI->>Auth: POST /api/auth/staff-login { username: "admin", pin: "1976" }
        Auth->>Svc: Verify Secret using constantTimeCompare()
        Svc-->>Auth: Verified as ROLES.ADMIN (Rank: 100)
        Auth-->>UI: Return HTTP 200 OK + HMAC-SHA256 Token (role: 'ADMIN')
        UI->>UI: Sets currentWorkspace = 'ADMIN'
        UI->>UI: Renders Admin Sidebar (P&L, Accounting Cash-Book, Full Inventory Edit)
        UI->>UI: Hides POS Billing Screen
        UI->>User: Unlocks ONAM Admin Workspace
    end
```

---

## 3. Checkout Transaction Lifecycle Sequence Diagram

Illustrates the end-to-end ACID transaction lifecycle during retail checkout:

```mermaid
sequenceDiagram
    autonumber
    actor Cashier
    participant POS as POS Controller (public/js/pos.js)
    participant Route as Billing Route (server/routes/billing.js)
    participant Coordinator as Financial Coordinator
    participant Pool as PostgreSQL Client (server/db.js)

    Cashier->>POS: Presses [F9] Complete Checkout
    POS->>POS: Generates UUID client_txn_id
    POS->>Route: POST /api/billing/checkout { items, discount, amount_paid, client_txn_id }
    Route->>Coordinator: acquireFinancialLock('CHECKOUT', client_txn_id)
    Route->>Pool: SELECT id FROM invoices WHERE client_txn_id = $1 LIMIT 1
    alt Transaction Previously Processed (Idempotent Hit)
        Pool-->>Route: Existing Invoice Record
        Route-->>POS: HTTP 200 OK (duplicate: true, invoice data)
    else Fresh Transaction
        Route->>Pool: BEGIN
        Route->>Pool: SELECT * FROM products WHERE id = ANY($productIds)
        Pool-->>Route: Active Product Records
        Route->>Route: Validate Stock for each item (stock >= qty)
        Route->>Route: Compute Reverse Inclusive GST & Place of Supply Split
        Route->>Route: Deduct Discounts & Determine Payment Status (PAID/PARTIAL/UNPAID)
        Route->>Pool: Parallel Stock Decrement: UPDATE products SET stock = stock - qty
        Route->>Pool: INSERT INTO invoices (invoice_no, subtotal, gst_total, client_txn_id...) RETURNING id
        Pool-->>Route: Generated invoice_id
        Route->>Pool: batchInsertInvoiceItems(invoice_id, preparedItems)
        Route->>Pool: INSERT INTO invoice_payments (invoice_id, amount_received, payment_note)
        Route->>Pool: COMMIT
        Route->>Coordinator: Release Financial Lock
        Route-->>POS: HTTP 201 Created (Full invoice & customer details)
        POS->>POS: Render & Display Receipt Modal
    end
```

---

## 4. Cash Drawer Closing State Machine

Depicts the lifecycle states of a daily cash register shift:

```mermaid
stateDiagram-v2
    [*] --> NOT_STARTED: Morning Store Opening
    
    NOT_STARTED --> OPEN: Cashier Enters Opening Float<br/>(POST /api/cash-closing/open-shift)
    
    state OPEN {
        [*] --> IngestSales
        IngestSales: Ingesting POS Cash Sales
        IngestSales --> IngestKhata: Ingesting Cash Khata Dues
        IngestKhata --> SubtractExpenses: Subtracting Cash Expenses Paid
        SubtractExpenses --> IngestSales
    }
    
    OPEN --> CLOSED: Cashier Counts Cash & Submits Closing<br/>(POST /api/cash-closing/close-shift)
    
    state CLOSED {
        [*] --> DiscrepancyLogged
        DiscrepancyLogged: Computed Discrepancy (Over / Short / Balanced)
        DiscrepancyLogged --> HandoverReady: Next-Day Opening Float Preserved
    }

    CLOSED --> ADJUSTED: Admin Corrects Past Closing<br/>(POST /api/cash-closing/:date/correct)
    ADJUSTED --> CLOSED: Corrected Values Saved
    
    CLOSED --> [*]: Next Day Dawns (Float Inherited)
```

---

## 5. Single-File `.onambackup` Backup & Disaster Recovery Architecture

Illustrates portable archive packaging and atomic restore verification:

```mermaid
flowchart TD
    subgraph BackupCreation ["Backup Generation Pipeline (POST /api/backups/create-full)"]
        A[Start Backup Request] --> B["Query 14 PostgreSQL Tables<br/>(Dependency-Safe Order)"]
        B --> C["Read Local JSON Stores<br/>(config.json, cash_closings, staff)"]
        C --> D["Assemble JSON Payload & Compute SHA-256 Hashes"]
        D --> E["Prepend 8-Byte Magic Header: ONAMBKP1"]
        E --> F["GZIP Compression (Optional AES-256-GCM Encryption)"]
        F --> G["Write File: backup_ONAM_YYYYMMDD_HHMMSS.onambackup"]
    end

    subgraph DisasterRestore ["Disaster Recovery Pipeline (POST /api/backups/restore-full)"]
        R1[Admin Uploads .onambackup] --> R2["Verify Magic Header (ONAMBKP1)<br/>Decompress GZIP Stream"]
        R2 --> R3["Validate SHA-256 Manifest Integrity"]
        R3 --> R4["Create Pre-Restore Safety Snapshot<br/>(Emergency Fallback)"]
        R4 --> R5["BEGIN PostgreSQL Transaction"]
        R5 --> R6["Truncate 14 Tables in Reverse-Dependency Order"]
        R6 --> R7["Batch Insert Restored Records (Preserving Original IDs)"]
        R7 --> R8{"Any Error?"}
        R8 -->|Yes| R9["ROLLBACK & Restore Safety Snapshot"]
        R8 -->|No| R10["COMMIT & Re-seed Sequences"]
        R10 --> R11[System Fully Restored - 100% Zero Data Loss]
    end
```
