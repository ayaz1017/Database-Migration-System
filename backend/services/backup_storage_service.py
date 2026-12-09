import asyncio
import os
from datetime import datetime as dt, timedelta
from pathlib import Path
from typing import Any, Dict, Optional

from backend.database import db, async_log_security_audit

BACKUP_DIR = os.getenv("BACKUP_DIR", "./data/backups")
BACKUP_RETENTION_DAYS = int(os.getenv("BACKUP_RETENTION_DAYS", "30"))
BACKUP_MAX_STORAGE_GB = float(os.getenv("BACKUP_MAX_STORAGE_GB", "50.0"))


class BackupStorageService:
    """Manages backup storage statistics and retention/cleanup policies."""

    @staticmethod
    async def get_storage_stats(org_id: Optional[str] = None) -> Dict[str, Any]:
        """
        Returns storage statistics:
        {
          total_size_bytes: int,
          backup_count: int,
          oldest_backup: str,
          largest_backup: {id, size, db_name}
        }
        """
        where_clause = "WHERE status != 'deleted'"
        params = []
        if org_id:
            where_clause += " AND org_id = ?"
            params.append(org_id)

        rows = await db.fetchall(
            f"""
            SELECT id, db_name, backup_size_bytes, started_at, backup_path, status
            FROM backups
            {where_clause}
            ORDER BY started_at ASC
            """,
            params,
        )

        total_size = 0
        valid_count = 0
        oldest_backup = None
        largest_backup = None
        max_size = -1

        for r in rows:
            size = r.get("backup_size_bytes") or 0
            # If size wasn't recorded, check file directly
            if size == 0 and r.get("backup_path"):
                p = Path(r["backup_path"])
                if p.exists():
                    size = p.stat().st_size

            total_size += size
            valid_count += 1

            if oldest_backup is None and r.get("started_at"):
                oldest_backup = r["started_at"]

            if size > max_size:
                max_size = size
                largest_backup = {
                    "id": r["id"],
                    "size": size,
                    "db_name": r.get("db_name", "unknown"),
                }

        return {
            "total_size_bytes": total_size,
            "backup_count": valid_count,
            "oldest_backup": oldest_backup,
            "largest_backup": largest_backup,
        }

    @staticmethod
    async def run_cleanup_policy() -> Dict[str, Any]:
        """
        Executes automatic backup cleanup:
        1. Deletes backups older than BACKUP_RETENTION_DAYS days.
        2. If total storage exceeds BACKUP_MAX_STORAGE_GB, deletes oldest backups.
        Rule: NEVER delete the last backup for any migration job.
        """
        cutoff = (dt.utcnow() - timedelta(days=BACKUP_RETENTION_DAYS)).isoformat()
        max_storage_bytes = int(BACKUP_MAX_STORAGE_GB * 1024 * 1024 * 1024)

        # Retrieve all active backups
        all_backups = await db.fetchall(
            """
            SELECT id, org_id, user_id, job_id, backup_path, backup_size_bytes, started_at
            FROM backups
            WHERE status != 'deleted'
            ORDER BY started_at ASC
            """
        )

        # Precompute which backups are the latest for each migration job
        latest_job_backups = set()
        for b in all_backups:
            job_id = b.get("job_id")
            if job_id:
                latest = await db.fetchone(
                    """
                    SELECT id FROM backups 
                    WHERE job_id = ? AND status = 'completed'
                    ORDER BY started_at DESC LIMIT 1
                    """,
                    [job_id],
                )
                if latest:
                    latest_job_backups.add(latest["id"])

        deleted_ids = []
        bytes_freed = 0

        # Phase 1: Retention Expiration
        for b in all_backups:
            b_id = b["id"]
            if b_id in latest_job_backups:
                # Protected: last backup for this migration job
                continue

            if b.get("started_at") and b["started_at"] < cutoff:
                # Expired
                freed = BackupStorageService._delete_file_safely(b.get("backup_path"))
                bytes_freed += freed
                deleted_ids.append(b_id)
                await db.execute("UPDATE backups SET status = 'deleted' WHERE id = ?", [b_id])

        # Phase 2: Storage Quota Enforcement
        current_stats = await BackupStorageService.get_storage_stats()
        current_size = current_stats["total_size_bytes"]

        if current_size > max_storage_bytes:
            remaining = await db.fetchall(
                """
                SELECT id, org_id, job_id, backup_path, backup_size_bytes, started_at
                FROM backups
                WHERE status != 'deleted'
                ORDER BY started_at ASC
                """
            )
            for b in remaining:
                if current_size <= max_storage_bytes:
                    break
                b_id = b["id"]
                if b_id in latest_job_backups:
                    continue

                freed = BackupStorageService._delete_file_safely(b.get("backup_path"))
                bytes_freed += freed
                current_size -= freed
                deleted_ids.append(b_id)
                await db.execute("UPDATE backups SET status = 'deleted' WHERE id = ?", [b_id])

        if deleted_ids:
            await async_log_security_audit(
                event_type="backup_cleanup",
                details=f"Backup cleanup policy executed: deleted {len(deleted_ids)} backups, freed {bytes_freed} bytes",
            )

        return {
            "deleted_count": len(deleted_ids),
            "bytes_freed": bytes_freed,
            "deleted_ids": deleted_ids,
        }

    @staticmethod
    def _delete_file_safely(path_str: Optional[str]) -> int:
        """Deletes file on disk and returns freed bytes."""
        if not path_str:
            return 0
        try:
            p = Path(path_str)
            if p.exists() and p.is_file():
                size = p.stat().st_size
                p.unlink()
                return size
        except Exception:
            pass
        return 0
