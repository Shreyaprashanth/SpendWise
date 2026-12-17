import logging
import os
import secrets
import sqlite3
from contextlib import contextmanager
from datetime import datetime, timezone

import jwt
from fastapi import Depends, FastAPI, HTTPException, status
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from pydantic import BaseModel, Field

logging.basicConfig(level=logging.INFO, format="%(asctime)s [savings-service] %(levelname)s %(message)s")
logger = logging.getLogger("savings-service")

DATABASE_PATH = os.getenv("DATABASE_PATH", "/data/savings_service.db")
JWT_SECRET = os.getenv("JWT_SECRET") or secrets.token_hex(32)
bearer_scheme = HTTPBearer()

app = FastAPI(title="SpendWise Savings Service", version="1.0.0")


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
            CREATE TABLE IF NOT EXISTS savings_goals (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                user_id INTEGER NOT NULL,
                title TEXT NOT NULL,
                target_amount REAL NOT NULL,
                current_amount REAL NOT NULL DEFAULT 0,
                target_date TEXT NOT NULL DEFAULT '',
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


class SavingsPayload(BaseModel):
    title: str = Field(..., min_length=1, max_length=120)
    target_amount: float = Field(..., gt=0)
    current_amount: float = Field(default=0, ge=0)
    target_date: str = Field(default="", max_length=20)


class ContributePayload(BaseModel):
    amount: float = Field(..., gt=0)


def serialize_goal(row: sqlite3.Row) -> dict:
    d = dict(row)
    target = float(d["target_amount"])
    pct = min(100.0, round((float(d["current_amount"]) / target) * 100, 1)) if target > 0 else 0.0
    d["completion_percent"] = pct
    return d


@app.get("/health")
def health():
    with get_db() as conn:
        conn.execute("SELECT 1")
    return {"service": "savings-service", "port": 8010, "status": "healthy"}


@app.get("/savings")
def list_goals(user: dict = Depends(get_current_user)):
    with get_db() as conn:
        rows = conn.execute(
            "SELECT * FROM savings_goals WHERE user_id = ? ORDER BY id DESC", (user["id"],)
        ).fetchall()
    return [serialize_goal(r) for r in rows]


@app.post("/savings", status_code=status.HTTP_201_CREATED)
def create_goal(payload: SavingsPayload, user: dict = Depends(get_current_user)):
    now = datetime.now(timezone.utc).isoformat()
    with get_db() as conn:
        cur = conn.execute(
            """
            INSERT INTO savings_goals (user_id, title, target_amount, current_amount, target_date, created_at, updated_at)
            VALUES (?, ?, ?, ?, ?, ?, ?)
            """,
            (user["id"], payload.title.strip(), payload.target_amount, payload.current_amount, payload.target_date, now, now),
        )
        conn.commit()
        row = conn.execute("SELECT * FROM savings_goals WHERE id = ?", (cur.lastrowid,)).fetchone()
    return serialize_goal(row)


@app.patch("/savings/{goal_id}/contribute")
def contribute(goal_id: int, payload: ContributePayload, user: dict = Depends(get_current_user)):
    now = datetime.now(timezone.utc).isoformat()
    with get_db() as conn:
        row = conn.execute(
            "SELECT * FROM savings_goals WHERE id = ? AND user_id = ?", (goal_id, user["id"])
        ).fetchone()
        if not row:
            raise HTTPException(status_code=404, detail="Savings goal not found")
        new_amt = float(row["current_amount"]) + payload.amount
        conn.execute(
            "UPDATE savings_goals SET current_amount = ?, updated_at = ? WHERE id = ?",
            (new_amt, now, goal_id),
        )
        conn.commit()
        updated = conn.execute("SELECT * FROM savings_goals WHERE id = ?", (goal_id,)).fetchone()
    return serialize_goal(updated)


@app.delete("/savings/{goal_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_goal(goal_id: int, user: dict = Depends(get_current_user)):
    with get_db() as conn:
        cur = conn.execute("DELETE FROM savings_goals WHERE id = ? AND user_id = ?", (goal_id, user["id"]))
        conn.commit()
    if cur.rowcount == 0:
        raise HTTPException(status_code=404, detail="Savings goal not found")
