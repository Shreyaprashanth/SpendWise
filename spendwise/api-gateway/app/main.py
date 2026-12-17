import logging
import os

import httpx
from fastapi import FastAPI, Request, Response
from fastapi.middleware.cors import CORSMiddleware

logging.basicConfig(level=logging.INFO, format="%(asctime)s [api-gateway] %(levelname)s %(message)s")
logger = logging.getLogger("api-gateway")

ALLOWED_ORIGINS = [
    origin.strip()
    for origin in os.getenv("CORS_ORIGINS", "http://localhost:3000,http://localhost:5173").split(",")
    if origin.strip()
]

SERVICE_ROUTES = [
    ("/api/auth", os.getenv("USER_SERVICE_URL", "http://user-service:8001"), "/auth"),
    ("/api/users", os.getenv("USER_SERVICE_URL", "http://user-service:8001"), "/users"),
    ("/api/expenses", os.getenv("EXPENSE_SERVICE_URL", "http://expense-service:8002"), "/expenses"),
    ("/api/income", os.getenv("INCOME_SERVICE_URL", "http://income-service:8003"), "/income"),
    ("/api/categories", os.getenv("CATEGORY_SERVICE_URL", "http://category-service:8004"), "/categories"),
    ("/api/budgets", os.getenv("BUDGET_SERVICE_URL", "http://budget-service:8005"), "/budgets"),
    ("/api/analytics", os.getenv("ANALYTICS_SERVICE_URL", "http://analytics-service:8006"), "/analytics"),
    ("/api/notifications", os.getenv("NOTIFICATION_SERVICE_URL", "http://notification-service:8007"), "/notifications"),
    ("/api/reports", os.getenv("REPORT_SERVICE_URL", "http://report-service:8008"), "/reports"),
    ("/api/recurring", os.getenv("RECURRING_SERVICE_URL", "http://recurring-expense-service:8009"), "/recurring"),
    ("/api/savings", os.getenv("SAVINGS_SERVICE_URL", "http://savings-service:8010"), "/savings"),
    ("/api/backups", os.getenv("BACKUP_SERVICE_URL", "http://backup-service:8011"), "/backups"),
    ("/api/monitoring", os.getenv("MONITORING_SERVICE_URL", "http://monitoring-service:8012"), "/monitoring"),
]

app = FastAPI(title="SpendWise API Gateway", version="1.0.0")

app.add_middleware(
    CORSMiddleware,
    allow_origins=ALLOWED_ORIGINS,
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


@app.get("/health")
@app.get("/api/health")
def health():
    return {"service": "api-gateway", "port": 8000, "status": "healthy"}


@app.api_route("/api/{full_path:path}", methods=["GET", "POST", "PUT", "PATCH", "DELETE"])
async def proxy(request: Request, full_path: str):
    incoming_path = f"/api/{full_path}"
    target_base = None
    upstream_prefix = None

    for prefix, base_url, dest_prefix in SERVICE_ROUTES:
        if incoming_path == prefix or incoming_path.startswith(f"{prefix}/"):
            target_base = base_url
            upstream_prefix = dest_prefix
            sub_path = incoming_path[len(prefix):]
            target_url = f"{target_base}{upstream_prefix}{sub_path}"
            break
    else:
        return Response(content='{"detail":"Route not found"}', status_code=404, media_type="application/json")

    headers = {
        k: v
        for k, v in request.headers.items()
        if k.lower() not in {"host", "content-length", "connection"}
    }
    body = await request.body()

    async with httpx.AsyncClient(timeout=15.0) as client:
        try:
            resp = await client.request(
                method=request.method,
                url=target_url,
                params=request.query_params,
                headers=headers,
                content=body,
            )
        except httpx.RequestError as exc:
            logger.error("Upstream service error (%s): %s", target_url, exc)
            return Response(
                content='{"detail":"Upstream microservice unavailable"}',
                status_code=503,
                media_type="application/json",
            )

    excluded = {"content-encoding", "transfer-encoding", "connection"}
    resp_headers = {k: v for k, v in resp.headers.items() if k.lower() not in excluded}
    return Response(content=resp.content, status_code=resp.status_code, headers=resp_headers)
