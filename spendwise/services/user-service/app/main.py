import logging
import os
import secrets
import sqlite3
from contextlib import contextmanager
from datetime import datetime, timedelta, timezone
from typing import Optional

import httpx
import jwt
from fastapi import Depends, FastAPI, HTTPException, status
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from passlib.context import CryptContext
from pydantic import BaseModel, EmailStr, Field

logging.basicConfig(level=logging.INFO, format="%(asctime)s [user-service] %(levelname)s %(message)s")
logger = logging.getLogger("user-service")

DATABASE_PATH = os.getenv("DATABASE_PATH", "/data/user_service.db")
JWT_SECRET = os.getenv("JWT_SECRET") or secrets.token_hex(32)
JWT_ALGORITHM = "HS256"
CATEGORY_SERVICE_URL = os.getenv("CATEGORY_SERVICE_URL", "http://category-service:8004")

pwd_context = CryptContext(schemes=["bcrypt"], deprecated="auto")
bearer_scheme = HTTPBearer()

app = FastAPI(title="SpendWise User Service", version="1.0.0")


@contextmanager
def get_db():
    os.makedirs(os.path.dirname(DATABASE_PATH) or ".", exist_ok=True)
    conn = sqlite3.connect(DATABASE_PATH)
    conn.row_factory = sqlite3.Row
    try:
        yield conn
    finally:
        conn.close()


def init_db() -> None:
    with get_db() as conn:
        conn.execute(
            """
            CREATE TABLE IF NOT EXISTS users (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                name TEXT NOT NULL,
                email TEXT NOT NULL UNIQUE,
                password_hash TEXT NOT NULL,
                currency TEXT NOT NULL DEFAULT 'INR',
                monthly_income_goal REAL NOT NULL DEFAULT 0,
                created_at TEXT NOT NULL
            )
            """
        )
        conn.commit()


@app.on_event("startup")
def on_startup() -> None:
    init_db()
    logger.info("User service initialized with database at %s", DATABASE_PATH)


class RegisterRequest(BaseModel):
    name: str = Field(..., min_length=1, max_length=120)
    email: EmailStr
    password: str = Field(..., min_length=6, max_length=128)


class LoginRequest(BaseModel):
    email: EmailStr
    password: str = Field(..., min_length=1)


class UpdateProfileRequest(BaseModel):
    name: str = Field(..., min_length=1, max_length=120)
    monthly_income_goal: float = Field(default=0, ge=0)


def create_access_token(user_id: int, email: str, name: str) -> str:
    payload = {
        "sub": str(user_id),
        "email": email,
        "name": name,
        "exp": datetime.now(timezone.utc) + timedelta(hours=12),
    }
    return jwt.encode(payload, JWT_SECRET, algorithm=JWT_ALGORITHM)


def get_current_user(credentials: HTTPAuthorizationCredentials = Depends(bearer_scheme)) -> dict:
    try:
        payload = jwt.decode(credentials.credentials, JWT_SECRET, algorithms=[JWT_ALGORITHM])
        return {"id": int(payload["sub"]), "email": payload["email"], "name": payload.get("name", "")}
    except Exception:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Invalid or expired token")


@app.get("/health")
def health():
    with get_db() as conn:
        conn.execute("SELECT 1")
    return {"service": "user-service", "port": 8001, "status": "healthy"}


@app.post("/auth/register", status_code=status.HTTP_201_CREATED)
async def register(payload: RegisterRequest):
    email = payload.email.lower().strip()
    now = datetime.now(timezone.utc).isoformat()
    pw_hash = pwd_context.hash(payload.password)

    with get_db() as conn:
        existing = conn.execute("SELECT id FROM users WHERE email = ?", (email,)).fetchone()
        if existing:
            raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail="Email already registered")
        cur = conn.execute(
            """
            INSERT INTO users (name, email, password_hash, currency, monthly_income_goal, created_at)
            VALUES (?, ?, ?, 'INR', 0, ?)
            """,
            (payload.name.strip(), email, pw_hash, now),
        )
        conn.commit()
        user_id = cur.lastrowid

    token = create_access_token(user_id, email, payload.name.strip())
    # Best-effort default category provisioning in category-service
    try:
        async with httpx.AsyncClient(timeout=3.0) as client:
            await client.post(
                f"{CATEGORY_SERVICE_URL}/categories/seed",
                headers={"Authorization": f"Bearer {token}"},
            )
    except Exception as exc:
        logger.warning("Category seed deferred for user %s: %s", user_id, exc)

    logger.info("Registered user_id=%s email=%s", user_id, email)
    return {
        "access_token": token,
        "token_type": "bearer",
        "user": {
            "id": user_id,
            "name": payload.name.strip(),
            "email": email,
            "currency": "INR",
            "monthly_income_goal": 0,
        },
    }


@app.post("/auth/login")
def login(payload: LoginRequest):
    email = payload.email.lower().strip()
    with get_db() as conn:
        row = conn.execute(
            "SELECT id, name, email, password_hash, currency, monthly_income_goal FROM users WHERE email = ?",
            (email,),
        ).fetchone()

    if not row or not pwd_context.verify(payload.password, row["password_hash"]):
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Invalid email or password")

    token = create_access_token(row["id"], row["email"], row["name"])
    logger.info("User login user_id=%s", row["id"])
    return {
        "access_token": token,
        "token_type": "bearer",
        "user": {
            "id": row["id"],
            "name": row["name"],
            "email": row["email"],
            "currency": row["currency"],
            "monthly_income_goal": row["monthly_income_goal"],
        },
    }


@app.get("/users/me")
def get_profile(current_user: dict = Depends(get_current_user)):
    with get_db() as conn:
        row = conn.execute(
            "SELECT id, name, email, currency, monthly_income_goal, created_at FROM users WHERE id = ?",
            (current_user["id"],),
        ).fetchone()
    if not row:
        raise HTTPException(status_code=404, detail="User not found")
    return dict(row)


@app.put("/users/me")
def update_profile(payload: UpdateProfileRequest, current_user: dict = Depends(get_current_user)):
    with get_db() as conn:
        conn.execute(
            "UPDATE users SET name = ?, monthly_income_goal = ? WHERE id = ?",
            (payload.name.strip(), payload.monthly_income_goal, current_user["id"]),
        )
        conn.commit()
        row = conn.execute(
            "SELECT id, name, email, currency, monthly_income_goal, created_at FROM users WHERE id = ?",
            (current_user["id"],),
        ).fetchone()
    return dict(row)
