# ONAM — Standalone PostgreSQL Migration & Setup Guide
## Cross-Platform (macOS & Windows 10/11) | Zero Data Loss | Portable

---

## 1. Executive Summary

This document describes the migration of ONAM from Supabase to standalone PostgreSQL.
All application modules (Billing POS, Inventory, Invoices, Khata, Expenses, Cash Closing, Reports, Authentication, and Backups) run seamlessly on standard PostgreSQL.

---

## 2. Supabase Dependency Audit Results

| Domain | Dependency Status | Details & Replacement Architecture |
|---|---|---|
| **Database Access** | Replaced | Originally used `server/db.js` with fallback to `server/supabaseAdapter.js` over HTTPS REST. Replaced with pure `pg.Pool` connection pool using standard `DATABASE_URL`. |
| **Authentication** | **Zero Dependency** | Authentication is 100% self-contained using PBKDF2 cryptographic hashing (`server/services/staffService.js`), SHA-256 constant-time comparison, and HMAC-SHA256 JWT tokens. Supabase Auth is not used. |
| **File Storage** | **Zero Dependency** | All receipts, backups, logs, and journals are stored locally on the filesystem via `server/dataPath.js`. Supabase Storage buckets are not used. |
| **Server Functions / RPC** | **Zero Dependency** | Verified 0 stored procedures or Edge functions in `public` schema. All business logic executes in Node.js Express services. |
| **Realtime** | **Zero Dependency** | Realtime websockets from Supabase are not used. POS and Staff portals use standard REST APIs with local caching. |
| **Environment Variables** | Simplified | Deprecated `SUPABASE_URL`, `SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY`. Only standard `DATABASE_URL` is required. |

---

## 3. Verified Pre-Migration Backup

A complete full-data backup was captured and verified prior to any connection modifications:

- **JSON Backup:** `backups/supabase_full_backup_20261107_124124.json` (118,595 bytes)
  - SHA-256: `d98fabe2e8fd74ea5dc07cc7f4f851b6d94f0d63f7e75bb52074f64818ea73f1`
- **SQL Restore Script:** `backups/supabase_full_backup_20261107_124124.sql` (231,288 bytes)
  - SHA-256: `c16ebbe6d43099bd1ddfed49fe109b31158d24fcb1399f96da0267713aba2d5f`

### Verified Table Record Inventory
- `users`: 65 rows
- `products`: 63 rows
- `invoices`: 62 rows
- `invoice_items`: 54 rows
- `invoice_payments`: 98 rows
- `commissions`: 5 rows
- `payouts`: 0 rows
- Serial sequences: 7 sequences with exact sequence offsets preserved.

*Note: The live Supabase database remains untouched and active as a safety fallback.*

---

## 4. Connection Configuration (macOS & Windows)

### 4.1 Connection String Format
The standard PostgreSQL connection format is:
```text
postgresql://[USER]:[PASSWORD]@[HOST]:[PORT]/[DATABASE]?[OPTIONS]
```

### 4.2 Local Development on macOS
For local testing on macOS where PostgreSQL 18 is running on port 5433:
```bash
DATABASE_URL="postgresql://postgres:YOUR_LOCAL_PASSWORD@127.0.0.1:5433/onam_pos?sslmode=disable"
```

### 4.3 Local Development on Windows (10/11)
For local testing on Windows with standard PostgreSQL running on default port 5432:
```bash
DATABASE_URL="postgresql://postgres:YOUR_WINDOWS_PASSWORD@localhost:5432/onam_pos?sslmode=disable"
```

### 4.4 Live Server / Dedicated Server (Remote / LAN)
When ONAM connects to a dedicated PostgreSQL server across a local network or remote server:
```bash
# LAN IP without SSL:
DATABASE_URL="postgresql://onam_user:SecurePassword123@192.168.1.100:5432/onam_pos?sslmode=disable"

# Domain name with SSL:
DATABASE_URL="postgresql://onam_user:SecurePassword123@db.yourstore.com:5432/onam_pos?sslmode=require"
```

---

## 5. Automated Setup & Migration Script

To provision a fresh database and import all historical data in one step:

```bash
# 1. Create the database in psql:
CREATE DATABASE onam_pos;

# 2. Run the automated migration runner:
node scripts/migrateToPostgres.js "postgresql://postgres:PASSWORD@127.0.0.1:5433/onam_pos?sslmode=disable"
```

The script automatically:
1. Provisions all 10 tables with exact schemas, indexes, and foreign keys.
2. Imports all backed-up records inside an ACID transaction.
3. Synchronizes sequence counters (`setval`) to prevent ID collisions.
4. Validates 100% row-count parity against the source backup.

---

## 6. Rollback Plan

If any issue arises during testing on PostgreSQL:
1. Re-insert the original Supabase credentials into `.env`:
   ```bash
   DATABASE_URL="postgresql://postgres.[PROJECT_ID]:[PASSWORD]@aws-0-[REGION].pooler.supabase.com:6543/postgres"
   SUPABASE_URL="https://[PROJECT_ID].supabase.co"
   SUPABASE_SERVICE_ROLE_KEY="[SERVICE_ROLE_KEY]"
   ```
2. Restart the application (`node server.js`).
3. The application will instantly reconnect to the original Supabase cloud database with zero data loss.

