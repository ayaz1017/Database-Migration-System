"""Create and export consistent SQLite and artifact snapshots to S3-compatible storage."""
from __future__ import annotations

import hashlib
import json
import os
import tempfile
import zipfile
import sqlite3
from datetime import datetime, timezone
from pathlib import Path


def configured() -> bool:
    return bool(os.getenv("BACKUP_S3_BUCKET"))


def validate_production_config() -> None:
    if os.getenv("ENVIRONMENT", "development").lower() not in {"production", "prod"}:
        return
    if not configured() or not os.getenv("BACKUP_S3_REGION"):
        raise RuntimeError("Production requires BACKUP_S3_BUCKET and BACKUP_S3_REGION for off-host backups")
    if os.getenv("BACKUP_S3_SSE", "AES256").upper() not in {"AES256", "AWS:KMS"}:
        raise RuntimeError("BACKUP_S3_SSE must be AES256 or aws:kms")
    try:
        interval = int(os.getenv("BACKUP_S3_INTERVAL_HOURS", "24"))
    except ValueError as exc:
        raise RuntimeError("BACKUP_S3_INTERVAL_HOURS must be an integer") from exc
    if not 1 <= interval <= 168:
        raise RuntimeError("BACKUP_S3_INTERVAL_HOURS must be between 1 and 168")


def build_backup_archive(database_path: str | Path, backup_dir: str | Path, archive: str | Path) -> dict:
    """Create a consistent archive, including local backup artifacts and checksums."""
    database_path, backup_dir, archive = Path(database_path), Path(backup_dir), Path(archive)
    archive.parent.mkdir(parents=True, exist_ok=True)
    snapshot = archive.parent / "fluxline.sqlite3"
    source, destination = sqlite3.connect(database_path), sqlite3.connect(snapshot)
    try:
        source.backup(destination)
    finally:
        destination.close()
        source.close()
    checksums: dict[str, str] = {}
    try:
        with zipfile.ZipFile(archive, "w", compression=zipfile.ZIP_DEFLATED) as bundle:
            db_name = "database/fluxline.sqlite3"
            bundle.write(snapshot, db_name)
            checksums[db_name] = hashlib.sha256(snapshot.read_bytes()).hexdigest()
            if backup_dir.exists():
                for path in backup_dir.rglob("*"):
                    if path.is_file() and not path.is_symlink():
                        archive_name = f"artifacts/{path.relative_to(backup_dir).as_posix()}"
                        bundle.write(path, archive_name)
                        digest = hashlib.sha256()
                        with path.open("rb") as handle:
                            for block in iter(lambda: handle.read(1024 * 1024), b""):
                                digest.update(block)
                        checksums[archive_name] = digest.hexdigest()
            bundle.writestr("manifest.json", json.dumps({"created_at": datetime.now(timezone.utc).isoformat(), "sha256": checksums}, indent=2))
    finally:
        snapshot.unlink(missing_ok=True)
    return checksums


def restore_backup_archive(archive: str | Path, destination: str | Path) -> Path:
    """Verify and extract a backup into a new directory without replacing a live DB."""
    archive, destination = Path(archive), Path(destination)
    with zipfile.ZipFile(archive) as bundle:
        names = bundle.namelist()
        if any(Path(name).is_absolute() or ".." in Path(name).parts for name in names):
            raise ValueError("Backup archive contains an unsafe path")
        manifest = json.loads(bundle.read("manifest.json"))
        for name, expected in manifest["sha256"].items():
            actual = hashlib.sha256(bundle.read(name)).hexdigest()
            if actual != expected:
                raise ValueError(f"Backup checksum verification failed for {name}")
        destination.mkdir(parents=True, exist_ok=False)
        bundle.extractall(destination)
    restored_db = destination / "database" / "fluxline.sqlite3"
    conn = sqlite3.connect(restored_db)
    try:
        result = conn.execute("PRAGMA integrity_check").fetchone()[0]
        if result != "ok":
            raise ValueError(f"Restored SQLite integrity check failed: {result}")
    finally:
        conn.close()
    return restored_db


def create_offsite_backup() -> str | None:
    """Build a manifest/checksummed archive, then upload it with server-side encryption."""
    if not configured():
        return None
    import boto3
    from backend.database.config import get_db_path

    bucket = os.environ["BACKUP_S3_BUCKET"]
    region = os.getenv("BACKUP_S3_REGION") or None
    endpoint = os.getenv("BACKUP_S3_ENDPOINT_URL") or None
    prefix = os.getenv("BACKUP_S3_PREFIX", "fluxline").strip("/")
    backup_dir = Path(os.getenv("BACKUP_DIR", "./data/backups"))
    backup_dir.mkdir(parents=True, exist_ok=True)
    stamp = datetime.now(timezone.utc).strftime("%Y%m%dT%H%M%SZ")
    db_path = get_db_path()

    with tempfile.TemporaryDirectory(prefix="fluxline-offsite-") as temp_name:
        archive = Path(temp_name) / "fluxline-backup.zip"
        build_backup_archive(db_path, backup_dir, archive)
        key = f"{prefix + '/' if prefix else ''}{stamp}/fluxline-backup.zip"
        sse = os.getenv("BACKUP_S3_SSE", "AES256").lower()
        options = {"ServerSideEncryption": "aws:kms" if sse == "aws:kms" else "AES256"}
        if options["ServerSideEncryption"] == "aws:kms" and os.getenv("BACKUP_S3_KMS_KEY_ID"):
            options["SSEKMSKeyId"] = os.environ["BACKUP_S3_KMS_KEY_ID"]
        client = boto3.client("s3", region_name=region, endpoint_url=endpoint)
        client.upload_file(str(archive), bucket, key, ExtraArgs=options)
        return f"s3://{bucket}/{key}"
