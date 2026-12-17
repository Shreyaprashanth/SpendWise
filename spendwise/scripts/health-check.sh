#!/usr/bin/env bash
set -euo pipefail

HOST="${SPENDWISE_HOST:-localhost}"

SERVICES=(
  "user-service:8001"
  "expense-service:8002"
  "income-service:8003"
  "category-service:8004"
  "budget-service:8005"
  "analytics-service:8006"
  "notification-service:8007"
  "report-service:8008"
  "recurring-expense-service:8009"
  "savings-service:8010"
  "backup-service:8011"
  "monitoring-service:8012"
  "api-gateway:8000"
)

FAILED=0
echo "Checking SpendWise microservice health endpoints on ${HOST}..."
for entry in "${SERVICES[@]}"; do
  NAME="${entry%%:*}"
  PORT="${entry##*:}"
  URL="http://${HOST}:${PORT}/health"
  if RESP=$(curl -fsS --max-time 3 "${URL}"); then
    echo "[OK]   ${NAME} (${PORT}) -> ${RESP}"
  else
    echo "[FAIL] ${NAME} (${PORT}) unreachable at ${URL}"
    FAILED=$((FAILED + 1))
  fi
done

if [[ "${FAILED}" -gt 0 ]]; then
  echo "Health check completed with ${FAILED} failure(s)."
  exit 1
fi
echo "All services healthy."
