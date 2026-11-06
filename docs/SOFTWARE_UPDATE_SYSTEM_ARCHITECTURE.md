# Retail POS - Complete Software Update System Architecture & Publishing Guide

## 1. Executive Summary

This document specifies the software update system designed and implemented for the **Retail POS Application** (Electron, Node.js, Express, PostgreSQL/Supabase, SQLite offline fallback).

The update system provides:
1. **Dynamic OS and Architecture Detection**: Real-time identification of host operating system (`darwin`, `win32`, `linux`), kernel/product version, and CPU architecture (`arm64`, `x64`).
2. **Dual-Repository Update Architecture**:
   - **General Application Updates (Default)**: Hosted at [`og-billing`](https://github.com/benadictthomasoj-pixel/og-billing). Delivers cross-platform packages (Windows NSIS x64/ARM64, macOS, Linux).
   - **Mac-Specific Updates**: Hosted at [`ONAM-updates-for-Mac`](https://github.com/benadictthomasoj-pixel/ONAM-updates-for-Mac). Reserved exclusively for macOS clients selecting the Mac channel.
3. **Cross-Platform Safety Guard**: Windows clients are strictly prevented from saving the Mac update source or downloading/installing macOS packages (`.dmg`, `.pkg`).
4. **13-State Update Lifecycle**: Full UI state machine with clear visual indicators, release note display, progress monitoring, and safe restart requirements.
5. **Business Data Protection**: Update downloads and installations are strictly guarded against active transactions (active checkout locks in `billingRouter` and customer dues collection locks in `customersRouter`).
6. **Package Verification**: Streaming SHA-256 checksum verification with automatic unlinking of corrupt packages.

---

## 2. Architecture & File Layout

### A. Backend Update Engine (`server/updateEngine.js`)
- **System Information Engine (`getSystemInfo`)**: Queries runtime Node/Electron versions, platform, OS kernel, CPU model, architecture, memory allocation, and probes live internet, GitHub API, and Supabase database status.
- **Update Configuration (`getUpdateConfig`, `saveUpdateConfig`)**: Persists configuration to `backups/updates/update_config.json`.
- **Release Checker (`checkForUpdates`)**: Queries GitHub Releases API with a 5-minute caching TTL to avoid rate limiting. Handles empty repositories (such as fresh `ONAM-updates-for-Mac`) and HTTP 403 rate limits gracefully.
- **Package Downloader (`downloadUpdatePackage`)**: Streams update packages directly to `backups/updates/`, calculating streaming SHA-256 and enforcing file verification.
- **Active Business Detection (`isBusinessOperationActive`)**: Monitors `billingRouter.activeCheckoutTxns` and `customersRouter.activeCustomerDuesLocks` to prevent interrupting live sales.
- **Update History Logger (`recordUpdateHistory`, `getUpdateHistory`)**: Stores timestamped upgrade logs in `backups/updates/update_history.json` with zero secret exposure.

### B. REST API Router (`server/routes/updates.js`)
Mounted at `/api/updates` and `/api/v1/updates` in `server.js`:
- `GET /api/v1/updates/system-info`: Returns sanitized application, computer, and connectivity information.
- `GET /api/v1/updates/check`: Checks configured GitHub repository for updates matching platform and architecture.
- `POST /api/v1/updates/config`: Updates active source (`general` vs `mac_specific`) and release channel (`stable` vs `beta`).
- `POST /api/v1/updates/download`: Initiates package download with SHA-256 verification.
- `POST /api/v1/updates/install`: Validates safety prerequisites, marks restart required, and records history.
- `GET /api/v1/updates/history`: Retrieves local update logs.

### C. Frontend Manager (`public/js/updates.js` & `public/index.html`)
- Integrated seamlessly into the existing **Settings** page (`#view-settings`).
- Displays 3 diagnostic cards: **Application Information**, **Computer Environment**, and **Real-Time Connectivity**.
- Houses update source selector, channel selector, status banner, release notes box, progress bar, and the **Update History** table.
- Connected to `SettingsManager` in `public/js/settings.js`.

---

## 3. The 13 Discrete Update States

| # | State Key | UI Status | Description |
|---|-----------|-----------|-------------|
| 1 | `CHECKING` | Blue spinner | Querying release repository metadata |
| 2 | `UP_TO_DATE` | Emerald check | Installed version matches or exceeds latest release |
| 3 | `UPDATE_AVAILABLE` | Blue arrow | Compatible higher version found with release notes |
| 4 | `DOWNLOADING` | Amber spinner | Package streaming with byte progress |
| 5 | `VERIFYING` | Purple shield | Calculating streaming SHA-256 checksum |
| 6 | `PREPARING` | Indigo gear | Validating package structure and staging files |
| 7 | `WAITING_FOR_OPERATIONS` | Amber clock | Deferred because checkout or payment is active |
| 8 | `INSTALLING` | Blue badge | Applying application package |
| 9 | `RESTART_REQUIRED` | Emerald badge | Verification succeeded; restart required |
| 10 | `FAILED` | Rose alert | Checksum failure, download drop, or install failure |
| 11 | `UNAVAILABLE` | Slate alert | Offline, repo missing, or HTTP 403 rate-limited |
| 12 | `INCOMPATIBLE` | Rose cross | Target release does not support OS or architecture |
| 13 | `RECOVERY_REQUIRED` | Red banner | Rollback required after unverified startup |

---

## 4. Release Publishing Workflow

### General Cross-Platform Release (`og-billing`)
1. **Develop and Validate**:
   ```bash
   npm test
   ```
2. **Build Windows Package**:
   ```bash
   npm run build:win
   # Produces dist/Retail POS & Inventory Setup 1.0.0.exe (NSIS)
   ```
3. **Build macOS Package**:
   ```bash
   npm run build:mac
   # Produces dist/Retail POS & Inventory-1.0.0.dmg
   ```
4. **Publish GitHub Release**:
   - Create tag `v1.0.1` in `benadictthomasoj-pixel/og-billing`.
   - Upload `.exe`, `.dmg`, and SHA-256 checksum file.
   - Attach detailed release notes.

### Mac-Specific Release (`ONAM-updates-for-Mac`)
1. **Verify macOS Build on Apple Silicon / Intel**:
   - Build specifically for macOS target:
     ```bash
     electron-builder --mac --arm64 --x64
     ```
2. **Sign and Notarize (macOS Production Requirement)**:
   - Export Apple Developer Application Certificate: `CSC_LINK` and `CSC_KEY_PASSWORD`.
   - Submit for Apple Notarization: `APPLE_ID`, `APPLE_APP_SPECIFIC_PASSWORD`, `APPLE_TEAM_ID`.
3. **Publish to `ONAM-updates-for-Mac`**:
   - Create tag `v1.0.1-mac` or `v1.0.1` on `https://github.com/benadictthomasoj-pixel/ONAM-updates-for-Mac`.
   - Upload the signed `.dmg` or `.pkg` and include `latest-mac.yml` / SHA-256 checksum.
   - Describe Mac-specific fixes (e.g. thermal printer drivers, macOS menu bar fixes).

---

## 5. Security & Data Protection Guarantees

1. **Zero Secret Leakage**:
   - GitHub API requests do not require or expose personal access tokens.
   - Update logs, history endpoints, and system info endpoints strip all Supabase keys, database URLs, and passwords.
2. **Database Isolation**:
   - Update files and configs are stored strictly in `backups/updates/`, completely isolated from `data/pos.db` and Supabase cloud tables.
   - Financial tables (`invoices`, `invoice_payments`, `products`, `commissions`, `users`) are never altered or dropped during update checks or installs.
3. **Active Checkout Concurrency Protection**:
   - Cashier checkouts and customer dues transactions lock the updater via HTTP 409 (`WAITING_FOR_OPERATIONS`), guaranteeing that in-flight billing operations are never interrupted or corrupted.
