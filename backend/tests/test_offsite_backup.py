import sqlite3
import zipfile

import pytest

from backend.services.offsite_backup import (
    build_backup_archive,
    restore_backup_archive,
    validate_production_config,
)


def test_backup_restore_verifies_database_and_artifacts(tmp_path):
    database = tmp_path / "source.sqlite3"
    artifacts = tmp_path / "artifacts"
    artifacts.mkdir()
    (artifacts / "sample.dump").write_bytes(b"migration artifact")
    conn = sqlite3.connect(database)
    conn.execute("CREATE TABLE users (id TEXT PRIMARY KEY)")
    conn.execute("INSERT INTO users VALUES ('user-1')")
    conn.commit()
    conn.close()

    archive = tmp_path / "backup.zip"
    checksums = build_backup_archive(database, artifacts, archive)
    assert "database/fluxline.sqlite3" in checksums
    restored_db = restore_backup_archive(archive, tmp_path / "restored")
    conn = sqlite3.connect(restored_db)
    assert conn.execute("SELECT id FROM users").fetchone()[0] == "user-1"
    assert conn.execute("PRAGMA integrity_check").fetchone()[0] == "ok"
    conn.close()
    assert (tmp_path / "restored" / "artifacts" / "sample.dump").read_bytes() == b"migration artifact"


def test_restore_rejects_modified_backup(tmp_path):
    database = tmp_path / "db.sqlite3"
    sqlite3.connect(database).close()
    archive = tmp_path / "backup.zip"
    build_backup_archive(database, tmp_path / "missing", archive)
    corrupted = tmp_path / "corrupted.zip"
    with zipfile.ZipFile(archive) as source, zipfile.ZipFile(corrupted, "w") as output:
        for name in source.namelist():
            content = source.read(name)
            if name == "database/fluxline.sqlite3":
                content += b"tampered"
            output.writestr(name, content)
    with pytest.raises(ValueError, match="checksum"):
        restore_backup_archive(corrupted, tmp_path / "restored")


def test_production_requires_offsite_storage(monkeypatch):
    monkeypatch.setenv("ENVIRONMENT", "production")
    monkeypatch.delenv("BACKUP_S3_BUCKET", raising=False)
    monkeypatch.delenv("BACKUP_S3_REGION", raising=False)
    with pytest.raises(RuntimeError, match="BACKUP_S3_BUCKET"):
        validate_production_config()


def test_local_development_can_disable_s3(monkeypatch):
    monkeypatch.setenv("ENVIRONMENT", "development")
    monkeypatch.delenv("BACKUP_S3_BUCKET", raising=False)
    validate_production_config()
