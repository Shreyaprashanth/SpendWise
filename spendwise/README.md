# SpendWise — Personal Expense Tracker (12 Microservices)

SpendWise is a containerized Personal Expense Tracker built to demonstrate full-stack development and DevOps practices with **React + Vite**, **Python + FastAPI**, **SQLite** (isolated per service, ready for PostgreSQL migration), **Docker**, **Docker Compose**, **Kubernetes**, and **AWS EC2**.

All monetary amounts use **Indian Rupees (₹)**.

---

## 1. Architecture Overview

Instead of putting everything into one giant server, SpendWise splits responsibilities into **12 independent FastAPI microservices**, an **API Gateway**, and a **React Frontend**:

| # | Service | Port | Database File | Responsibility |
|---|---|---|---|---|
| 1 | `user-service` | `8001` | `user_service.db` | Registration, login, bcrypt password hashing, JWT tokens, profile |
| 2 | `expense-service` | `8002` | `expense_service.db` | Expense CRUD, filtering, triggers budget evaluation |
| 3 | `income-service` | `8003` | `income_service.db` | Income streams CRUD and history |
| 4 | `category-service` | `8004` | `category_service.db` | Default (`Food`, `Travel`, `Shopping`, `Bills`, `Entertainment`) & custom categories |
| 5 | `budget-service` | `8005` | `budget_service.db` | Monthly & category budgets, utilization, violation detection |
| 6 | `analytics-service` | `8006` | `analytics_service.db` | Total income/expense/balance, category & monthly summaries |
| 7 | `notification-service` | `8007` | `notification_service.db` | Stores & serves budget warning/exceeded alerts |
| 8 | `report-service` | `8008` | `report_service.db` | Daily, weekly, monthly reports and CSV export |
| 9 | `recurring-expense-service` | `8009` | `recurring_expense_service.db` | Daily/weekly/monthly recurring expenses with duplicate prevention |
| 10 | `savings-service` | `8010` | `savings_service.db` | Savings goals, contributions & completion percentage |
| 11 | `backup-service` | `8011` | `backup_service.db` | Scheduled and on-demand database snapshots |
| 12 | `monitoring-service` | `8012` | `monitoring_service.db` | Polls `/health` of all 12 services, records latency, CPU & memory |
| — | `api-gateway` | `8000` | — | Single `/api/*` entry point routing to all 12 services |
| — | `frontend` | `3000` | — | React + Vite dashboard served via Nginx |

### Migrating from SQLite to PostgreSQL Later
Every microservice isolates its database connection inside `get_db()` and reads `DATABASE_PATH` from environment variables. To migrate a service to PostgreSQL on AWS RDS, swap `sqlite3.connect` for `psycopg` / SQLAlchemy using a `DATABASE_URL` environment variable without touching any other microservice.

---

## 2. Project Structure

```text
spendwise/
  frontend/                 # Containerized Nginx + Vite React build config
  api-gateway/              # Unified FastAPI reverse proxy (port 8000)
  services/                 # 12 independent Python FastAPI microservices (8001-8012)
  docker/
    docker-compose.yml      # Full 14-container stack with volumes & healthchecks
  kubernetes/
    namespace.yaml
    ingress.yaml
    <service>/              # deployment.yaml, service.yaml, configmap.yaml, secret.yaml, pvc.yaml
  scripts/
    build-all.sh            # Build all 14 Docker images
    push-all.sh             # Push all 14 images to Docker Hub
    backup.sh               # Trigger database backup via API
    health-check.sh         # Verify /health on all 12 services + gateway
    deploy.sh               # Apply Kubernetes manifests
  README.md
```

---

## 3. Running with Docker Compose

### Linux / macOS
```bash
export JWT_SECRET="replace-with-a-strong-32-char-random-secret"
cd spendwise/docker
docker compose up --build -d
```

### Windows PowerShell
```powershell
$env:JWT_SECRET = "replace-with-a-strong-32-char-random-secret"
Set-Location spendwise\docker
docker compose up --build -d
```

Open `http://localhost:3000` in your browser. API Gateway Swagger docs are available per service at `http://localhost:8001/docs` through `http://localhost:8012/docs`.

---

## 4. Docker Image Build, Tag, Test & Push Commands

All images use the naming convention `shreyaprashanth/spendwise-<service>:1.0`.

