import calendar
import logging
import os
import secrets
import sqlite3
from contextlib import contextmanager
from datetime import date, datetime, timedelta, timezone

import httpx
import jwt
from fastapi import Depends, FastAPI, HTTPException, status
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from pydantic import BaseModel, Field

logging.basicConfig(level=logging.INFO, format="%(asctime)s [recurring-expense-service] %(levelname)s %(message)s")
logger = logging.getLogger("recurring-expense-service")

DATABASE_PATH = os.getenv("DATABASE_PATH", "/data/recurring_expense_service.db")
JWT_SECRET = os.getenv("JWT_SECRET") or secrets.token_hex(32)
EXPENSE_SERVICE_URL = os.getenv("EXPENSE_SERVICE_URL", "http://expense-service:8002")
bearer_scheme = HTTPBearer()

app = FastAPI(title="SpendWise Recurring Expense Service", version="1.0.0")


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
            CREATE TABLE IF NOT EXISTS recurring_expenses (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                user_id INTEGER NOT NULL,
                amount REAL NOT NULL,
                category TEXT NOT NULL,
                description TEXT NOT NULL,
                frequency TEXT NOT NULL,
                next_run_date TEXT NOT NULL,
                last_processed_date TEXT DEFAULT NULL,
                is_active INTEGER NOT NULL DEFAULT 1,
                created_at TEXT NOT NULL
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


def advance_date(date_str: str, frequency: str) -> str:
    d = date.fromisoformat(date_str)
    if frequency == "daily":
        return (d + timedelta(days=1)).isoformat()
    if frequency == "weekly":
        return (d + timedelta(days=7)).isoformat()
    next_month = d.month + 1
    next_year = d.year + (1 if next_month > 12 else 0)
    next_month = 1 if next_month > 12 else next_month
    last_day = calendar.monthrange(next_year, next_month)[1]
    return date(next_year, next_month, min(d.day, last_day)).isoformat()


class RecurringPayload(BaseModel):
    amount: float = Field(..., gt=0)
    category: str = Field(..., min_length=1, max_length=60)
    description: str = Field(..., min_length=1, max_length=200)
    frequency: str = Field(..., pattern=r"^(daily|weekly|monthly)$")
    next_run_date: str = Field(..., pattern=r"^\d{4}-\d{2}-\d{2}$")


@app.get("/health")
def health():
    with get_db() as conn:
        conn.execute("SELECT 1")
    return {"service": "recurring-expense-service", "port": 8009, "status": "healthy"}


@app.get("/recurring")
def list_recurring(user: dict = Depends(get_current_user)):
    with get_db() as conn:
        rows = conn.execute(
            "SELECT * FROM recurring_expenses WHERE user_id = ? ORDER BY next_run_date ASC, id DESC",
            (user["id"],),
        ).fetchall()
    return [{**dict(r), "is_active": bool(r["is_active"])} for r in rows]


@app.post("/recurring", status_code=status.HTTP_201_CREATED)
def create_recurring(payload: RecurringPayload, user: dict = Depends(get_current_user)):
    now = datetime.now(timezone.utc).isoformat()
    with get_db() as conn:
        cur = conn.execute(
            """
            INSERT INTO recurring_expenses (user_id, amount, category, description, frequency, next_run_date, is_active, created_at)
            VALUES (?, ?, ?, ?, ?, ?, 1, ?)
            """,
            (
                user["id"],
                payload.amount,
                payload.category.strip(),
                payload.description.strip(),
                payload.frequency,
                payload.next_run_date,
                now,
            ),
        )
        conn.commit()
        row = conn.execute("SELECT * FROM recurring_expenses WHERE id = ?", (cur.lastrowid,)).fetchone()
    return {**dict(row), "is_active": bool(row["is_active"])}


@app.post("/recurring/process")
async def process_due(user: dict = Depends(get_current_user)):
    today = datetime.now(timezone.utc).date().isoformat()
    with get_db() as conn:
        due = conn.execute(
            """
            SELECT * FROM recurring_expenses
            WHERE user_id = ? AND is_active = 1 AND next_run_date <= ?
              AND (last_processed_date IS NULL OR last_processed_date != ?)
            """,
            (user["id"], today, today),
        ).fetchall()

    processed_items = []
    async with httpx.AsyncClient(timeout=4.0) as client:
        for item in due:
            run_date = item["next_run_date"]
            resp = await client.post(
                f"{EXPENSE_SERVICE_URL}/expenses",
                json={
                    "amount": item["amount"],
                    "category": item["category"],
                    "date": run_date,
                    "description": f"{item['description']} [Recurring #{item['id']}]",
                    "payment_method": "Auto-Debit",
                },
                headers={"Authorization": f"Bearer {user['token']}"},
            )
            if resp.status_code in (200, 201):
                next_date = advance_date(run_date, item["frequency"])
                while next_date <= today:
                    next_date = advance_date(next_date, item["frequency"])
                with get_db() as conn:
                    conn.execute(
                        "UPDATE recurring_expenses SET next_run_date = ?, last_processed_date = ? WHERE id = ? AND user_id = ?",
                        (next_date, today, item["id"], user["id"]),
                    )
                    conn.commit()
                processed_items.append(
                    {"id": item["id"], "description": item["description"], "amount": item["amount"], "date": run_date}
                )

    return {"processed": len(processed_items), "items": processed_items}


@app.patch("/recurring/{item_id}/toggle")
def toggle_recurring(item_id: int, user: dict = Depends(get_current_user)):
    with get_db() as conn:
        row = conn.execute(
            "SELECT is_active FROM recurring_expenses WHERE id = ? AND user_id = ?", (item_id, user["id"])
        ).fetchone()
        if not row:
            raise HTTPException(status_code=404, detail="Recurring expense not found")
        next_state = 0 if row["is_active"] else 1
        conn.execute("UPDATE recurring_expenses SET is_active = ? WHERE id = ?", (next_state, item_id))
        conn.commit()
    return {"id": item_id, "is_active": bool(next_state)}


@app.delete("/recurring/{item_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_recurring(item_id: int, user: dict = Depends(get_current_user)):
    with get_db() as conn:
        cur = conn.execute(
            "DELETE FROM recurring_expenses WHERE id = ? AND user_id = ?", (item_id, user["id"])
        )
        conn.commit()
    if cur.rowcount == 0:
        raise HTTPException(status_code=404, detail="Recurring expense not found")
