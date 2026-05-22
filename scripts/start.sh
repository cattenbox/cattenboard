#!/bin/sh
set -eu

attempt=1
max_attempts="${DB_MIGRATION_MAX_ATTEMPTS:-30}"
sleep_seconds="${DB_MIGRATION_RETRY_SECONDS:-5}"

until bun run db:migrate; do
  if [ "$attempt" -ge "$max_attempts" ]; then
    echo "Database migration failed after $attempt attempts."
    exit 1
  fi

  echo "Database is not ready yet. Retrying migration in ${sleep_seconds}s... (${attempt}/${max_attempts})"
  attempt=$((attempt + 1))
  sleep "$sleep_seconds"
done

exec bun run start
