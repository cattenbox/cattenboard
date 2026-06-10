#!/bin/sh
set -eu

BACKUP_DIR="${BACKUP_DIR:-./backups}"
TIMESTAMP=$(date +%Y%m%d_%H%M%S)
BACKUP_FILE="${BACKUP_DIR}/whiteboard_${TIMESTAMP}.sql.gz"

mkdir -p "$BACKUP_DIR"

echo "Backing up database to ${BACKUP_FILE}..."
pg_dump "$DATABASE_URL" | gzip > "$BACKUP_FILE"
echo "Backup complete: ${BACKUP_FILE}"

# Keep only the last 30 backups
ls -t "${BACKUP_DIR}"/whiteboard_*.sql.gz 2>/dev/null | tail -n +31 | xargs -r rm
echo "Cleanup complete. Kept latest 30 backups."
