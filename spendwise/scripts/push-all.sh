#!/usr/bin/env bash
set -euo pipefail

DOCKER_USER="${DOCKER_USER:-shreyaprashanth}"
TAG="${TAG:-1.0}"

IMAGES=(
  "spendwise-user-service"
  "spendwise-expense-service"
  "spendwise-income-service"
  "spendwise-category-service"
  "spendwise-budget-service"
  "spendwise-analytics-service"
  "spendwise-notification-service"
  "spendwise-report-service"
  "spendwise-recurring-expense-service"
  "spendwise-savings-service"
  "spendwise-backup-service"
  "spendwise-monitoring-service"
  "spendwise-api-gateway"
  "spendwise-frontend"
)

echo "Ensure you have run 'docker login' before pushing to Docker Hub."
for img in "${IMAGES[@]}"; do
  FULL_IMAGE="${DOCKER_USER}/${img}:${TAG}"
  echo "-> Pushing ${FULL_IMAGE}"
  docker push "${FULL_IMAGE}"
done

echo "All SpendWise images pushed successfully."
