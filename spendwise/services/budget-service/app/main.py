import logging
import os
import secrets
import sqlite3
from contextlib import contextmanager
from datetime import datetime, timezone
from typing import Optional

import httpx
import jwt
from fastapi import Depends, FastAPI, HTTPException, Query, status
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from pydantic import BaseModel, Field

logging.basicConfig(level=logging.INFO, format="%(asctime)s [budget-service] %(levelname)s %(message)s")
logger = logging.getLogger("budget-service")

DATABASE_PATH = os.getenv("DATABASE_PATH", "/data/budget_service.db")
JWT_SECRET = os.getenv("JWT_SECRET") or secrets.token_hex(32)
EXPENSE_SERVICE_URL = os.getenv("EXPENSE_SERVICE_URL", "http://expense-service:8002")
NOTIFICATION_SERVICE_URL = os.getenv("NOTIFICATION_SERVICE_URL", "http://notification-service:8007")
bearer_scheme = HTTPBearer()

app = FastAPI(title="SpendWise Budget Service", version="1.0.0")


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
            CREATE TABLE IF NOT EXISTS budgets (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                user_id INTEGER NOT NULL,
                category TEXT NOT NULL,
                month TEXT NOT NULL,
                limit_amount REAL NOT NULL,
                created_at TEXT NOT NULL,
                updated_at TEXT NOT NULL,
                UNIQUE(user_id, category, month)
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


class BudgetPayload(BaseModel):
    category: str = Field(default="Overall", min_length=1, max_length=60)
    month: str = Field(..., pattern=r"^\d{4}-\d{2}$")
    limit_amount: float = Field(..., gt=0)


class EvaluatePayload(BaseModel):
    month: str = Field(..., pattern=r"^\d{4}-\d{2}$")
    category: Optional[str] = None


async def fetch_month_expenses(token: str, month: str) -> list[dict]:
    try:
        async with httpx.AsyncClient(timeout=4.0) as client:
            resp = await client.get(
                f"{EXPENSE_SERVICE_URL}/expenses",
                params={"month": month},
                headers={"Authorization": f"Bearer {token}"},
            )
            if resp.status_code == 200:
                return resp.json()
    except Exception as exc:
        logger.warning("Failed fetching expenses from expense-service: %s", exc)
    return []


async def emit_notification(token: str, title: str, message: str, severity: str, category: str, month: str) -> None:
    try:
        async with httpx.AsyncClient(timeout=3.0) as client:
            await client.post(
                f"{NOTIFICATION_SERVICE_URL}/notifications",
                json={
                    "title": title,
                    "message": message,
                    "severity": severity,
                    "category": category,
                    "month": month,
                },
                headers={"Authorization": f"Bearer {token}"},
            )
    except Exception as exc:
        logger.warning("Failed sending notification: %s", exc)


async def check_and_notify(user_id: int, token: str, month: str, target_category: Optional[str] = None) -> None:
    with get_db() as conn:
        budgets = conn.execute(
            "SELECT * FROM budgets WHERE user_id = ? AND month = ?", (user_id, month)
        ).fetchall()
    if not budgets:
        return

    expenses = await fetch_month_expenses(token, month)
    total_spent = sum(float(e["amount"]) for e in expenses)
    by_cat: dict[str, float] = {}
    for e in expenses:
        by_cat[e["category"]] = by_cat.get(e["category"], 0.0) + float(e["amount"])

    for b in budgets:
        if target_category and b["category"] != "Overall" and b["category"] != target_category:
            continue
        spent = total_spent if b["category"] == "Overall" else by_cat.get(b["category"], 0.0)
        limit_val = float(b["limit_amount"])
        if limit_val <= 0:
            continue
        ratio = spent / limit_val
        if ratio >= 1.0:
            await emit_notification(
                token,
                f"Budget Exceeded: {b['category']} ({month})",
                f"{b['category']} spending reached INR {spent:,.2f} against limit INR {limit_val:,.2f}.",
                "critical",
                b["category"],
                month,
            )
        elif ratio >= 0.85:
            await emit_notification(
                token,
                f"Budget Warning: {b['category']} ({month})",
                f"{b['category']} spending is at {round(ratio * 100)}% of INR {limit_val:,.2f}.",
                "warning",
                b["category"],
                month,
            )


@app.get("/health")
def health():
    with get_db() as conn:
        conn.execute("SELECT 1")
    return {"service": "budget-service", "port": 8005, "status": "healthy"}


@app.get("/budgets")
async def list_budgets(
    month: str = Query(default_factory=lambda: datetime.now(timezone.utc).strftime("%Y-%m")),
    user: dict = Depends(get_current_user),
):
    with get_db() as conn:
        rows = conn.execute(
            "SELECT * FROM budgets WHERE user_id = ? AND month = ? ORDER BY CASE WHEN category = 'Overall' THEN 0 ELSE 1 END, category ASC",
            (user["id"], month),
        ).fetchall()
    expenses = await fetch_month_expenses(user["token"], month)
    total_spent = sum(float(e["amount"]) for e in expenses)
    by_cat: dict[str, float] = {}
    for e in expenses:
        by_cat[e["category"]] = by_cat.get(e["category"], 0.0) + float(e["amount"])

    result = []
    for r in rows:
        spent = total_spent if r["category"] == "Overall" else by_cat.get(r["category"], 0.0)
        limit_amt = float(r["limit_amount"])
        result.append(
            {
                **dict(r),
                "spent_amount": spent,
                "remaining_amount": limit_amt - spent,
                "utilization_percent": round((spent / limit_amt) * 100, 1) if limit_amt > 0 else 0.0,
                "is_exceeded": spent > limit_amt,
            }
        )
    return result


@app.post("/budgets", status_code=status.HTTP_201_CREATED)
async def upsert_budget(payload: BudgetPayload, user: dict = Depends(get_current_user)):
    now = datetime.now(timezone.utc).isoformat()
    category = payload.category.strip()
    with get_db() as conn:
        existing = conn.execute(
            "SELECT id FROM budgets WHERE user_id = ? AND category = ? AND month = ?",
            (user["id"], category, payload.month),
        ).fetchone()
        if existing:
            conn.execute(
                "UPDATE budgets SET limit_amount = ?, updated_at = ? WHERE id = ?",
                (payload.limit_amount, now, existing["id"]),
            )
        else:
            conn.execute(
                "INSERT INTO budgets (user_id, category, month, limit_amount, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)",
                (user["id"], category, payload.month, payload.limit_amount, now, now),
            )
        conn.commit()
        row = conn.execute(
            "SELECT * FROM budgets WHERE user_id = ? AND category = ? AND month = ?",
            (user["id"], category, payload.month),
        ).fetchone()

    await check_and_notify(user["id"], user["token"], payload.month, category)
    return dict(row)


@app.post("/budgets/evaluate")
async def evaluate_budgets(payload: EvaluatePayload, user: dict = Depends(get_current_user)):
    await check_and_notify(user["id"], user["token"], payload.month, payload.category)
    return {"status": "evaluated", "month": payload.month}


@app.delete("/budgets/{budget_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_budget(budget_id: int, user: dict = Depends(get_current_user)):
    with get_db() as conn:
        cur = conn.execute("DELETE FROM budgets WHERE id = ? AND user_id = ?", (budget_id, user["id"]))
        conn.commit()
    if cur.rowcount == 0:
        raise HTTPException(status_code=404, detail="Budget not found")
