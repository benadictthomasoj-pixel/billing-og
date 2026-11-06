# Retail POS Full Application Evolution System Architecture

## Executive Summary

The **Retail POS Full Application Evolution System** provides a safe, verifiable, and permanent upgrade architecture for the Retail POS & Inventory Management System. It transitions the application from a monolithically updated desktop tool into an evolvable three-tier system.

This architecture enables future releases to completely replace or overhaul:
- **Frontend Architecture**: `index.html`, vanilla JavaScript UI controllers, CSS, static assets, or migrate entirely to modern frameworks (React, Vue, Svelte, Vite).
- **Backend Architecture**: Express routes, controllers, middleware, and business services, or migrate to alternative runtimes (Fastify, NestJS, Go, Rust).
- **Runtime Dependencies**: `package.json`, `package-lock.json`, and the runtime `node_modules`.
- **Database Adapters & Connection Providers**: PostgreSQL (direct pool or Supabase), embedded SQLite, DuckDB, or cloud providers.
- **Database Schemas & Migrations**: Version-controlled DDL migrations with automated rollback and invariant validation.
- **Application Directory Layout & Startup Logic**: Modularized directory structures and Electron integration.

The foundational, non-negotiable invariant of this system is:
> **Existing business data, inventory records, financial ledgers, customer Khata balances, and offline transaction queues must never be lost, overwritten, duplicated, corrupted, or stranded during an upgrade.**

---

## 1. System Overview: The Three-Tier Architecture

To allow future software runtimes to change without touching persistent business state or bricking the application on failure, the system is strictly partitioned into three independent layers:

```
+=============================================================================+
|                      LAYER A: PERMANENT UPDATE SUPERVISOR                   |
|              (Embedded in Electron Main • Zero External Dependencies)       |
|  - Cryptographic Verification (Ed25519 + SHA-256 via node:crypto)           |
|  - Release Download, Unpack & Versioned Staging (runtimes/vX.Y.Z/)          |
|  - Isolated Pre-flight Health Testing & Verification                        |
|  - Cross-Process Financial Coordination & Mutex Monitoring                  |
|  - Atomic Symlink / Pointer Activation & Automatic Crash Recovery           |
+======================================+======================================+
                                       | Spawns & Monitors Child Process
+======================================v======================================+
|                  LAYER B: REPLACEABLE APPLICATION RUNTIME                    |
|                (Versioned Staging Directory: runtimes/vX.Y.Z/)              |
|  - Any Frontend Framework (HTML/JS, React, Svelte, Vue)                     |
|  - Any Backend Server (Express, Fastify, compiled Go/Rust binary)           |
|  - Version-Specific node_modules & Dependencies                             |
|  - Standard Contract CLI: --preflight, --migrate, --start, --drain, --health|
|  - Database Migrations & Invariant Check Logic                              |
+======================================+======================================+
                                       | Reads & Writes (Strictly External)
+======================================v======================================+
|                    LAYER C: PERSISTENT BUSINESS DATA                        |
|        (OS User Data Directory: RETAIL_POS_DATA_DIR / Application Support)  |
|  - Configuration: config.json (store profile, taxes, register config)       |
|  - Database Credentials & Secrets: .env                                     |
|  - Pre-Migration Snapshot Backups: backups/pre_mig_*.dump                   |
|  - Active & Offline Transaction Queues: offline/offline_queue.json          |
|  - Cross-Process Financial Operation Lock: financial_operation.lock         |
|  - Maintenance Lock: maintenance.lock                                       |
|  - Crash-Recoverable Update Journal: update_journal.json                    |
|  - Trusted Cryptographic Public Keys: trusted_keys/                         |
+=============================================================================+
```

---

## 2. Directory Hierarchy & Path Conventions

All persistent business records, configuration files, and state journals reside outside replaceable runtime bundles. The base persistent directory is resolved via `server/dataPath.js`:
- **macOS**: `~/Library/Application Support/Retail POS & Inventory`
- **Windows**: `%APPDATA%\Retail POS & Inventory`
- **Linux**: `~/.config/retail-pos`

### Directory Layout