```bash
# 1. Build all 12 microservices + api-gateway + frontend
./spendwise/scripts/build-all.sh

# 2. Test a single container locally
docker run -d --name test-category -p 8004:8004 \
  -e JWT_SECRET="test-secret" \
  shreyaprashanth/spendwise-category-service:1.0
curl http://localhost:8004/health
docker rm -f test-category

# 3. Push all images to Docker Hub
docker login
./spendwise/scripts/push-all.sh
```

Individual build commands for all 12 services:
```bash
docker build -t shreyaprashanth/spendwise-user-service:1.0 spendwise/services/user-service
docker build -t shreyaprashanth/spendwise-expense-service:1.0 spendwise/services/expense-service
docker build -t shreyaprashanth/spendwise-income-service:1.0 spendwise/services/income-service
docker build -t shreyaprashanth/spendwise-category-service:1.0 spendwise/services/category-service
docker build -t shreyaprashanth/spendwise-budget-service:1.0 spendwise/services/budget-service
docker build -t shreyaprashanth/spendwise-analytics-service:1.0 spendwise/services/analytics-service
docker build -t shreyaprashanth/spendwise-notification-service:1.0 spendwise/services/notification-service
docker build -t shreyaprashanth/spendwise-report-service:1.0 spendwise/services/report-service
docker build -t shreyaprashanth/spendwise-recurring-expense-service:1.0 spendwise/services/recurring-expense-service
docker build -t shreyaprashanth/spendwise-savings-service:1.0 spendwise/services/savings-service
docker build -t shreyaprashanth/spendwise-backup-service:1.0 spendwise/services/backup-service
docker build -t shreyaprashanth/spendwise-monitoring-service:1.0 spendwise/services/monitoring-service
```

---

## 5. Kubernetes Deployment & Management

Before deploying to Kubernetes, replace `JWT_SECRET` in each `spendwise/kubernetes/*/secret.yaml` (or manage via SealedSecrets / AWS Secrets Manager).

```bash
# Apply all manifests
./spendwise/scripts/deploy.sh

# Inspect pods, services, PVCs, and ingress
kubectl get all,pvc,ingress -n spendwise

# View logs for a service
kubectl logs -n spendwise deployment/expense-service

# Rolling restart a service
kubectl rollout restart deployment/expense-service -n spendwise

# Delete all SpendWise Kubernetes resources
kubectl delete namespace spendwise
```

### AWS EC2 Deployment Quickstart
1. Launch an Ubuntu 24.04 EC2 instance (t3.medium or larger) and open ports `22`, `80`, `3000` in the Security Group.
2. Install Docker & Docker Compose (`sudo apt update && sudo apt install -y docker.io docker-compose-v2`).
3. Clone the repository, export `JWT_SECRET`, and run `docker compose -f spendwise/docker/docker-compose.yml up -d`.
4. For Kubernetes on AWS, run `k3s` on EC2 or push images to Docker Hub/ECR and apply `spendwise/kubernetes/` on Amazon EKS.

---

## 6. DevOps Automation Scenarios Explained

1. **Automatic Container Restart on Crash** — Handled by **Kubernetes `livenessProbe` + kubelet restart policy** (and Docker Compose restart/healthcheck). If Uvicorn freezes or exits, Kubernetes restarts the pod automatically.
2. **Traffic Isolation When Unhealthy** — Handled by **Kubernetes `readinessProbe`**. While `/health` fails or returns non-200, the Kubernetes Service removes the pod IP from load-balanced endpoints so no user requests hit it.
3. **Automatic Database Backups** — Handled by **`backup-service` (port 8011)** via its async background scheduler (`BACKUP_INTERVAL_MINUTES`) and `spendwise/scripts/backup.sh` (which can also run via Linux `cron` or Kubernetes `CronJob`).
4. **Budget Exceeded Notifications** — Handled by **event-driven service-to-service HTTP calls**: `expense-service` calls `budget-service`, which calculates monthly/category utilization and posts alerts to `notification-service`.
5. **High CPU / Memory Detection** — Handled by **`monitoring-service` (port 8012)** (`psutil` + `monitoring-config.yaml` thresholds `CPU > 80%` or `Memory > 400MB`), surfaced in the System Health UI.
6. **Zero-Downtime Rolling Updates** — Handled by **Kubernetes Deployment `RollingUpdate` strategy** (`maxUnavailable: 0, maxSurge: 1`). New image pods pass `readinessProbe` before old pods terminate.

---

## 7. Testing Guide & Sample API Requests

### A. Health-Check Testing
```bash
./spendwise/scripts/health-check.sh
```

