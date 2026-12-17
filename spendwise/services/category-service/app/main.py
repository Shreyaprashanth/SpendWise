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

logging.basicConfig(level=logging.INFO, format="%(asctime)s [category-service] %(levelname)s %(message)s")
logger = logging.getLogger("category-service")

DATABASE_PATH = os.getenv("DATABASE_PATH", "/data/category_service.db")
JWT_SECRET = os.getenv("JWT_SECRET") or secrets.token_hex(32)
bearer_scheme = HTTPBearer()

DEFAULT_CATEGORIES = [
    ("Food", "#0f766e"),
    ("Travel", "#0369a1"),
    ("Shopping", "#7c3aed"),
    ("Bills", "#d97706"),
    ("Entertainment", "#db2777"),
]

app = FastAPI(title="SpendWise Category Service", version="1.0.0")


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
            CREATE TABLE IF NOT EXISTS categories (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                user_id INTEGER NOT NULL,
                name TEXT NOT NULL,
                color TEXT NOT NULL DEFAULT '#0f766e',
                is_default INTEGER NOT NULL DEFAULT 0,
                created_at TEXT NOT NULL,
                UNIQUE(user_id, name)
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


def ensure_defaults(user_id: int) -> None:
    now = datetime.now(timezone.utc).isoformat()
    with get_db() as conn:
        for name, color in DEFAULT_CATEGORIES:
            conn.execute(
                "INSERT OR IGNORE INTO categories (user_id, name, color, is_default, created_at) VALUES (?, ?, ?, 1, ?)",
                (user_id, name, color, now),
            )
        conn.commit()


class CategoryPayload(BaseModel):
    name: str = Field(..., min_length=1, max_length=60)
    color: str = Field(default="#0f766e", max_length=20)


@app.get("/health")
def health():
    with get_db() as conn:
        conn.execute("SELECT 1")
    return {"service": "category-service", "port": 8004, "status": "healthy"}


@app.post("/categories/seed", status_code=status.HTTP_201_CREATED)
def seed_categories(user: dict = Depends(get_current_user)):
    ensure_defaults(user["id"])
    return {"status": "seeded"}


@app.get("/categories")
def list_categories(user: dict = Depends(get_current_user)):
    with get_db() as conn:
        rows = conn.execute(
            "SELECT * FROM categories WHERE user_id = ? ORDER BY is_default DESC, name ASC", (user["id"],)
        ).fetchall()
    if not rows:
        ensure_defaults(user["id"])
        with get_db() as conn:
            rows = conn.execute(
                "SELECT * FROM categories WHERE user_id = ? ORDER BY is_default DESC, name ASC", (user["id"],)
            ).fetchall()
    return [dict(r) for r in rows]


@app.post("/categories", status_code=status.HTTP_201_CREATED)
def create_category(payload: CategoryPayload, user: dict = Depends(get_current_user)):
    now = datetime.now(timezone.utc).isoformat()
    with get_db() as conn:
        dup = conn.execute(
            "SELECT id FROM categories WHERE user_id = ? AND lower(name) = lower(?)",
            (user["id"], payload.name.strip()),
        ).fetchone()
        if dup:
            raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail="Category already exists")
        cur = conn.execute(
            "INSERT INTO categories (user_id, name, color, is_default, created_at) VALUES (?, ?, ?, 0, ?)",
            (user["id"], payload.name.strip(), payload.color.strip(), now),
        )
        conn.commit()
        row = conn.execute("SELECT * FROM categories WHERE id = ?", (cur.lastrowid,)).fetchone()
    return dict(row)


@app.put("/categories/{category_id}")
def update_category(category_id: int, payload: CategoryPayload, user: dict = Depends(get_current_user)):
    with get_db() as conn:
        existing = conn.execute(
            "SELECT id FROM categories WHERE id = ? AND user_id = ?", (category_id, user["id"])
        ).fetchone()
        if not existing:
            raise HTTPException(status_code=404, detail="Category not found")
        conn.execute(
            "UPDATE categories SET name = ?, color = ? WHERE id = ? AND user_id = ?",
            (payload.name.strip(), payload.color.strip(), category_id, user["id"]),
        )
        conn.commit()
        row = conn.execute("SELECT * FROM categories WHERE id = ?", (category_id,)).fetchone()
    return dict(row)


@app.delete("/categories/{category_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_category(category_id: int, user: dict = Depends(get_current_user)):
    with get_db() as conn:
        cur = conn.execute("DELETE FROM categories WHERE id = ? AND user_id = ?", (category_id, user["id"]))
        conn.commit()
    if cur.rowcount == 0:
        raise HTTPException(status_code=404, detail="Category not found")
