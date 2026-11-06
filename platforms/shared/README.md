# ONAM Shared Architecture & Cross-Platform Invariants

## Overview

This document defines the core business logic, database abstractions, runtime contract, and shared modules that operate identically across both macOS and Windows platforms.

---

## Shared Core Components

### 1. Application Backend (`server.js` & `server/`)
- **Runtime:** Node.js (pure JavaScript; zero required native C++ compiled binary dependencies for core runtime).
- **HTTP Server:** Express.js running on localhost (default port `3000`).
- **Database Layer (`server/db.js`):** Pure JS PostgreSQL client (`pg`) with Supabase direct connection pooling on port 6543.
- **Financial Coordinator (`server/financialCoordinator.js`):** File-based transaction locking coordinating concurrent POS checkouts, dues settlement, and offline synchronization across processes.

### 2. Core Financial & Business Engines
- **Inclusive GST Tax Engine:** Reverse tax computation with exact integer-paise rounding (`server/routes/billing.js`).
- **Stock Deductions & Idempotency:** Atomic inventory deduction with `client_txn_id` idempotency guards (`server/routes/billing.js`).
- **Khata Ledger & Credit System:** FIFO debt allocation and payment reconciliation (`server/routes/customers.js`).
- **AI Khata Risk Engine:** Credit scoring and exposure control (`server/aiKhataRiskEngine.js`).
- **MLM Commission Engine:** 5-generation dividend allocation (`server/commissionEngine.js`).

### 3. Frontend Web Shell (`public/` & `public_portal/`)
- Renders identically inside Electron Chromium on both macOS and Windows.
- Interfaces with the backend strictly via validated REST endpoints (`/api/v1/*`).

### 4. Supervisor Runtime Contract (`server/supervisor/runtimeContract.js`)
- **Version Pointer Strategy:** Uses a persistent atomic JSON file (`current_runtime.json`) indicating the active runtime version directory.
- **Cross-Platform Compatibility:** On POSIX systems (macOS/Linux), a directory symlink (`current`) is maintained as an auxiliary convenience. On Windows, if symlinks require elevated privileges, the supervisor automatically relies on the authoritative JSON pointer file without error.

### 5. Cryptographic Manifest & Integrity Verification (`server/supervisor/cryptoManifest.js`)
- Every update manifest is signed using Ed25519 (`crypto.sign` / `crypto.verify`).
- Manifests define a strict `compatibility` block:
  ```json
  "compatibility": {
    "platform": ["win32", "darwin"],
    "arch": ["x64", "arm64"],
    "min_os_version": "10.0.0"
  }
  ```
- Any release targeting the wrong platform is rejected before downloading or staging.