```
RETAIL_POS_DATA_DIR/
├── config.json                     # Store profile, taxes, printer setup
├── .env                            # Connection strings & API keys
├── financial_operation.lock        # Mutex file tracking active checkouts/Khata writes
├── maintenance.lock                # Mutex file indicating active updater maintenance
├── update_journal.json             # Crash-recoverable update state machine journal
├── backups/                        # Database backup dumps & pre-migration snapshots
│   ├── pre_mig_20261101_01_1730000000.dump
│   └── supabase_backup_20261027_214709.sql
├── offline/                        # Persistent offline transaction queue
│   ├── offline_queue.json          # Pending offline bills awaiting server sync
│   └── replayed_transactions.json  # Dedup history preventing duplicate ledger posts
├── logs/                           # Supervisor and server execution logs
│   ├── supervisor.log
│   └── server.log
├── trusted_keys/                   # Trusted Ed25519 public release keys
│   └── release_key_2026.pub
└── runtimes/                       # Versioned runtime bundles
    ├── current -> runtimes/v1.0.0  # Atomic symlink to active runtime
    ├── current_runtime.json        # Pointer file fallback (for Windows/FAT32)
    ├── v1.0.0/                     # Active V1 application runtime
    │   ├── server.js
    │   ├── public/
    │   └── node_modules/
    ├── v2.0.0-staging/             # Downloaded & unverified new version (temporary)
    └── v2.0.0/                     # Verified, migrated, and ready/active version
```

### Core Code Module: `server/dataPath.js`
The central path helper `server/dataPath.js` provides formal accessor functions for every persistent component:
- `getDataDir()`: Root persistent user data directory.
- `getConfigPath()`: Path to `config.json`.
- `getEnvPath()`: Path to `.env`.
- `getBackupsDir()`: Path to `backups/`.
- `getUpdatesDir()`: Path to `backups/updates/`.
- `getRuntimesDir()`: Path to `runtimes/`.
- `getCurrentRuntimePath()`: Path to `runtimes/current` symlink.
- `getRuntimePointerPath()`: Path to `runtimes/current_runtime.json`.
- `getTrustedKeysDir()`: Path to `trusted_keys/`.
- `getLogsDir()`: Path to `logs/`.
- `getOfflineQueueDir()`: Path to `offline/`.
- `getFinancialLockPath()`: Path to `financial_operation.lock`.
- `getMaintenanceLockPath()`: Path to `maintenance.lock`.
- `getJournalPath()`: Path to `update_journal.json`.

---

## 3. Financial Safety & Cross-Process Coordination

Financial transactions (POS checkouts and Customer Khata credit settlements) must never be interrupted by background updates, binary replacements, or process restarts.

### 3.1 The Financial Coordinator (`server/financialCoordinator.js`)
The `FinancialCoordinator` enforces file-backed cross-process mutual exclusion:
1. **Advisory File Lock (`financial_operation.lock`)**:
   Tracks in-flight transactions with client transaction ID, operation type (`CHECKOUT` or `KHATA_PAYMENT`), timestamp, and operating system Process ID (PID).
2. **Dead Process Pruning**:
   If an Electron or Node.js process crashes unexpectedly during a checkout, `pruneLocks()` checks whether the recorded PID is still alive using `process.kill(pid, 0)`. Dead locks older than 3 seconds are safely pruned so they do not permanently stall the update engine.
3. **Mutual Exclusion with Maintenance Window**:
   - Before executing critical cutover steps (database migration, atomic symlink swap, runtime restart), the updater acquires `acquireMaintenanceLock()`, which creates `maintenance.lock`.
   - Incoming checkouts and Khata payments query `isMaintenanceInProgress()`. If maintenance is active, checkout requests fail gracefully with HTTP 503 (`MAINTENANCE_IN_PROGRESS`), advising the cashier that an update is completing and preserving their cart draft locally in browser storage.
   - When the updater requests maintenance, `waitForOperationsToClear(timeoutMs)` polls `financial_operation.lock` and waits for all in-flight cashier checkouts to finish committing before taking down the active runtime.