### B. Sample API Requests (All 12 Microservices via API Gateway `http://localhost:8000`)

```bash
# 1. user-service (Register & Login)
curl -X POST http://localhost:8000/api/auth/register \
  -H "Content-Type: application/json" \
  -d '{"name":"Shreya","email":"shreya@example.com","password":"Password123"}'

TOKEN=$(curl -s -X POST http://localhost:8000/api/auth/login \
  -H "Content-Type: application/json" \
  -d '{"email":"shreya@example.com","password":"Password123"}' | python3 -c "import sys,json; print(json.load(sys.stdin)['access_token'])")

# 2. category-service
curl -H "Authorization: Bearer $TOKEN" http://localhost:8000/api/categories
curl -X POST http://localhost:8000/api/categories \
  -H "Authorization: Bearer $TOKEN" -H "Content-Type: application/json" \
  -d '{"name":"Healthcare","color":"#059669"}'

# 3. income-service
curl -X POST http://localhost:8000/api/income \
  -H "Authorization: Bearer $TOKEN" -H "Content-Type: application/json" \
  -d '{"amount":85000,"source":"Salary","date":"2026-12-01","description":"Monthly credit"}'

# 4. budget-service (set Food limit to ₹5000)
curl -X POST http://localhost:8000/api/budgets \
  -H "Authorization: Bearer $TOKEN" -H "Content-Type: application/json" \
  -d '{"category":"Food","month":"2026-12","limit_amount":5000}'

# 5. expense-service (add ₹5500 Food expense -> triggers budget notification)
curl -X POST http://localhost:8000/api/expenses \
  -H "Authorization: Bearer $TOKEN" -H "Content-Type: application/json" \
  -d '{"amount":5500,"category":"Food","date":"2026-12-15","description":"Groceries & Dining","payment_method":"UPI"}'

# 6. analytics-service
curl -H "Authorization: Bearer $TOKEN" "http://localhost:8000/api/analytics/summary?month=2026-12"

# 7. notification-service (verify budget exceeded alert was generated)
curl -H "Authorization: Bearer $TOKEN" http://localhost:8000/api/notifications

# 8. report-service (JSON & CSV export)
curl -H "Authorization: Bearer $TOKEN" "http://localhost:8000/api/reports?period=monthly"
curl -H "Authorization: Bearer $TOKEN" "http://localhost:8000/api/reports/export?period=monthly" -o spendwise-report.csv

# 9. recurring-expense-service (create & process without duplicates)
curl -X POST http://localhost:8000/api/recurring \
  -H "Authorization: Bearer $TOKEN" -H "Content-Type: application/json" \
  -d '{"amount":799,"category":"Bills","description":"Broadband","frequency":"monthly","next_run_date":"2026-12-17"}'
curl -X POST -H "Authorization: Bearer $TOKEN" http://localhost:8000/api/recurring/process

# 10. savings-service
curl -X POST http://localhost:8000/api/savings \
  -H "Authorization: Bearer $TOKEN" -H "Content-Type: application/json" \
  -d '{"title":"Emergency Fund","target_amount":100000,"current_amount":25000,"target_date":"2027-06-01"}'

# 11. backup-service
curl -X POST -H "Authorization: Bearer $TOKEN" -H "Content-Type: application/json" \
  -d '{"trigger_type":"manual"}' http://localhost:8000/api/backups/run

# 12. monitoring-service
curl -H "Authorization: Bearer $TOKEN" http://localhost:8000/api/monitoring/health
```

### C. Database Persistence & Failure Recovery Testing
- **Persistence Test (Docker)**: Create an expense, run `docker compose restart expense-service`, and fetch `/api/expenses` — the record remains intact because `/data` is backed by the `expense_data` named Docker volume.
- **Failure & Recovery Test (Kubernetes)**:
  ```bash
  # Kill a pod and watch Kubernetes recreate it automatically
  kubectl delete pod -n spendwise -l app=expense-service
  kubectl get pods -n spendwise -w
  ```


## Docker build files

Dockerfiles are provided for the 12 FastAPI services, the API gateway, and the React/Vite frontend. The frontend image is built using the repository root as its Docker build context, matching `docker-compose.yml`.

Before deployment, configure a strong shared `JWT_SECRET` through your deployment environment or Kubernetes Secret. Do not commit real credentials or production data.

The Dockerfiles have been generated from the current project layout. They have **not** been built or runtime-tested in this environment; run `docker compose config` and `docker compose build` on a machine with Docker before deploying.
