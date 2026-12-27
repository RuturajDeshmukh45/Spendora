#!/usr/bin/env bash
set -euo pipefail

# Spendora encrypted PostgreSQL backup script (SRS Section 6.2 & Req #17)
# Requires BACKUP_DATABASE_URL (least-privilege backup role) and BACKUP_PASSPHRASE.
: "${BACKUP_DATABASE_URL:?Set BACKUP_DATABASE_URL}"
: "${BACKUP_PASSPHRASE:?Set BACKUP_PASSPHRASE}"

BACKUP_DIR="${BACKUP_DIR:-./backups}"
mkdir -p "$BACKUP_DIR"

STAMP="$(date -u +%Y%m%dT%H%M%SZ)"
OUT_FILE="${BACKUP_DIR}/spendora_${STAMP}.sql.gz.enc"

pg_dump --no-owner --no-privileges --format=plain "$BACKUP_DATABASE_URL" \
  | gzip -9 \
  | openssl enc -aes-256-cbc -pbkdf2 -salt -pass env:BACKUP_PASSPHRASE -out "$OUT_FILE"

echo "Encrypted backup written to ${OUT_FILE}"
