import logging
import os
import secrets
import sqlite3
from contextlib import contextmanager
from datetime import datetime, timezone
from typing import Optional

import jwt
from fastapi import Depends, FastAPI, HTTPException, Query, status
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from pydantic import BaseModel, Field

logging.basicConfig(level=logging.INFO, format="%(asctime)s [income-service] %(levelname)s %(message)s")
logger = logging.getLogger("income-service")

DATABASE_PATH = os.getenv("DATABASE_PATH", "/data/income_service.db")
JWT_SECRET = os.getenv("JWT_SECRET") or secrets.token_hex(32)
bearer_scheme = HTTPBearer()

app = FastAPI(title="SpendWise Income Service", version="1.0.0")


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
            CREATE TABLE IF NOT EXISTS incomes (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                user_id INTEGER NOT NULL,
                amount REAL NOT NULL,
                source TEXT NOT NULL,
                date TEXT NOT NULL,
                description TEXT NOT NULL DEFAULT '',
                created_at TEXT NOT NULL,
                updated_at TEXT NOT NULL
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


class IncomePayload(BaseModel):
    amount: float = Field(..., gt=0)
    source: str = Field(..., min_length=1, max_length=100)
    date: str = Field(..., pattern=r"^\d{4}-\d{2}-\d{2}$")
    description: str = Field(default="", max_length=240)


@app.get("/health")
def health():
    with get_db() as conn:
        conn.execute("SELECT 1")
    return {"service": "income-service", "port": 8003, "status": "healthy"}


@app.get("/income")
def list_income(month: Optional[str] = Query(default=None), user: dict = Depends(get_current_user)):
    sql = "SELECT * FROM incomes WHERE user_id = ?"
    params: list = [user["id"]]
    if month:
        sql += " AND substr(date, 1, 7) = ?"
        params.append(month)
    sql += " ORDER BY date DESC, id DESC"
    with get_db() as conn:
        rows = conn.execute(sql, params).fetchall()
    return [dict(r) for r in rows]


@app.post("/income", status_code=status.HTTP_201_CREATED)
def create_income(payload: IncomePayload, user: dict = Depends(get_current_user)):
    now = datetime.now(timezone.utc).isoformat()
    with get_db() as conn:
        cur = conn.execute(
            """
            INSERT INTO incomes (user_id, amount, source, date, description, created_at, updated_at)
            VALUES (?, ?, ?, ?, ?, ?, ?)
            """,
            (user["id"], payload.amount, payload.source.strip(), payload.date, payload.description.strip(), now, now),
        )
        conn.commit()
        row = conn.execute("SELECT * FROM incomes WHERE id = ?", (cur.lastrowid,)).fetchone()
    logger.info("Created income id=%s user_id=%s amount=%s", row["id"], user["id"], payload.amount)
    return dict(row)


@app.put("/income/{income_id}")
def update_income(income_id: int, payload: IncomePayload, user: dict = Depends(get_current_user)):
    now = datetime.now(timezone.utc).isoformat()
    with get_db() as conn:
        existing = conn.execute("SELECT id FROM incomes WHERE id = ? AND user_id = ?", (income_id, user["id"])).fetchone()
        if not existing:
            raise HTTPException(status_code=404, detail="Income record not found")
        conn.execute(
            """
            UPDATE incomes SET amount = ?, source = ?, date = ?, description = ?, updated_at = ?
            WHERE id = ? AND user_id = ?
            """,
            (payload.amount, payload.source.strip(), payload.date, payload.description.strip(), now, income_id, user["id"]),
        )
        conn.commit()
        row = conn.execute("SELECT * FROM incomes WHERE id = ?", (income_id,)).fetchone()
    return dict(row)


@app.delete("/income/{income_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_income(income_id: int, user: dict = Depends(get_current_user)):
    with get_db() as conn:
        cur = conn.execute("DELETE FROM incomes WHERE id = ? AND user_id = ?", (income_id, user["id"]))
        conn.commit()
    if cur.rowcount == 0:
        raise HTTPException(status_code=404, detail="Income record not found")
