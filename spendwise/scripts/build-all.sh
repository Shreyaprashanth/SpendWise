#!/usr/bin/env bash
set -euo pipefail

DOCKER_USER="${DOCKER_USER:-shreyaprashanth}"
TAG="${TAG:-1.0}"
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROOT_DIR="$(cd "${SCRIPT_DIR}/.." && pwd)"
REPO_ROOT="$(cd "${ROOT_DIR}/.." && pwd)"

SERVICES=(
  "user-service"
  "expense-service"
  "income-service"
  "category-service"
  "budget-service"
  "analytics-service"
  "notification-service"
  "report-service"
  "recurring-expense-service"
  "savings-service"
  "backup-service"
  "monitoring-service"
)

echo "Building all 12 SpendWise microservices..."
for svc in "${SERVICES[@]}"; do
  IMAGE="${DOCKER_USER}/spendwise-${svc}:${TAG}"
  echo "-> Building ${IMAGE}"
  docker build -t "${IMAGE}" "${ROOT_DIR}/services/${svc}"
done

echo "-> Building ${DOCKER_USER}/spendwise-api-gateway:${TAG}"
docker build -t "${DOCKER_USER}/spendwise-api-gateway:${TAG}" "${ROOT_DIR}/api-gateway"

echo "-> Building ${DOCKER_USER}/spendwise-frontend:${TAG}"
docker build -t "${DOCKER_USER}/spendwise-frontend:${TAG}" -f "${ROOT_DIR}/frontend/Dockerfile" "${REPO_ROOT}"

echo "All 14 SpendWise images built successfully."
