"""
Centralized SQLite configuration and path resolution for Fluxline.

Ensures every backend module, CLI entrypoint, Docker container, and test
resolves DB_PATH deterministically instead of depending on the process working
directory or import-time module constants.
"""

from __future__ import annotations

import os
from pathlib import Path
import sqlite3
from typing import Optional

from dotenv import load_dotenv

_DATABASE_DIR = Path(__file__).resolve().parent
_BACKEND_DIR = _DATABASE_DIR.parent
# Support both standard repo layout (<root>/backend/database/config.py)
# and flat container layout (/app/database/config.py).
PROJECT_ROOT = _BACKEND_DIR.parent if _BACKEND_DIR.name == "backend" else _BACKEND_DIR
DEFAULT_DB_PATH = PROJECT_ROOT / "data" / "fluxline.db"

_dotenv_loaded = False
_wal_initialized: set[str] = set()


def ensure_dotenv_loaded() -> None:
    """
    Load backend/.env and root .env once without clobbering explicit process
    environment variables (e.g., Docker Compose or pytest DB_PATH overrides).
    """
    global _dotenv_loaded
    if _dotenv_loaded:
        return
    _dotenv_loaded = True

    backend_env = _BACKEND_DIR / ".env"
    root_env = PROJECT_ROOT / ".env"

    if backend_env.is_file():
        load_dotenv(backend_env, override=False)
    if root_env != backend_env and root_env.is_file():
        load_dotenv(root_env, override=False)


def get_db_path(explicit_path: Optional[str] = None) -> str:
    """
    Resolve the SQLite database path dynamically.

    Precedence:
    1. Runtime `DB_PATH` environment variable (resolved relative to PROJECT_ROOT
       if relative, so changing CWD never creates a second database).
    2. `explicit_path` argument if passed.
    3. `<PROJECT_ROOT>/data/fluxline.db`.

    Automatically creates the parent directory if it does not exist.
    """
    ensure_dotenv_loaded()

    raw_path = os.environ.get("DB_PATH") or explicit_path
    if not raw_path or not raw_path.strip():
        resolved = DEFAULT_DB_PATH
    else:
        raw_path = raw_path.strip()
        if raw_path == ":memory:" or raw_path.startswith("file:"):
            return raw_path
        candidate = Path(raw_path)
        resolved = candidate if candidate.is_absolute() else (PROJECT_ROOT / candidate).resolve()

    resolved.parent.mkdir(parents=True, exist_ok=True)
    return str(resolved)


def get_sqlite_connection(
    row_factory: bool = False,
    timeout: float = 15.0,
    explicit_path: Optional[str] = None,
) -> sqlite3.Connection:
    """Open a configured SQLite connection against the canonical database path."""
    db_path = get_db_path(explicit_path=explicit_path)
    conn = sqlite3.connect(db_path, timeout=timeout)
    if row_factory:
        conn.row_factory = sqlite3.Row

    conn.execute("PRAGMA busy_timeout=5000")
    conn.execute("PRAGMA synchronous=NORMAL")
    if db_path != ":memory:" and db_path not in _wal_initialized:
        try:
            conn.execute("PRAGMA journal_mode=WAL")
            _wal_initialized.add(db_path)
        except sqlite3.OperationalError:
            # Non-fatal if another connection momentarily holds a lock.
            pass
    return conn
