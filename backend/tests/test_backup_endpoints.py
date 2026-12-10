import os
import uuid
import pytest
from fastapi.testclient import TestClient

from backend.main import app, init_db
from backend.services.auth_service import create_access_token
from backend.database.config import get_sqlite_connection
from backend.services.auth_service import get_password_hash


@pytest.fixture
def auth_client(tmp_path, monkeypatch):
    db_file = str(tmp_path / "test_api_fluxline.db")
    monkeypatch.setenv("DB_PATH", db_file)
    monkeypatch.setenv("BACKUP_DIR", str(tmp_path / "backups"))
    init_db()

    org_id = "2517228a-aff0-4c0d-9a2c-8e326d00ca9c"
    conn = get_sqlite_connection()
    try:
        conn.execute("INSERT INTO organizations (id, name) VALUES (?, ?)", (org_id, "Backup Test Org"))
        conn.execute(
            "INSERT INTO users (id, org_id, email, hashed_password, role) VALUES (?, ?, ?, ?, ?)",
            ("default_admin", org_id, "backup-admin@test.invalid", get_password_hash("test-only-password"), "Admin"),
        )
        conn.commit()
    finally:
        conn.close()

    token = create_access_token(
        data={"sub": "default_admin", "id": "default_admin", "org_id": org_id, "role": "Admin"}
    )
    client = TestClient(app)
    client.headers = {"Authorization": f"Bearer {token}"}
    return client


def test_backup_and_restore_api_lifecycle(auth_client):
    # 1. Check initial storage stats
    resp = auth_client.get("/api/backups/storage")
    assert resp.status_code == 200
    storage_data = resp.json()
    assert "total_size_bytes" in storage_data
    assert "backup_count" in storage_data

    # 2. List backups (initially empty for this org)
    resp = auth_client.get("/api/backups")
    assert resp.status_code == 200
    assert resp.json()["total"] == 0

    # 3. Create a manual backup (returns immediately with status running)
    payload = {
        "db_config": {
            "db_type": "postgres",
            "host": "localhost",
            "port": 5432,
            "username": "postgres",
            "password": "pwd",
            "database": "my_db",
        },
        "notes": "Testing manual backup API",
        "backup_type": "manual",
    }
    resp = auth_client.post("/api/backups", json=payload)
    assert resp.status_code == 200
    create_data = resp.json()
    assert "backup_id" in create_data
    assert create_data["status"] == "running"
    backup_id = create_data["backup_id"]

    # 4. Get single backup details
    resp = auth_client.get(f"/api/backups/{backup_id}")
    assert resp.status_code == 200
    assert resp.json()["id"] == backup_id

    # 5. Delete backup without confirmation fails
    resp = auth_client.delete(f"/api/backups/{backup_id}")
    assert resp.status_code == 400

    # 6. Delete backup with confirmation succeeds
    resp = auth_client.delete(f"/api/backups/{backup_id}?confirm=true")
    assert resp.status_code == 200
    assert resp.json()["status"] == "deleted"

    # 7. List restores
    resp = auth_client.get("/api/restores")
    assert resp.status_code == 200
    assert isinstance(resp.json(), list)


def test_backup_grouping_filtering_download_and_direct_restore(auth_client, tmp_path, monkeypatch):
    import asyncio
    from unittest.mock import AsyncMock, patch
    from backend.database import db
    from backend.services.backup_runner import compute_sha256

    org_id = "2517228a-aff0-4c0d-9a2c-8e326d00ca9c"
    job_id = "mig_pair_001"
    job_dir = tmp_path / "backups" / job_id
    job_dir.mkdir(parents=True, exist_ok=True)

    pre_file = job_dir / "pre_mysql_20261208_010000.sql"
    pre_file.write_text("-- pre sql dump\nCREATE TABLE items (id INT);\n", encoding="utf-8")
    post_file = job_dir / "post_mssql_20261208_010100.sql"
    post_file.write_text("-- post sql dump\nCREATE TABLE [dbo].[items] (id INT);\n", encoding="utf-8")

    pre_sha = compute_sha256(pre_file)
    post_sha = compute_sha256(post_file)

    pre_id = str(uuid.uuid4())
    post_id = str(uuid.uuid4())

    async def _seed():
        await db.execute(
            """
            INSERT INTO backups (
                id, org_id, user_id, job_id, backup_type, stage, role, dialect,
                db_type, db_host, db_name, db_username, status, backup_path,
                backup_size_bytes, tables_count, rows_count, started_at, completed_at, checksum
            ) VALUES (?, ?, 'default_admin', ?, 'pre_migration', 'pre_migration', 'source', 'mysql',
                      'mysql', 'localhost', 'src_db', 'root', 'completed', ?, ?, 1, 5, '2026-12-08T01:00:00', '2026-12-08T01:00:02', ?)
            """,
            [pre_id, org_id, job_id, str(pre_file.resolve()), pre_file.stat().st_size, pre_sha],
        )
        await db.execute(
            """
            INSERT INTO backups (
                id, org_id, user_id, job_id, backup_type, stage, role, dialect,
                db_type, db_host, db_name, db_username, status, backup_path,
                backup_size_bytes, tables_count, rows_count, started_at, completed_at, checksum
            ) VALUES (?, ?, 'default_admin', ?, 'post_migration', 'post_migration', 'target', 'mssql',
                      'mssql', 'localhost', 'tgt_db', 'sa', 'completed', ?, ?, 1, 5, '2026-12-08T01:01:00', '2026-12-08T01:01:03', ?)
            """,
            [post_id, org_id, job_id, str(post_file.resolve()), post_file.stat().st_size, post_sha],
        )

    asyncio.run(_seed())

    # 1. Grouped listing
    resp = auth_client.get("/api/backups?group_by=job_id")
    assert resp.status_code == 200
    body = resp.json()
    assert body["total"] == 2
    assert len(body["groups"]) == 1
    grp = body["groups"][0]
    assert grp["job_id"] == job_id
    assert grp["direction"] == "MySQL -> MSSQL"
    assert grp["verified"] is True
    assert grp["pre_migration"]["id"] == pre_id
    assert grp["post_migration"]["id"] == post_id
    assert grp["pre_migration"]["sha256"] == pre_sha

    # 2. Filtering by stage and dialect
    pre_only = auth_client.get("/api/backups?stage=pre_migration&dialect=mysql").json()
    assert pre_only["total"] == 1
    assert pre_only["items"][0]["id"] == pre_id

    # 3. Download streaming attachment
    dl = auth_client.get(f"/api/backups/{pre_id}/download")
    assert dl.status_code == 200
    assert "pre_mysql_" in dl.headers.get("content-disposition", "")
    assert "CREATE TABLE items" in dl.text

    # 4. Direct POST /api/backups/{id}/restore
    with patch("backend.agents.restore_agent.RestoreAgent.restore_backup", new_callable=AsyncMock) as mock_restore:
        mock_restore.return_value = {"status": "completed"}
        rst = auth_client.post(f"/api/backups/{post_id}/restore", json={"drop_existing": True})
        assert rst.status_code == 200
        rst_data = rst.json()
        assert rst_data["backup_id"] == post_id
        assert rst_data["status"] == "running"
        assert rst_data["target_db_type"] == "mssql"
