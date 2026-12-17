import asyncio
import logging
import os
import secrets
import shutil
import sqlite3
from contextlib import contextmanager
from datetime import datetime, timezone
from pathlib import Path

import jwt
from fastapi import Depends, FastAPI, HTTPException, status
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from pydantic import BaseModel

logging.basicConfig(level=logging.INFO, format="%(asctime)s [backup-service] %(levelname)s %(message)s")
logger = logging.getLogger("backup-service")

DATABASE_PATH = os.getenv("DATABASE_PATH", "/data/backup_service.db")
BACKUP_SOURCE_DIR = Path(os.getenv("BACKUP_SOURCE_DIR", "/shared-data")).resolve()
BACKUP_TARGET_DIR = Path(os.getenv("BACKUP_TARGET_DIR", "/backups")).resolve()
BACKUP_INTERVAL_MINUTES = int(os.getenv("BACKUP_INTERVAL_MINUTES", "60"))
JWT_SECRET = os.getenv("JWT_SECRET") or secrets.token_hex(32)
bearer_scheme = HTTPBearer()

app = FastAPI(title="SpendWise Backup Service", version="1.0.0")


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
    os.makedirs(BACKUP_TARGET_DIR, exist_ok=True)
    with get_db() as conn:
        conn.execute(
            """
            CREATE TABLE IF NOT EXISTS backup_records (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                backup_name TEXT NOT NULL,
                backup_path TEXT NOT NULL,
                services_count INTEGER NOT NULL,
                total_size_bytes INTEGER NOT NULL,
                trigger_type TEXT NOT NULL DEFAULT 'manual',
                status TEXT NOT NULL DEFAULT 'completed',
                created_at TEXT NOT NULL
            )
            """
        )
        conn.commit()


def execute_backup(trigger_type: str = "manual") -> dict:
    stamp = datetime.now(timezone.utc).strftime("%Y-%m-%dT%H-%M-%SZ")
    backup_name = f"spendwise-backup-{stamp}"
    dest_dir = (BACKUP_TARGET_DIR / backup_name).resolve()
    if not str(dest_dir).startswith(str(BACKUP_TARGET_DIR) + os.sep):
        raise ValueError("Unsafe backup directory path")
    dest_dir.mkdir(parents=True, exist_ok=True)

    count = 0
    total_bytes = 0

    for root_dir in [BACKUP_SOURCE_DIR, Path(DATABASE_PATH).resolve().parent]:
        if not root_dir.exists():
            continue
        for db_file in root_dir.rglob("*.db"):
            if db_file.is_file():
                target_file = (dest_dir / db_file.name).resolve()
                if not str(target_file).startswith(str(dest_dir) + os.sep):
                    continue
                shutil.copy2(db_file, target_file)
                total_bytes += target_file.stat().st_size
                count += 1

    created_at = datetime.now(timezone.utc).isoformat()
    with get_db() as conn:
        cur = conn.execute(
            """
            INSERT INTO backup_records (backup_name, backup_path, services_count, total_size_bytes, trigger_type, status, created_at)
            VALUES (?, ?, ?, ?, ?, 'completed', ?)
            """,
            (backup_name, backup_name, count, total_bytes, trigger_type, created_at),
        )
        conn.commit()
        row = conn.execute("SELECT * FROM backup_records WHERE id = ?", (cur.lastrowid,)).fetchone()
    logger.info("Backup completed name=%s files=%s bytes=%s trigger=%s", backup_name, count, total_bytes, trigger_type)
    return dict(row)


async def scheduled_backup_loop():
    while True:
        await asyncio.sleep(max(60, BACKUP_INTERVAL_MINUTES * 60))
        try:
            execute_backup("scheduled")
        except Exception as exc:
            logger.error("Scheduled backup failed: %s", exc)


@app.on_event("startup")
async def on_startup():
    init_db()
    asyncio.create_task(scheduled_backup_loop())


def get_current_user(credentials: HTTPAuthorizationCredentials = Depends(bearer_scheme)) -> dict:
    try:
        payload = jwt.decode(credentials.credentials, JWT_SECRET, algorithms=["HS256"])
        return {"id": int(payload["sub"])}
    except Exception:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Invalid or expired token")


class BackupTriggerPayload(BaseModel):
    trigger_type: str = "manual"


@app.get("/health")
def health():
    with get_db() as conn:
        conn.execute("SELECT 1")
    return {"service": "backup-service", "port": 8011, "status": "healthy"}


@app.get("/backups")
def list_backups(user: dict = Depends(get_current_user)):
    with get_db() as conn:
        rows = conn.execute("SELECT * FROM backup_records ORDER BY id DESC LIMIT 50").fetchall()
    return {
        "backup_interval_minutes": BACKUP_INTERVAL_MINUTES,
        "backup_directory": str(BACKUP_TARGET_DIR),
        "records": [dict(r) for r in rows],
    }


@app.post("/backups/run", status_code=status.HTTP_201_CREATED)
def run_backup(payload: BackupTriggerPayload, user: dict = Depends(get_current_user)):
    trigger = "scheduled" if payload.trigger_type == "scheduled" else "manual"
    return execute_backup(trigger)


@app.get("/backups/{backup_id}/files")
def list_backup_files(backup_id: int, user: dict = Depends(get_current_user)):
    with get_db() as conn:
        rec = conn.execute("SELECT backup_path FROM backup_records WHERE id = ?", (backup_id,)).fetchone()
    if not rec:
        raise HTTPException(status_code=404, detail="Backup record not found")
    folder = (BACKUP_TARGET_DIR / rec["backup_path"]).resolve()
    if not str(folder).startswith(str(BACKUP_TARGET_DIR) + os.sep) or not folder.exists():
        return {"files": []}
    files = [{"name": f.name, "size_bytes": f.stat().st_size} for f in folder.iterdir() if f.is_file()]
    return {"files": files}
