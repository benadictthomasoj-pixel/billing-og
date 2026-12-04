#!/bin/bash
# ONAM — Secure Standalone PostgreSQL Migration Runner
# Strictly avoids storing or printing credentials in logs, chat, or source code.
# Usage:
#   ./scripts/run_migration.sh
# or:
#   PGPASSWORD="your_password" ./scripts/run_migration.sh

set -e
cd "$(dirname "$0")/.."

if [ -z "$PGPASSWORD" ] && [ -z "$TARGET_DATABASE_URL" ] && [ -z "$POSTGRES_PASSWORD" ]; then
  read -s -p "🔑 Enter PostgreSQL password for postgres@127.0.0.1:5433: " PGPASSWORD
  echo ""
  export PGPASSWORD
fi

node scripts/migrateToLocalPostgres.js

