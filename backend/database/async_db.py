import asyncio
import datetime
import logging
import os
import sqlite3
from typing import Any, List, Optional, Dict

from backend.database.config import get_db_path, get_sqlite_connection

logger = logging.getLogger(__name__)

DB_FILE = get_db_path()


class AsyncDB:
    """
    Lightweight, thread-safe asynchronous wrapper around SQLite.
    Configures WAL mode, NORMAL synchronous mode, and busy_timeout for
    higher concurrency and lower disk-sync latency.
    """

    def __init__(self, db_path: Optional[str] = None):
        self._db_path = db_path
        self._wal_initialized: set[str] = set()

    @property
    def db_path(self) -> str:
        return get_db_path(self._db_path)

    def _connect(self, row_factory: bool = False) -> sqlite3.Connection:
        conn = get_sqlite_connection(
            row_factory=row_factory,
            timeout=5.0,
            explicit_path=self._db_path,
        )
        conn.execute("PRAGMA cache_size=-8000")
        return conn

    async def execute(self, query: str, params: Optional[List[Any]] = None):
        """Execute a query (INSERT, UPDATE, DELETE) inside a thread."""
        def _exec():
            conn = self._connect()
            try:
                cursor = conn.cursor()
                cursor.execute(query, params or [])
                conn.commit()
                lastrowid = cursor.lastrowid
                rowcount = cursor.rowcount
                cursor.close()
                return lastrowid, rowcount
            finally:
                conn.close()

        return await asyncio.to_thread(_exec)

    async def fetchone(self, query: str, params: Optional[List[Any]] = None) -> Optional[Dict[str, Any]]:
        """Fetch a single row as a dictionary."""
        def _fetch():
            conn = self._connect(row_factory=True)
            try:
                cursor = conn.cursor()
                cursor.execute(query, params or [])
                row = cursor.fetchone()
                cursor.close()
                return dict(row) if row is not None else None
            finally:
                conn.close()

        return await asyncio.to_thread(_fetch)

    async def fetchall(self, query: str, params: Optional[List[Any]] = None) -> List[Dict[str, Any]]:
        """Fetch all rows as a list of dictionaries."""
        def _fetch_all():
            conn = self._connect(row_factory=True)
            try:
                cursor = conn.cursor()
                cursor.execute(query, params or [])
                rows = cursor.fetchall()
                cursor.close()
                return [dict(r) for r in rows]
            finally:
                conn.close()

        return await asyncio.to_thread(_fetch_all)


db = AsyncDB()


def log_security_audit(
    event_type: str,
    user_id: Optional[str] = None,
    org_id: Optional[str] = None,
    ip_address: Optional[str] = None,
    details: str = "",
):
    """Synchronous / fire-and-forget helper to log to security_audit_log."""
    conn = None
    try:
        conn = get_sqlite_connection(timeout=5.0)
        cursor = conn.cursor()
        cursor.execute(
            """
            INSERT INTO security_audit_log (timestamp, event_type, user_id, org_id, ip_address, details)
            VALUES (?, ?, ?, ?, ?, ?)
            """,
            (
                datetime.datetime.now(datetime.timezone.utc).isoformat(),
                event_type,
                user_id or "system",
                org_id or "default_org",
                ip_address or "127.0.0.1",
                details,
            ),
        )
        conn.commit()
    except Exception as exc:
        logger.debug("Failed to write security audit log: %s", exc)
    finally:
        if conn is not None:
            conn.close()


async def async_log_security_audit(
    event_type: str,
    user_id: Optional[str] = None,
    org_id: Optional[str] = None,
    ip_address: Optional[str] = None,
    details: str = "",
):
    """Async helper to log to security_audit_log."""
    await asyncio.to_thread(
        log_security_audit,
        event_type=event_type,
        user_id=user_id,
        org_id=org_id,
        ip_address=ip_address,
        details=details,
    )
