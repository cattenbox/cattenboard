#!/bin/sh
set -eu

DB_URL="${DIRECT_URL:-${DATABASE_URL:-}}"
if [ -z "$DB_URL" ]; then
  echo "Error: Set DIRECT_URL (preferred for Neon) or DATABASE_URL before running backup." >&2
  exit 1
fi

BACKUP_DIR="${BACKUP_DIR:-./backups}"
TIMESTAMP=$(date +%Y%m%d_%H%M%S)
BACKUP_FILE="${BACKUP_DIR}/whiteboard_${TIMESTAMP}.sql.gz"

mkdir -p "$BACKUP_DIR"

echo "Backing up database to ${BACKUP_FILE}..."
# Restrict to application + Drizzle schemas so managed Postgres internal schemas are excluded.
pg_dump "$DB_URL" --schema=public --schema=drizzle --no-owner --no-acl | gzip > "$BACKUP_FILE"
echo "Backup complete: ${BACKUP_FILE}"

# Keep only the last 30 backups
ls -t "${BACKUP_DIR}"/whiteboard_*.sql.gz 2>/dev/null | tail -n +31 | xargs -r rm
echo "Cleanup complete. Kept latest 30 backups."
