#!/usr/bin/env bash
set -euo pipefail

# Spendora backup restore drill script (SRS Section 6.2)
# Usage: RESTORE_DATABASE_URL=... BACKUP_PASSPHRASE=... ./scripts/restore-db.sh backups/spendora_...sql.gz.enc
: "${1:?Provide path to encrypted backup file}"
: "${RESTORE_DATABASE_URL:?Set RESTORE_DATABASE_URL (isolated verification database)}"
: "${BACKUP_PASSPHRASE:?Set BACKUP_PASSPHRASE}"

BACKUP_FILE="$1"

openssl enc -d -aes-256-cbc -pbkdf2 -pass env:BACKUP_PASSPHRASE -in "$BACKUP_FILE" \
  | gunzip \
  | psql "$RESTORE_DATABASE_URL" -v ON_ERROR_STOP=1

psql "$RESTORE_DATABASE_URL" -c "SELECT COUNT(*) AS users_count FROM users; SELECT COUNT(*) AS tx_count FROM transactions;"
echo "Restore drill completed successfully."
