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

logging.basicConfig(level=logging.INFO, format="%(asctime)s [notification-service] %(levelname)s %(message)s")
logger = logging.getLogger("notification-service")

DATABASE_PATH = os.getenv("DATABASE_PATH", "/data/notification_service.db")
JWT_SECRET = os.getenv("JWT_SECRET") or secrets.token_hex(32)
bearer_scheme = HTTPBearer()

app = FastAPI(title="SpendWise Notification Service", version="1.0.0")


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
            CREATE TABLE IF NOT EXISTS notifications (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                user_id INTEGER NOT NULL,
                title TEXT NOT NULL,
                message TEXT NOT NULL,
                severity TEXT NOT NULL DEFAULT 'warning',
                category TEXT NOT NULL DEFAULT 'Budget',
                month TEXT NOT NULL DEFAULT '',
                is_read INTEGER NOT NULL DEFAULT 0,
                created_at TEXT NOT NULL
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


class NotificationPayload(BaseModel):
    title: str = Field(..., min_length=1, max_length=160)
    message: str = Field(..., min_length=1, max_length=400)
    severity: str = Field(default="warning", pattern=r"^(info|warning|critical)$")
    category: str = Field(default="Budget", max_length=60)
    month: str = Field(default="", max_length=10)


@app.get("/health")
def health():
    with get_db() as conn:
        conn.execute("SELECT 1")
    return {"service": "notification-service", "port": 8007, "status": "healthy"}


@app.get("/notifications")
def list_notifications(user: dict = Depends(get_current_user)):
    with get_db() as conn:
        rows = conn.execute(
            "SELECT * FROM notifications WHERE user_id = ? ORDER BY created_at DESC, id DESC", (user["id"],)
        ).fetchall()
    return [{**dict(r), "is_read": bool(r["is_read"])} for r in rows]


@app.post("/notifications", status_code=status.HTTP_201_CREATED)
def create_notification(payload: NotificationPayload, user: dict = Depends(get_current_user)):
    now = datetime.now(timezone.utc).isoformat()
    with get_db() as conn:
        existing = conn.execute(
            "SELECT id FROM notifications WHERE user_id = ? AND title = ? AND severity = ?",
            (user["id"], payload.title, payload.severity),
        ).fetchone()
        if existing:
            conn.execute(
                "UPDATE notifications SET message = ?, is_read = 0, created_at = ? WHERE id = ?",
                (payload.message, now, existing["id"]),
            )
            nid = existing["id"]
        else:
            cur = conn.execute(
                """
                INSERT INTO notifications (user_id, title, message, severity, category, month, is_read, created_at)
                VALUES (?, ?, ?, ?, ?, ?, 0, ?)
                """,
                (user["id"], payload.title, payload.message, payload.severity, payload.category, payload.month, now),
            )
            nid = cur.lastrowid
        conn.commit()
        row = conn.execute("SELECT * FROM notifications WHERE id = ?", (nid,)).fetchone()
    logger.info("Stored notification id=%s user_id=%s severity=%s", nid, user["id"], payload.severity)
    return {**dict(row), "is_read": bool(row["is_read"])}


@app.patch("/notifications/{notification_id}/read")
def mark_read(notification_id: int, user: dict = Depends(get_current_user)):
    with get_db() as conn:
        cur = conn.execute(
            "UPDATE notifications SET is_read = 1 WHERE id = ? AND user_id = ?", (notification_id, user["id"])
        )
        conn.commit()
    if cur.rowcount == 0:
        raise HTTPException(status_code=404, detail="Notification not found")
    return {"id": notification_id, "is_read": True}


@app.post("/notifications/read-all")
def mark_all_read(user: dict = Depends(get_current_user)):
    with get_db() as conn:
        conn.execute("UPDATE notifications SET is_read = 1 WHERE user_id = ?", (user["id"],))
        conn.commit()
    return {"status": "ok"}
