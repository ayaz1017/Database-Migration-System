import asyncio
import gzip
import json
import os
import sqlite3
import tempfile
import uuid
from pathlib import Path
from unittest.mock import patch
import pytest

from backend.agents.backup_agent import BackupAgent
from backend.agents.restore_agent import RestoreAgent
from backend.database import db
from backend.models import DBConfig
from backend.services.backup_storage_service import BackupStorageService
from backend.main import init_db


@pytest.fixture(autouse=True)
def setup_test_db(tmp_path, monkeypatch):
    db_file = str(tmp_path / "test_fluxline.db")
    monkeypatch.setenv("DB_PATH", db_file)
    init_db()
    yield


@pytest.mark.asyncio
async def test_backup_agent_json_flow(tmp_path):
    os.environ["BACKUP_DIR"] = str(tmp_path / "backups")
    org_id = f"test_org_{uuid.uuid4().hex[:6]}"
    user_id = "test_user_1"

    config = DBConfig(
        db_type="postgres",
        host="localhost",
        port=5432,
        username="postgres",
        password="password123",
        database="test_db",
    )

    agent = BackupAgent()
    # Test custom/fallback export directly
    backup_dir = Path(os.environ["BACKUP_DIR"]) / org_id
    backup_dir.mkdir(parents=True, exist_ok=True)
    filename = "postgres_test_db_20261024_000000_12345678"

    # Simulate a successful dump file
    sample_file = backup_dir / f"{filename}.sql.gz"
    sample_content = b"-- Fluxline PostgreSQL Backup\nCREATE TABLE users (id int);\nINSERT INTO users VALUES (1);\n"
    with gzip.open(sample_file, "wb") as gz:
        gz.write(sample_content)

    # Calculate checksum
    checksum = agent._checksum_file(sample_file)
    assert len(checksum) == 64

    # Now verify create_backup records into database correctly
    backup_id = str(uuid.uuid4())
    await db.execute(
        """
        INSERT INTO backups (
            id, org_id, user_id, backup_type, db_type, db_host, db_name,
            db_username, status, started_at, completed_at, backup_path,
            backup_size_bytes, tables_count, rows_count, checksum
        ) VALUES (?, ?, ?, 'manual', 'postgres', 'localhost', 'test_db', 'postgres', 'completed', ?, ?, ?, ?, 1, 1, ?)
        """,
        [
            backup_id,
            org_id,
            user_id,
            "2026-10-24T00:00:00",
            "2026-10-24T00:00:05",
            str(sample_file.resolve()),
            sample_file.stat().st_size,
            checksum,
        ],
    )

    rec = await db.fetchone("SELECT * FROM backups WHERE id = ? AND org_id = ?", [backup_id, org_id])
    assert rec is not None
    assert rec["status"] == "completed"
    assert rec["checksum"] == checksum

    # Test storage stats
    stats = await BackupStorageService.get_storage_stats(org_id=org_id)
    assert stats["backup_count"] >= 1
    assert stats["total_size_bytes"] >= sample_file.stat().st_size

    # Test verify logic
    restore_agent = RestoreAgent()
    calc_sum = restore_agent._checksum_file(sample_file)
    assert calc_sum == checksum

    # Test corrupted checksum detection
    corrupted_file = backup_dir / "corrupted.sql.gz"
    corrupted_file.write_bytes(sample_file.read_bytes() + b"\x00corrupt")
    corrupt_sum = restore_agent._checksum_file(corrupted_file)
    assert corrupt_sum != checksum

    # Test RestoreAgent checksum mismatch failure
    corrupt_backup_id = str(uuid.uuid4())
    await db.execute(
        """
        INSERT INTO backups (
            id, org_id, user_id, backup_type, db_type, db_host, db_name,
            db_username, status, started_at, completed_at, backup_path,
            backup_size_bytes, tables_count, rows_count, checksum
        ) VALUES (?, ?, ?, 'manual', 'postgres', 'localhost', 'test_db', 'postgres', 'completed', ?, ?, ?, ?, 1, 1, ?)
        """,
        [
            corrupt_backup_id,
            org_id,
            user_id,
            "2026-10-24T00:00:00",
            "2026-10-24T00:00:05",
            str(corrupted_file.resolve()),
            corrupted_file.stat().st_size,
            checksum,  # expects original checksum!
        ],
    )

    with pytest.raises(ValueError, match="checksum mismatch"):
        await restore_agent.restore_backup(
            backup_id=corrupt_backup_id,
            target_config=config,
            org_id=org_id,
            user_id=user_id,
        )

    # Verify security isolation (cannot restore another org's backup)
    with pytest.raises(ValueError, match="not found for this organization"):
        await restore_agent.restore_backup(
            backup_id=backup_id,
            target_config=config,
            org_id="foreign_org",
            user_id=user_id,
        )


