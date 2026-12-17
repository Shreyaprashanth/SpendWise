import csv
import io
import logging
import os
import secrets
import sqlite3
from contextlib import contextmanager
from datetime import datetime, timedelta, timezone
from typing import Optional

import httpx
import jwt
from fastapi import Depends, FastAPI, HTTPException, Query, Response, status
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer

logging.basicConfig(level=logging.INFO, format="%(asctime)s [report-service] %(levelname)s %(message)s")
logger = logging.getLogger("report-service")

DATABASE_PATH = os.getenv("DATABASE_PATH", "/data/report_service.db")
JWT_SECRET = os.getenv("JWT_SECRET") or secrets.token_hex(32)
EXPENSE_SERVICE_URL = os.getenv("EXPENSE_SERVICE_URL", "http://expense-service:8002")
INCOME_SERVICE_URL = os.getenv("INCOME_SERVICE_URL", "http://income-service:8003")
bearer_scheme = HTTPBearer()

app = FastAPI(title="SpendWise Report Service", version="1.0.0")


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
            CREATE TABLE IF NOT EXISTS report_logs (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                user_id INTEGER NOT NULL,
                period TEXT NOT NULL,
                format TEXT NOT NULL,
                start_date TEXT NOT NULL,
                end_date TEXT NOT NULL,
                record_count INTEGER NOT NULL,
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


def compute_range(period: str, start_date: Optional[str], end_date: Optional[str]) -> tuple[str, str]:
    today = datetime.now(timezone.utc).date()
    if start_date and end_date:
        return start_date, end_date
    if period == "daily":
        return today.isoformat(), today.isoformat()
    if period == "weekly":
        return (today - timedelta(days=6)).isoformat(), today.isoformat()
    return today.replace(day=1).isoformat(), today.isoformat()


async def fetch_records(token: str, start_d: str, end_d: str) -> tuple[list[dict], list[dict]]:
    async with httpx.AsyncClient(timeout=4.0) as client:
        exp_resp = await client.get(f"{EXPENSE_SERVICE_URL}/expenses", headers={"Authorization": f"Bearer {token}"})
        inc_resp = await client.get(f"{INCOME_SERVICE_URL}/income", headers={"Authorization": f"Bearer {token}"})
    expenses = [e for e in (exp_resp.json() if exp_resp.status_code == 200 else []) if start_d <= e["date"] <= end_d]
    incomes = [i for i in (inc_resp.json() if inc_resp.status_code == 200 else []) if start_d <= i["date"] <= end_d]
    return expenses, incomes


def safe_csv_val(val) -> str:
    s = str(val if val is not None else "")
    if s.startswith(("=", "+", "-", "@")):
        return f"'{s}"
    return s


@app.get("/health")
def health():
    with get_db() as conn:
        conn.execute("SELECT 1")
    return {"service": "report-service", "port": 8008, "status": "healthy"}


@app.get("/reports")
async def generate_report(
    period: str = Query(default="monthly", pattern=r"^(daily|weekly|monthly)$"),
    start_date: Optional[str] = Query(default=None),
    end_date: Optional[str] = Query(default=None),
    user: dict = Depends(get_current_user),
):
    s_date, e_date = compute_range(period, start_date, end_date)
    expenses, incomes = await fetch_records(user["token"], s_date, e_date)
    total_inc = sum(float(i["amount"]) for i in incomes)
    total_exp = sum(float(e["amount"]) for e in expenses)

    with get_db() as conn:
        conn.execute(
            """
            INSERT INTO report_logs (user_id, period, format, start_date, end_date, record_count, generated_at)
            VALUES (?, ?, 'json', ?, ?, ?, ?)
            """,
            (user["id"], period, s_date, e_date, len(expenses) + len(incomes), datetime.now(timezone.utc).isoformat()),
        )
        conn.commit()

    return {
        "period": period,
        "start_date": s_date,
        "end_date": e_date,
        "total_income": total_inc,
        "total_expenses": total_exp,
        "net_savings": total_inc - total_exp,
        "expenses": expenses,
        "incomes": incomes,
    }


@app.get("/reports/export")
async def export_csv(
    period: str = Query(default="monthly", pattern=r"^(daily|weekly|monthly)$"),
    start_date: Optional[str] = Query(default=None),
    end_date: Optional[str] = Query(default=None),
    user: dict = Depends(get_current_user),
):
    s_date, e_date = compute_range(period, start_date, end_date)
    expenses, incomes = await fetch_records(user["token"], s_date, e_date)

    rows = [
        [e["date"], "Expense", e["category"], e.get("description", ""), e.get("payment_method", "UPI"), e["amount"]]
        for e in expenses
    ] + [
        [i["date"], "Income", i["source"], i.get("description", ""), "Credit", i["amount"]]
        for i in incomes
    ]
    rows.sort(key=lambda r: r[0], reverse=True)

    output = io.StringIO()
    writer = csv.writer(output)
    writer.writerow(["Date", "Type", "Category / Source", "Description", "Method", "Amount (INR)"])
    for r in rows:
        writer.writerow([safe_csv_val(v) for v in r])

    with get_db() as conn:
        conn.execute(
            """
            INSERT INTO report_logs (user_id, period, format, start_date, end_date, record_count, generated_at)
            VALUES (?, ?, 'csv', ?, ?, ?, ?)
            """,
            (user["id"], period, s_date, e_date, len(rows), datetime.now(timezone.utc).isoformat()),
        )
        conn.commit()

    return Response(
        content=output.getvalue(),
        media_type="text/csv; charset=utf-8",
        headers={"Content-Disposition": f'attachment; filename="spendwise-{period}-report.csv"'},
    )
