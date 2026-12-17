import logging
import os
import secrets
import sqlite3
from contextlib import contextmanager
from datetime import datetime, timezone

import httpx
import jwt
from fastapi import Depends, FastAPI, HTTPException, Query, status
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer

logging.basicConfig(level=logging.INFO, format="%(asctime)s [analytics-service] %(levelname)s %(message)s")
logger = logging.getLogger("analytics-service")

DATABASE_PATH = os.getenv("DATABASE_PATH", "/data/analytics_service.db")
JWT_SECRET = os.getenv("JWT_SECRET") or secrets.token_hex(32)
EXPENSE_SERVICE_URL = os.getenv("EXPENSE_SERVICE_URL", "http://expense-service:8002")
INCOME_SERVICE_URL = os.getenv("INCOME_SERVICE_URL", "http://income-service:8003")
BUDGET_SERVICE_URL = os.getenv("BUDGET_SERVICE_URL", "http://budget-service:8005")
SAVINGS_SERVICE_URL = os.getenv("SAVINGS_SERVICE_URL", "http://savings-service:8010")
bearer_scheme = HTTPBearer()

app = FastAPI(title="SpendWise Analytics Service", version="1.0.0")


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
            CREATE TABLE IF NOT EXISTS analytics_snapshots (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                user_id INTEGER NOT NULL,
                month TEXT NOT NULL,
                total_income REAL NOT NULL,
                total_expenses REAL NOT NULL,
                balance REAL NOT NULL,
                generated_at TEXT NOT NULL
            )
            """
        )
        conn.commit()


def get_current_user(credentials: HTTPAuthorizationCredentials = Depends(bearer_scheme)) -> dict:
    try:
        payload = jwt.decode(credentials.credentials, JWT_SECRET, algorithms=["HS256"])
        return {"id": int(payload["sub"]), "token": credentials.credentials}
    except Exception:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Invalid or expired token")


async def safe_get(client: httpx.AsyncClient, url: str, token: str, params: dict | None = None) -> list[dict]:
    try:
        resp = await client.get(url, params=params, headers={"Authorization": f"Bearer {token}"})
        if resp.status_code == 200:
            return resp.json()
    except Exception as exc:
        logger.warning("Upstream call failed (%s): %s", url, exc)
    return []


@app.get("/health")
def health():
    with get_db() as conn:
        conn.execute("SELECT 1")
    return {"service": "analytics-service", "port": 8006, "status": "healthy"}


@app.get("/analytics/summary")
async def summary(
    month: str = Query(default_factory=lambda: datetime.now(timezone.utc).strftime("%Y-%m")),
    user: dict = Depends(get_current_user),
):
    async with httpx.AsyncClient(timeout=4.0) as client:
        expenses = await safe_get(client, f"{EXPENSE_SERVICE_URL}/expenses", user["token"])
        incomes = await safe_get(client, f"{INCOME_SERVICE_URL}/income", user["token"])
        budgets = await safe_get(client, f"{BUDGET_SERVICE_URL}/budgets", user["token"], {"month": month})
        savings = await safe_get(client, f"{SAVINGS_SERVICE_URL}/savings", user["token"])

    total_income = sum(float(i["amount"]) for i in incomes)
    total_expenses = sum(float(e["amount"]) for e in expenses)
    month_income = sum(float(i["amount"]) for i in incomes if str(i["date"]).startswith(month))
    month_expenses = sum(float(e["amount"]) for e in expenses if str(e["date"]).startswith(month))

    cat_map: dict[str, dict] = {}
    for e in expenses:
        if not str(e["date"]).startswith(month):
            continue
        cat = e["category"]
        if cat not in cat_map:
            cat_map[cat] = {"category": cat, "total": 0.0, "count": 0}
        cat_map[cat]["total"] += float(e["amount"])
        cat_map[cat]["count"] += 1

    category_breakdown = sorted(cat_map.values(), key=lambda x: x["total"], reverse=True)

    months: dict[str, dict] = {}
    for inc in incomes:
        m = str(inc["date"])[:7]
        months.setdefault(m, {"month": m, "income": 0.0, "expenses": 0.0})
        months[m]["income"] += float(inc["amount"])
    for exp in expenses:
        m = str(exp["date"])[:7]
        months.setdefault(m, {"month": m, "income": 0.0, "expenses": 0.0})
        months[m]["expenses"] += float(exp["amount"])
    monthly_trend = [months[k] for k in sorted(months.keys())[-12:]]

    overall_budget = next((b for b in budgets if b.get("category") == "Overall"), None)
    savings_current = sum(float(g["current_amount"]) for g in savings)
    savings_target = sum(float(g["target_amount"]) for g in savings)

    recent_exp = [
        {
            "id": e["id"],
            "amount": e["amount"],
            "label": e["category"],
            "date": e["date"],
            "description": e.get("description", ""),
            "kind": "expense",
        }
        for e in expenses[:6]
    ]
    recent_inc = [
        {
            "id": i["id"],
            "amount": i["amount"],
            "label": i["source"],
            "date": i["date"],
            "description": i.get("description", ""),
            "kind": "income",
        }
        for i in incomes[:4]
    ]
    recent_transactions = sorted(recent_exp + recent_inc, key=lambda x: x["date"], reverse=True)[:8]

    with get_db() as conn:
        conn.execute(
            """
            INSERT INTO analytics_snapshots (user_id, month, total_income, total_expenses, balance, generated_at)
            VALUES (?, ?, ?, ?, ?, ?)
            """,
            (user["id"], month, total_income, total_expenses, total_income - total_expenses, datetime.now(timezone.utc).isoformat()),
        )
        conn.commit()

    return {
        "month": month,
        "total_income": total_income,
        "total_expenses": total_expenses,
        "available_balance": total_income - total_expenses,
        "month_income": month_income,
        "month_expenses": month_expenses,
        "monthly_budget_limit": float(overall_budget["limit_amount"]) if overall_budget else 0.0,
        "savings_current": savings_current,
        "savings_target": savings_target,
        "category_breakdown": category_breakdown,
        "monthly_trend": monthly_trend,
        "recent_transactions": recent_transactions,
    }