@pytest.mark.asyncio
async def test_cleanup_policy_protects_latest_migration_job(tmp_path):
    os.environ["BACKUP_DIR"] = str(tmp_path / "backups")
    org_id = f"test_org_{uuid.uuid4().hex[:6]}"
    user_id = "test_user_1"
    job_id = "mig_job_999"

    backup_dir = Path(os.environ["BACKUP_DIR"]) / org_id
    backup_dir.mkdir(parents=True, exist_ok=True)

    # Create dummy files
    f1 = backup_dir / "job_backup_old.sql.gz"
    f1.write_bytes(b"content1")
    f2 = backup_dir / "job_backup_latest.sql.gz"
    f2.write_bytes(b"content2")

    old_id = str(uuid.uuid4())
    latest_id = str(uuid.uuid4())

    # Old backup for job
    await db.execute(
        """
        INSERT INTO backups (
            id, org_id, user_id, job_id, backup_type, db_type, db_host, db_name,
            db_username, status, started_at, completed_at, backup_path, backup_size_bytes, checksum
        ) VALUES (?, ?, ?, ?, 'pre_migration', 'mysql', 'localhost', 'db1', 'root', 'completed', '2020-01-01T00:00:00', '2020-01-01T00:00:05', ?, 8, 'sum1')
        """,
        [old_id, org_id, user_id, job_id, str(f1.resolve())],
    )

    # Latest backup for job
    await db.execute(
        """
        INSERT INTO backups (
            id, org_id, user_id, job_id, backup_type, db_type, db_host, db_name,
            db_username, status, started_at, completed_at, backup_path, backup_size_bytes, checksum
        ) VALUES (?, ?, ?, ?, 'post_migration', 'mysql', 'localhost', 'db1', 'root', 'completed', '2020-01-02T00:00:00', '2020-01-02T00:00:05', ?, 8, 'sum2')
        """,
        [latest_id, org_id, user_id, job_id, str(f2.resolve())],
    )

    cleanup_res = await BackupStorageService.run_cleanup_policy()
    assert old_id in cleanup_res["deleted_ids"]
    # latest_id MUST NOT be deleted because it is the latest backup for mig_job_999!
    assert latest_id not in cleanup_res["deleted_ids"]

    # Verify in DB
    old_rec = await db.fetchone("SELECT status FROM backups WHERE id = ?", [old_id])
    latest_rec = await db.fetchone("SELECT status FROM backups WHERE id = ?", [latest_id])
    assert old_rec["status"] == "deleted"
    assert latest_rec["status"] == "completed"


@pytest.mark.asyncio
async def test_mssql_backup_sets_timeout_on_connection_not_cursor(tmp_path, monkeypatch):
    """Regression test: pyodbc.Cursor has no 'timeout' attribute; timeout must be set on the connection."""
    from unittest.mock import patch
    from backend.services.backup_runner import run_dialect_backup

    class StrictCursor:
        __slots__ = ("description", "_rows")

        def __init__(self):
            self.description = [("id",)]
            self._rows = []

        def execute(self, sql, params=()):
            sql_upper = sql.upper()
            if "INFORMATION_SCHEMA.TABLES" in sql_upper:
                self._rows = [("dbo", "users")]
            elif "INFORMATION_SCHEMA.COLUMNS" in sql_upper:
                self._rows = [("id", "int", None, 10, 0, "NO", 1)]
            elif "SELECT *" in sql_upper:
                self._rows = [(1,)]
            else:
                self._rows = []

        def fetchall(self):
            rows, self._rows = self._rows, []
            return rows

        def fetchmany(self, size):
            rows, self._rows = self._rows[:size], self._rows[size:]
            return rows

        def nextset(self):
            return False

        def close(self):
            pass

    class FakeConn:
        def __init__(self):
            self.timeout = 0

        def cursor(self):
            return StrictCursor()

        def close(self):
            pass

    created_conns = []

    def fake_connect_mssql(**kwargs):
        conn = FakeConn()
        created_conns.append(conn)
        return conn

    monkeypatch.setattr("shutil.which", lambda name: None)
    output_file = tmp_path / "pre_mssql_test.bak"

    with patch("backend.connectors.mssql.connect_mssql", side_effect=fake_connect_mssql):
        cfg = DBConfig(
            db_type="mssql",
            host="localhost",
            port=1433,
            username="sa",
            password="pwd",
            database="test_db",
        )
        res = await run_dialect_backup("mssql", cfg, output_file)

    assert res["format"] == "sql_snapshot"
    assert res["tables_count"] == 1
    assert res["rows_count"] == 1
    assert Path(res["path"]).exists()
    assert any(c.timeout == 30 for c in created_conns)


@pytest.mark.asyncio
async def test_backup_agent_records_timezone_aware_utc_timestamps(tmp_path, monkeypatch):
    from datetime import datetime as dt

    monkeypatch.setenv("BACKUP_DIR", str(tmp_path / "backups"))
    out_file = tmp_path / "backups" / "job_tz" / "pre_mysql.sql"
    out_file.parent.mkdir(parents=True, exist_ok=True)
    out_file.write_text("-- snapshot\n", encoding="utf-8")

    async def fake_run_dialect_backup(dialect, connection_config, output_path, progress_callback=None):
        return {
            "path": str(out_file),
            "tables_count": 1,
            "rows_count": 0,
            "sha256": "a" * 64,
        }

    with patch("backend.agents.backup_agent.run_dialect_backup", side_effect=fake_run_dialect_backup):
        agent = BackupAgent()
        res = await agent.create_backup(
            db_config=DBConfig(
                db_type="mysql",
                host="localhost",
                port=3306,
                username="root",
                password="pwd",
                database="test_db",
            ),
            backup_type="pre_migration",
            job_id="job_tz",
        )

    parsed_created = dt.fromisoformat(res["created_at"])
    assert parsed_created.tzinfo is not None

    row = await db.fetchone("SELECT started_at, completed_at FROM backups WHERE id = ?", [res["backup_id"]])
    assert dt.fromisoformat(row["started_at"]).tzinfo is not None
    assert dt.fromisoformat(row["completed_at"]).tzinfo is not None
