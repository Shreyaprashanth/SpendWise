#!/usr/bin/env bash
set -euo pipefail

BACKUP_API_URL="${BACKUP_API_URL:-http://localhost:8000/api/backups/run}"
AUTH_TOKEN="${SPENDWISE_TOKEN:-}"

if [[ -z "${AUTH_TOKEN}" ]]; then
  echo "SPENDWISE_TOKEN is required to trigger authenticated backup via API."
  echo "Example: SPENDWISE_TOKEN=<jwt> ./backup.sh"
  exit 1
fi

echo "Triggering SpendWise database backup via ${BACKUP_API_URL}..."
curl -fsS -X POST "${BACKUP_API_URL}" \
  -H "Authorization: Bearer ${AUTH_TOKEN}" \
  -H "Content-Type: application/json" \
  -d '{"trigger_type":"scheduled"}'
echo ""
echo "Backup triggered successfully."
