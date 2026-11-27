#!/bin/sh
set -eu

if [ -z "${1:-}" ]; then
  echo "Usage: $0 <backup-file.sql.gz>"
  exit 1
fi

DB_URL="${DIRECT_URL:-${DATABASE_URL:-}}"
if [ -z "$DB_URL" ]; then
  echo "Error: Set DIRECT_URL (preferred for Neon) or DATABASE_URL before running restore." >&2
  exit 1
fi

BACKUP_FILE="$1"

if [ ! -f "$BACKUP_FILE" ]; then
  echo "Backup file not found: $BACKUP_FILE"
  exit 1
fi

echo "Restoring database from ${BACKUP_FILE}..."
echo "WARNING: This will overwrite the current database. Press Ctrl+C to cancel."
sleep 5

gunzip -c "$BACKUP_FILE" | psql "$DB_URL" --set=ON_ERROR_STOP=1
echo "Restore complete."
