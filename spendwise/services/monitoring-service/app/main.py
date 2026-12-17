import logging
import os
import secrets
import sqlite3
import time
from contextlib import contextmanager
from datetime import datetime, timezone

import httpx
import jwt
import psutil
from fastapi import Depends, FastAPI, HTTPException, status
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer

logging.basicConfig(level=logging.INFO, format="%(asctime)s [monitoring-service] %(levelname)s %(message)s")
logger = logging.getLogger("monitoring-service")

DATABASE_PATH = os.getenv("DATABASE_PATH", "/data/monitoring_service.db")
JWT_SECRET = os.getenv("JWT_SECRET") or secrets.token_hex(32)
bearer_scheme = HTTPBearer()

SERVICES = [
    ("user-service", 8001, os.getenv("USER_SERVICE_URL", "http://user-service:8001"), "user_service.db"),
    ("expense-service", 8002, os.getenv("EXPENSE_SERVICE_URL", "http://expense-service:8002"), "expense_service.db"),
    ("income-service", 8003, os.getenv("INCOME_SERVICE_URL", "http://income-service:8003"), "income_service.db"),
    ("category-service", 8004, os.getenv("CATEGORY_SERVICE_URL", "http://category-service:8004"), "category_service.db"),
    ("budget-service", 8005, os.getenv("BUDGET_SERVICE_URL", "http://budget-service:8005"), "budget_service.db"),
    ("analytics-service", 8006, os.getenv("ANALYTICS_SERVICE_URL", "http://analytics-service:8006"), "analytics_service.db"),
    ("notification-service", 8007, os.getenv("NOTIFICATION_SERVICE_URL", "http://notification-service:8007"), "notification_service.db"),
    ("report-service", 8008, os.getenv("REPORT_SERVICE_URL", "http://report-service:8008"), "report_service.db"),
    ("recurring-expense-service", 8009, os.getenv("RECURRING_SERVICE_URL", "http://recurring-expense-service:8009"), "recurring_expense_service.db"),
    ("savings-service", 8010, os.getenv("SAVINGS_SERVICE_URL", "http://savings-service:8010"), "savings_service.db"),
    ("backup-service", 8011, os.getenv("BACKUP_SERVICE_URL", "http://backup-service:8011"), "backup_service.db"),
    ("monitoring-service", 8012, os.getenv("MONITORING_SERVICE_URL", "http://monitoring-service:8012"), "monitoring_service.db"),
]

app = FastAPI(title="SpendWise Monitoring Service", version="1.0.0")


@contextmanager
def get_db():
    os.makedirs(os.path.dirname(DATABASE_PATH) or ".", exist_ok=True)
    conn = sqlite3.connect(DATABASE_PATH)
    conn.row_factory = sqlite3.Row
    try:
        yield conn
    finally:
        conn.close()


@app.on_event("startup")
def init_db() -> None:
    with get_db() as conn:
        conn.execute(
            """
            CREATE TABLE IF NOT EXISTS health_checks (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                service_name TEXT NOT NULL,
                port INTEGER NOT NULL,
                status TEXT NOT NULL,
                response_time_ms REAL NOT NULL,
                cpu_percent REAL NOT NULL,
                memory_mb REAL NOT NULL,
                checked_at TEXT NOT NULL
            )
            """
        )
        conn.commit()


def get_current_user(credentials: HTTPAuthorizationCredentials = Depends(bearer_scheme)) -> dict:
    try:
        payload = jwt.decode(credentials.credentials, JWT_SECRET, algorithms=["HS256"])
        return {"id": int(payload["sub"])}
    except Exception:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Invalid or expired token")


@app.get("/health")
def health():
    with get_db() as conn:
        conn.execute("SELECT 1")
    return {"service": "monitoring-service", "port": 8012, "status": "healthy"}


@app.get("/monitoring/health")
async def check_all_services(user: dict = Depends(get_current_user)):
    checked_at = datetime.now(timezone.utc).isoformat()
    cpu_val = round(psutil.cpu_percent(interval=0.1), 1)
    mem_mb = round(psutil.Process(os.getpid()).memory_info().rss / (1024 * 1024), 1)

    results = []
    healthy_count = 0

    async with httpx.AsyncClient(timeout=2.5) as client:
        for name, port, base_url, db_file in SERVICES:
            start = time.perf_counter()
            svc_status = "unhealthy"
            if name == "monitoring-service":
                svc_status = "healthy"
            else:
                try:
                    resp = await client.get(f"{base_url}/health")
                    if resp.status_code == 200:
                        svc_status = "healthy"
                except Exception as exc:
                    logger.warning("Service %s unreachable: %s", name, exc)
            elapsed_ms = round((time.perf_counter() - start) * 1000, 2)
            if svc_status == "healthy":
                healthy_count += 1

            with get_db() as conn:
                conn.execute(
                    """
                    INSERT INTO health_checks (service_name, port, status, response_time_ms, cpu_percent, memory_mb, checked_at)
                    VALUES (?, ?, ?, ?, ?, ?, ?)
                    """,
                    (name, port, svc_status, elapsed_ms, cpu_val, mem_mb, checked_at),
                )
                conn.commit()

            results.append(
                {
                    "name": name,
                    "port": port,
                    "status": svc_status,
                    "response_time_ms": elapsed_ms,
                    "cpu_percent": cpu_val,
                    "memory_mb": mem_mb,
                    "high_resource_alert": cpu_val > 80.0 or mem_mb > 400.0,
                    "db_file": db_file,
                }
            )

    with get_db() as conn:
        history = [
            dict(r)
            for r in conn.execute("SELECT * FROM health_checks ORDER BY id DESC LIMIT 36").fetchall()
        ]

    overall = "healthy" if healthy_count == len(SERVICES) else ("degraded" if healthy_count >= 8 else "critical")
    return {
        "overall_status": overall,
        "healthy_count": healthy_count,
        "total_count": len(SERVICES),
        "checked_at": checked_at,
        "services": results,
        "recent_history": history,
    }
