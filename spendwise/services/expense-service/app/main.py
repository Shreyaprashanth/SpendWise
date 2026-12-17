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

logging.basicConfig(level=logging.INFO, format="%(asctime)s [expense-service] %(levelname)s %(message)s")
logger = logging.getLogger("expense-service")

DATABASE_PATH = os.getenv("DATABASE_PATH", "/data/expense_service.db")
JWT_SECRET = os.getenv("JWT_SECRET") or secrets.token_hex(32)
BUDGET_SERVICE_URL = os.getenv("BUDGET_SERVICE_URL", "http://budget-service:8005")
bearer_scheme = HTTPBearer()

app = FastAPI(title="SpendWise Expense Service", version="1.0.0")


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
            CREATE TABLE IF NOT EXISTS expenses (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                user_id INTEGER NOT NULL,
                amount REAL NOT NULL,
                category TEXT NOT NULL,
                date TEXT NOT NULL,
                description TEXT NOT NULL DEFAULT '',
                payment_method TEXT NOT NULL DEFAULT 'UPI',
                created_at TEXT NOT NULL,
                updated_at TEXT NOT NULL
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


class ExpensePayload(BaseModel):
    amount: float = Field(..., gt=0)
    category: str = Field(..., min_length=1, max_length=60)
    date: str = Field(..., pattern=r"^\d{4}-\d{2}-\d{2}$")
    description: str = Field(default="", max_length=240)
    payment_method: str = Field(default="UPI", max_length=40)


async def notify_budget_check(token: str, month: str, category: str) -> None:
    try:
        async with httpx.AsyncClient(timeout=3.0) as client:
            await client.post(
                f"{BUDGET_SERVICE_URL}/budgets/evaluate",
                json={"month": month, "category": category},
                headers={"Authorization": f"Bearer {token}"},
            )
    except Exception as exc:
        logger.warning("Budget evaluation skipped: %s", exc)


@app.get("/health")
def health():
    with get_db() as conn:
        conn.execute("SELECT 1")
    return {"service": "expense-service", "port": 8002, "status": "healthy"}


@app.get("/expenses")
def list_expenses(
    category: Optional[str] = Query(default=None),
    month: Optional[str] = Query(default=None),
    search: Optional[str] = Query(default=None),
    user: dict = Depends(get_current_user),
):
    sql = "SELECT * FROM expenses WHERE user_id = ?"
    params: list = [user["id"]]
    if category and category != "All":
        sql += " AND category = ?"
        params.append(category)
    if month:
        sql += " AND substr(date, 1, 7) = ?"
        params.append(month)
    if search:
        sql += " AND (description LIKE ? OR category LIKE ?)"
        params.extend([f"%{search}%", f"%{search}%"])
    sql += " ORDER BY date DESC, id DESC"
    with get_db() as conn:
        rows = conn.execute(sql, params).fetchall()
    return [dict(r) for r in rows]


@app.post("/expenses", status_code=status.HTTP_201_CREATED)
async def create_expense(payload: ExpensePayload, user: dict = Depends(get_current_user)):
    now = datetime.now(timezone.utc).isoformat()
    with get_db() as conn:
        cur = conn.execute(
            """
            INSERT INTO expenses (user_id, amount, category, date, description, payment_method, created_at, updated_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (
                user["id"],
                payload.amount,
                payload.category.strip(),
                payload.date,
                payload.description.strip(),
                payload.payment_method.strip(),
                now,
                now,
            ),
        )
        conn.commit()
        row = conn.execute("SELECT * FROM expenses WHERE id = ?", (cur.lastrowid,)).fetchone()
    await notify_budget_check(user["token"], payload.date[:7], payload.category.strip())
    logger.info("Created expense id=%s user_id=%s amount=%s", row["id"], user["id"], payload.amount)
    return dict(row)


@app.put("/expenses/{expense_id}")
async def update_expense(expense_id: int, payload: ExpensePayload, user: dict = Depends(get_current_user)):
    now = datetime.now(timezone.utc).isoformat()
    with get_db() as conn:
        existing = conn.execute(
            "SELECT id FROM expenses WHERE id = ? AND user_id = ?", (expense_id, user["id"])
        ).fetchone()
        if not existing:
            raise HTTPException(status_code=404, detail="Expense not found")
        conn.execute(
            """
            UPDATE expenses
            SET amount = ?, category = ?, date = ?, description = ?, payment_method = ?, updated_at = ?
            WHERE id = ? AND user_id = ?
            """,
            (
                payload.amount,
                payload.category.strip(),
                payload.date,
                payload.description.strip(),
                payload.payment_method.strip(),
                now,
                expense_id,
                user["id"],
            ),
        )
        conn.commit()
        row = conn.execute("SELECT * FROM expenses WHERE id = ?", (expense_id,)).fetchone()
    await notify_budget_check(user["token"], payload.date[:7], payload.category.strip())
    return dict(row)


@app.delete("/expenses/{expense_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_expense(expense_id: int, user: dict = Depends(get_current_user)):
    with get_db() as conn:
        cur = conn.execute("DELETE FROM expenses WHERE id = ? AND user_id = ?", (expense_id, user["id"]))
        conn.commit()
    if cur.rowcount == 0:
        raise HTTPException(status_code=404, detail="Expense not found")