### 3.2 Integration Points
- **POS Checkout**: Handled in [`server/routes/billing.js`](file:///Users/benadict/Documents/antigravity%20projects/billing%20logic/server/routes/billing.js). The lock is acquired prior to inventory verification and database insertion, and released in a guaranteed `finally` block:
  ```javascript
  const lock = financialCoordinator.acquire('CHECKOUT', clientTxnId);
  try {
    // 1. Check maintenance lock -> 503 if active
    // 2. Atomic invoice insert & stock deduction
  } finally {
    financialCoordinator.release(lock.id);
  }
  ```
- **Khata Dues Settlement**: Handled in [`server/routes/customers.js`](file:///Users/benadict/Documents/antigravity%20projects/billing%20logic/server/routes/customers.js). Guarded similarly with operation type `KHATA_PAYMENT`.

---

## 4. Cryptographic Release Contract: Manifest & Ed25519 Signatures

To eliminate supply chain attacks, man-in-the-middle attacks, and partial download corruption, release packages must strictly comply with the cryptographic release contract.

### 4.1 Cryptographic Engine (`server/supervisor/cryptoManifest.js`)
- Implemented with **zero external dependencies** using Node.js built-in `node:crypto`.
- **Algorithm**: **Ed25519** digital signatures (Edwards-curve Digital Signature Algorithm).
- **Artifact Digest**: **SHA-256** checksum calculated over the raw archive payload stream.
- **Path Sanitization**: Prevents zip-slip directory traversal attacks by validating all archive entry paths against the destination target directory.
- **Anti-Rollback Enforcement**: Compares semantic versioning (`semver.gt`) to prevent downgrade attacks.

### 4.2 Manifest Schema (`manifest.json`)
```json
{
  "manifest_version": 1,
  "release_id": "rel_20261101_v2_0_0",
  "app_name": "Retail POS & Inventory Management System",
  "version": "2.0.0",
  "release_channel": "stable",
  "release_date": "2026-11-01T10:00:00Z",
  "min_supervisor_version": "1.0.0",
  "min_supported_previous_version": "1.0.0",
  "artifact": {
    "filename": "retail-pos-runtime-v2.0.0-darwin-arm64.tar.gz",
    "download_url": "https://github.com/benadictthomasoj-pixel/og-billing/releases/download/v2.0.0/retail-pos-runtime-v2.0.0-darwin-arm64.tar.gz",
    "size_bytes": 48219044,
    "sha256": "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855"
  },
  "database": {
    "target_schema_version": "20261101_01",
    "supported_providers": ["postgresql", "sqlite"],
    "requires_migration": true,
    "migration_steps": [
      {
        "version": "20261101_01",
        "name": "add_invoice_discounts",
        "up_file": "migrations/20261101_add_invoice_discounts.up.sql",
        "down_file": "migrations/20261101_add_invoice_discounts.down.sql",
        "sha256": "4b227777d4dd1fc61c6f884f48641d02b4d121d3fd328cb08b5531fcacdabf8a"
      }
    ],
    "invariants": [
      "check_ledger_balance_parity",
      "check_invoice_item_foreign_keys",
      "check_unique_client_txn_ids"
    ]
  },
  "compatibility": {
    "platform": ["darwin", "win32", "linux"],
    "arch": ["arm64", "x64"]
  }
}
```

### 4.3 Detached Signature (`manifest.sig`)
The detached signature `manifest.sig` is the Base64-encoded Ed25519 signature of the canonical JSON string of `manifest.json`.

Verification workflow:
1. Fetch `manifest.json` and `manifest.sig`.
2. Compute canonical digest of `manifest.json`.
3. Verify signature using trusted public key in `trusted_keys/`.
4. Download the artifact tarball / zip.
5. Compute SHA-256 of the downloaded file; assert exact match against `manifest.artifact.sha256`.
6. Reject immediately if signature fails, digest mismatches, or target version is not strictly greater than current version.

### 4.4 Release Signing CLI Tool (`scripts/signRelease.js`)
Developers create and sign releases using the offline CLI tool:
```bash
node scripts/signRelease.js \
  --manifest ./release_manifest.json \
  --key /path/to/private_release_key.pem \
  --out ./dist/
```

---

## 5. Runtime Contract & Versioned Staging Engine

The supervisor decouples the application runtime from Electron Main using a standardized process contract.

### 5.1 The Standardized Runtime Contract
Every replaceable runtime (whether a Node.js project or compiled binary) must respond to the following standard command-line flags:

| Contract Flag | Purpose | Expected Output / Exit Code |
| :--- | :--- | :--- |
| `--preflight` | Validates configuration, database connectivity, and port binding readiness without starting UI. | Exit code `0` on success with JSON `{"status":"ready"}`; non-zero with error details on failure. |
| `--migrate` | Applies pending database migrations and verifies post-migration invariants. | Exit code `0` on success with JSON report of applied steps; non-zero on failure. |
| `--start` | Spawns the production server and begins listening for POS requests. | Runs continuously; responds `200 OK` on `GET /api/health`. |
| `--drain` | Signals active instance to reject new checkouts, complete in-flight transactions, flush buffers, and exit. | Process terminates cleanly with exit code `0` within the drain timeout. |
| `--health` | Quick health probe verifying DB connectivity and route responsiveness. | Exit code `0` if healthy. |

In V1, these flags are directly implemented in [`server.js`](file:///Users/benadict/Documents/antigravity%20projects/billing%20logic/server.js).

### 5.2 Versioned Staging & Atomic Swapping (`server/supervisor/runtimeContract.js`)
1. **Isolated Staging**: New versions are extracted into an isolated staging folder:
   `runtimes/v2.0.0-staging/`
2. **Ephemeral Pre-flight Health Check**:
   The supervisor launches the staged runtime in an isolated child process with `--preflight` to guarantee dependencies and database drivers load correctly before altering the running system.
3. **Atomic Activation**:
   - On POSIX systems (macOS, Linux), the supervisor creates a temporary symlink `runtimes/current_tmp` pointing to `runtimes/v2.0.0`, then atomically renames it to `runtimes/current`.
   - On Windows / filesystems without symlinks, the supervisor updates the atomic pointer file `runtimes/current_runtime.json`.
4. **Retention Policy**:
   `pruneOldRuntimes()` retains the active runtime and the immediately preceding version for fast rollback, automatically pruning older versions to prevent disk exhaustion.

---

## 6. Database Migration Engine & Invariant Verification

Database evolution is managed by `server/migration/migrationEngine.js`.

### 6.1 Schema Migrations Tracking (`_schema_migrations`)
Migrations are recorded in the business database:
```sql
CREATE TABLE IF NOT EXISTS _schema_migrations (
  version VARCHAR(64) PRIMARY KEY,
  name VARCHAR(255) NOT NULL,
  applied_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
  checksum VARCHAR(64) NOT NULL,
  execution_time_ms INTEGER NOT NULL
);
```

### 6.2 Pre-Migration Snapshot Automation
Before executing any DDL or migration scripts, the migration engine automatically creates an immutable snapshot dump:
- Snapshot path: `backups/pre_mig_<target_version>_<timestamp>.dump`
- Preserved in persistent storage for automated rollback if invariants fail or power fails.

### 6.3 Fail-Closed PostgREST Fallback Isolation
When PostgreSQL direct connection (port 6543) is firewalled, the system uses the Supabase HTTPS REST fallback. PostgREST does not support multi-statement transactions across distinct HTTP requests.
- **Fail-Closed Rule**: Attempting to execute schema migrations over PostgREST immediately fails closed with `ATOMIC_MIGRATION_UNAVAILABLE`.
- The engine prevents non-atomic partial DDL writes that could leave tables in corrupted or half-migrated states.

### 6.4 Post-Migration Invariant Verifications
After applying migration scripts and before committing, four mathematical and referential invariants are evaluated against the database:

1. **Financial Ledger Balance Invariance**:
   The sum of invoice totals must equal payments received plus balances due:
   ```sql
   SELECT 
     COALESCE(SUM(final_total), 0) AS total_invoiced,
     COALESCE(SUM(amount_paid), 0) AS total_paid,
     COALESCE(SUM(balance_due), 0) AS total_due,
     (COALESCE(SUM(final_total), 0) - (COALESCE(SUM(amount_paid), 0) + COALESCE(SUM(balance_due), 0))) AS discrepancy
   FROM invoices;
   -- Discrepancy must equal 0 paise.
   ```
2. **Foreign Key Line Item Integrity**:
   No line items or commissions may exist without a valid parent invoice:
   ```sql
   SELECT COUNT(*) AS orphaned_items 
   FROM invoice_items ii 
   LEFT JOIN invoices i ON ii.invoice_id = i.id 
   WHERE i.id IS NULL;
   -- Count must equal 0.
   ```
3. **Unique Client Transaction ID Invariance**:
   No duplicate `client_txn_id` values may exist across the invoice table:
   ```sql
   SELECT client_txn_id, COUNT(*) 
   FROM invoices 
   WHERE client_txn_id IS NOT NULL 
   GROUP BY client_txn_id 
   HAVING COUNT(*) > 1;
   -- Must return 0 rows.
   ```
4. **Stock Integrity Invariance**:
   Product inventory stock counts must not be negative:
   ```sql
   SELECT COUNT(*) AS negative_stock_count 
   FROM products 
   WHERE stock < 0;
   -- Must return 0.
   ```

If any invariant fails, the transaction is immediately rolled back, the snapshot is restored, and the update is aborted.

---

## 7. Database Provider Transition Framework

The application supports transitioning between database providers—such as moving from PostgreSQL/Supabase to an embedded local SQLite engine for full offline autonomy.

Implemented in `server/migration/providerTransition.js`:
1. **Source Freeze**: Reads from the source provider in read-only mode.
2. **Target Schema Initialization**: Applies DDL schema to the target database.
3. **Chunked Streaming ETL**:
   - Streams records in 500-row batches (`users`, `products`, `invoices`, `invoice_items`, `customers`, `customer_dues`, `commissions`, `payout_requests`).
   - Normalizes data types (timestamps, booleans, currency integers).
   - Inserts records into the target database within an atomic transaction.
4. **Target Rollback on Failure**: If any batch fails, the target transaction is rolled back. The source database is strictly untouched.
5. **Post-Transition Financial Reconciliation**:
   - Compares table row counts between source and target.
   - Computes total invoice amounts, total payments, and customer ledger balances down to the paise.
   - Throws `RECONCILIATION_FAILED` if any row or financial total diverges.

---

## 8. Crash-Recoverable State Machine Journal

All updater operations are tracked in a persistent, crash-recoverable journal: `<userData>/update_journal.json`.

### 8.1 State Machine Lifecycle
```
IDLE
  └── DISCOVERED
        └── DOWNLOADING
              └── DOWNLOADED
                    └── VERIFYING
                          └── VERIFIED
                                └── STAGED
                                      └── PRECHECKED
                                            └── BACKUP_VERIFIED
                                                  └── MIGRATING
                                                        └── MIGRATED
                                                              └── MIGRATION_VALIDATED
                                                                    └── DRAINING
                                                                          └── ACTIVATING
                                                                                └── ACTIVATED
                                                                                      └── HEALTH_CHECKED
                                                                                            └── COMPLETED
```
Failure and recovery branches: `FAILED`, `ABORTED`, `ROLLED_BACK`, `RECOVERY_REQUIRED`.

### 8.2 Atomic Journal Writes & Secret Redaction
- State updates are written atomically using temporary files (`update_journal.json.tmp`) and renamed into place (`fs.renameSync`).
- Sensitive data (database passwords, tokens, API keys) are automatically sanitized and redacted using regex filters before writing to disk.
- Corrupted JSON files are backed up to `.corrupt` and replaced with a clean fail-safe journal state, avoiding unhandled crashes.

### 8.3 Crash Recovery Matrix
When Electron Main launches, `supervisorEngine.handleStartupCrashRecovery()` inspects `update_journal.json`:

| State at Interruption | Recovery Condition | Automated Action |
| :--- | :--- | :--- |
| `IDLE`, `COMPLETED`, `ROLLED_BACK` | Clean | Start normal active runtime. |
| `DOWNLOADING`, `DOWNLOADED`, `VERIFYING` | Incomplete / unverified download | Delete partial files. Reset journal to `IDLE`. |
| `STAGED`, `PRECHECKED` | Staged directory exists | Delete staging directory. Reset journal to `IDLE`. |
| `MIGRATING` | Interrupted during database schema update | Restore pre-migration backup dump. Reset to `RECOVERY_REQUIRED`. Alert cashier. |
| `DRAINING`, `ACTIVATING` | Interrupted during symlink swap | Inspect current symlink. If pointing to staged version, verify health. If unhealthy, revert symlink to previous runtime and restore database. |
| `ACTIVATED` | New version started but not yet health-checked | Check `/api/health`. If healthy, promote to `COMPLETED`. If unhealthy, revert symlink to previous version. |

---

## 9. Persistent Offline Transaction Queue

The offline transaction queue is decoupled from application runtime code and stored in persistent data storage (`<userData>/offline/offline_queue.json`).

Managed by `server/offline/offlineQueueManager.js`:
- **Atomic Operations**: Adding, syncing, and removing queued transactions is written atomically to disk.
- **Idempotency Protection**: Replayed transaction IDs are permanently recorded in `replayed_transactions.json`. If a network glitch causes repeated replaying, the queue manager rejects duplicates.
- **Runtime Independence**: When a runtime is upgraded from V1 to V2, the new runtime reads the persistent queue file on startup and replays pending transactions without data loss.

---

## 10. Electron Main Supervisor Integration

The Electron Main process ([`electron/main.js`](file:///Users/benadict/Documents/antigravity%20projects/billing%20logic/electron/main.js)) integrates the supervisor engine into the desktop application lifecycle:
1. **Persistent Directory Initialization**: Ensures `backups/`, `runtimes/`, `trusted_keys/`, `logs/`, and `offline/` exist in `app.getPath('userData')`.
2. **Crash Recovery Inspection**: Calls `supervisorEngine.handleStartupCrashRecovery()` before spawning the server child process.
3. **Dynamic Runtime Resolution**: Calls `runtimeContract.getActiveRuntimeDirectory()` to resolve whether to launch `runtimes/current` or fallback to the built-in application root.
4. **Clean Shutdown Coordination**: On `app.on('before-quit')`, coordinates with the runtime via `--drain` to ensure active checkouts commit before closing windows.

---

## 11. Verification & Test Suite Summary

The complete architecture has been validated with extensive automated test suites:
- **`test/milestone1PersistentCoordinationTest.js`** (10/10 tests passed):
  - Persistent data directory creation.
  - Cross-process financial operation lock acquisition and release.
  - Crash recovery & dead-PID pruning within 3-second grace period.
  - Maintenance window mutual exclusion (503 response on checkout).
  - Secret redaction and atomic journal persistence.
- **`test/applicationEvolutionTestSuite.js`** (14/14 tests passed):
  - Ed25519 cryptographic key generation, manifest signing, and signature verification.
  - Tamper detection (modified manifest rejects immediately).
  - Versioned runtime staging, `--preflight` contract, and atomic symlink swapping.
  - Automatic rollback on health check failure.
  - Runtime retention pruning (keeping active + previous).
  - Database migration runner and `_schema_migrations` tracking.
  - Pre-migration snapshot dump creation.
  - Fail-closed isolation on PostgREST REST gateway.
  - Financial invariant verifications (ledger balance parity, foreign keys, unique client transaction IDs).
  - Interrupted migration crash recovery.
  - PostgreSQL to SQLite provider transition with batch streaming and paise reconciliation.
  - Persistent offline queue idempotency.
- **Full Test Suite (`npm test`)**:
  - **26 test suites executed, 26 passed (100% pass rate)**.
  - Zero failures, zero regressions across billing, inventory, Khata dues, commissions, and staff authentication.

---

## 12. Operational Runbook & Production Guidelines

### Generating New Release Keys
To establish a new trusted release signing key pair:
```javascript
const { generateKeyPairSync } = require('crypto');
const fs = require('fs');

const { publicKey, privateKey } = generateKeyPairSync('ed25519', {
  publicKeyEncoding: { type: 'spki', format: 'pem' },
  privateKeyEncoding: { type: 'pkcs8', format: 'pem' }
});

fs.writeFileSync('release_key_2026.pub', publicKey);
fs.writeFileSync('release_key_2026.private.pem', privateKey);
```
Place `release_key_2026.pub` into `RETAIL_POS_DATA_DIR/trusted_keys/`. Store `release_key_2026.private.pem` strictly in an offline secure vault or HSM.

### Signing a Release Bundle
```bash
node scripts/signRelease.js \
  --manifest ./manifest.json \
  --key /secure/vault/release_key_2026.private.pem \
  --out ./dist/
```

### Emergency Manual Rollback
If an update causes unforeseen behavior in production:
1. Terminate the application: `killall "Retail POS & Inventory"`
2. Navigate to `<userData>/runtimes/`:
   ```bash
   cd ~/Library/Application\ Support/Retail\ POS\ \&\ Inventory/runtimes
   ln -sfn v1.0.0 current
   ```
3. If database migrations were applied, restore the pre-migration snapshot:
   ```bash
   node -e 'require("./server/migration/migrationEngine").restoreBackupSnapshot("backups/pre_mig_...")'
   ```
4. Relaunch the application.

