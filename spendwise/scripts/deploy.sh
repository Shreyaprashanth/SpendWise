#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
K8S_DIR="$(cd "${SCRIPT_DIR}/../kubernetes" && pwd)"

echo "Applying SpendWise namespace..."
kubectl apply -f "${K8S_DIR}/namespace.yaml"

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
  "api-gateway"
  "frontend"
)

for svc in "${SERVICES[@]}"; do
  echo "Deploying ${svc}..."
  kubectl apply -f "${K8S_DIR}/${svc}/"
done

echo "Applying Ingress..."
kubectl apply -f "${K8S_DIR}/ingress.yaml"

echo "Checking rollout status..."
kubectl get pods -n spendwise
