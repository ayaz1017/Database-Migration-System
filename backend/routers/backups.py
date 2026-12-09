import asyncio
import json
from pathlib import Path
from typing import Any, Dict, List, Optional
import uuid

from fastapi import APIRouter, BackgroundTasks, Body, Depends, HTTPException, Query, status
from fastapi.responses import FileResponse
from pydantic import BaseModel

from backend.agents.backup_agent import BackupAgent
from backend.agents.restore_agent import RestoreAgent
from backend.database import db, async_log_security_audit
from backend.models import DBConfig
from backend.services.auth_service import get_current_user
from backend.services.backup_runner import dialect_aliases, normalize_dialect
from backend.services.backup_storage_service import BackupStorageService

router = APIRouter(tags=["Backups & Restores"])

_DEFAULT_PORTS = {
    "mysql": 3306,
    "postgresql": 5432,
    "postgres": 5432,
    "mssql": 1433,
    "oracle": 1521,
}

_DIALECT_DISPLAY = {
    "mysql": "MySQL",
    "postgresql": "PostgreSQL",
    "postgres": "PostgreSQL",
    "mssql": "MSSQL",
    "oracle": "Oracle",
}


def _display_dialect(dialect: Optional[str]) -> str:
    if not dialect:
        return "Unknown"
    return _DIALECT_DISPLAY.get(dialect.lower(), dialect.upper())


def _serialize_backup(row: Dict[str, Any]) -> Dict[str, Any]:
    item = dict(row)
    stage = item.get("stage") or item.get("backup_type")
    role = item.get("role") or (
        "source" if stage == "pre_migration" else "target" if stage == "post_migration" else None
    )
    dialect = item.get("dialect") or item.get("db_type")
    item["stage"] = stage
    item["role"] = role
    item["dialect"] = dialect
    item["database_name"] = item.get("db_name")
    item["file_path"] = item.get("backup_path")
    item["size_bytes"] = item.get("backup_size_bytes") or 0
    item["sha256"] = item.get("checksum")
    item["created_at"] = item.get("started_at")
    return item


class CreateBackupRequest(BaseModel):
    db_config: DBConfig
    backup_type: str = "manual"
    notes: Optional[str] = None
    job_id: Optional[str] = None


class CreateRestoreRequest(BaseModel):
    backup_id: str
    target_config: DBConfig
    drop_existing: bool = False


class DirectRestoreRequest(BaseModel):
    target_config: Optional[DBConfig] = None
    password: Optional[str] = None
    drop_existing: bool = False


# ─────────────────────────────────────────────────────────────
# 1. Backups Endpoints
# ─────────────────────────────────────────────────────────────

@router.get("/api/backups/storage")
async def get_backup_storage(current_user: dict = Depends(get_current_user)):
    """Return storage consumption statistics for backups in the organization."""
    org_id = current_user.get("org_id", "default_org")
    stats = await BackupStorageService.get_storage_stats(org_id=org_id)
    return stats


@router.post("/api/backups/cleanup")
async def trigger_backup_cleanup(current_user: dict = Depends(get_current_user)):
    """Trigger the automatic retention and storage quota cleanup policy."""
    result = await BackupStorageService.run_cleanup_policy()
    return result


@router.get("/api/backups")
async def list_backups(
    job_id: Optional[str] = None,
    db_type: Optional[str] = None,
    dialect: Optional[str] = None,
    backup_type: Optional[str] = None,
    stage: Optional[str] = None,
    status: Optional[str] = None,
    search: Optional[str] = None,
    group_by: Optional[str] = None,
    page: int = Query(1, ge=1),
    limit: int = Query(20, ge=1, le=100),
    current_user: dict = Depends(get_current_user),
):
    """List backups with optional filtering by stage/dialect/job_id and grouping by job_id."""
    org_id = current_user.get("org_id", "default_org")
    clauses = ["org_id = ?"]
    params: List[Any] = [org_id]

    if status and status.lower() == "all":
        pass
    elif status and status.lower() == "active":
        clauses.append("status != 'deleted'")
    elif status:
        clauses.append("status = ?")
        params.append(status.lower())
    else:
        clauses.append("status != 'deleted'")

    if job_id:
        clauses.append("job_id = ?")
        params.append(job_id)

    effective_dialect = dialect or (db_type if db_type and db_type.lower() != "all" else None)
    if effective_dialect and effective_dialect.lower() != "all":
        aliases = dialect_aliases(effective_dialect)
        placeholders = ", ".join("?" for _ in aliases)
        clauses.append(f"LOWER(COALESCE(dialect, db_type)) IN ({placeholders})")
        params.extend(aliases)

    effective_stage = stage or (backup_type if backup_type and backup_type.lower() != "all" else None)
    if effective_stage and effective_stage.lower() != "all":
        clauses.append("COALESCE(stage, backup_type) = ?")
        params.append(effective_stage)

    if search:
        clauses.append("(db_name LIKE ? OR db_host LIKE ? OR notes LIKE ? OR id LIKE ? OR job_id LIKE ?)")
        search_param = f"%{search}%"
        params.extend([search_param, search_param, search_param, search_param, search_param])

    where_sql = " AND ".join(clauses)

    count_row = await db.fetchone(
        f"SELECT COUNT(*) as count FROM backups WHERE {where_sql}",
        params,
    )
    total = count_row["count"] if count_row else 0

    offset = (page - 1) * limit
    item_params = list(params) + [limit, offset]
    raw_items = await db.fetchall(
        f"""
        SELECT * FROM backups
        WHERE {where_sql}
        ORDER BY started_at DESC
        LIMIT ? OFFSET ?
        """,
        item_params,
    )
    items = [_serialize_backup(r) for r in raw_items]

    response: Dict[str, Any] = {
        "items": items,
        "total": total,
        "page": page,
        "limit": limit,
    }

    if group_by == "job_id":
        # Group paired pre/post migration snapshots using full filtered result set for clean pairing
        all_rows = await db.fetchall(
            f"""
            SELECT * FROM backups
            WHERE {where_sql} AND job_id IS NOT NULL AND job_id != ''
            ORDER BY started_at DESC
            """,
            params,
        )
        serialized_job_rows = [_serialize_backup(r) for r in all_rows]

        # Lookup job directions for context if available
        job_ids = list({r["job_id"] for r in serialized_job_rows if r.get("job_id")})
        job_meta: Dict[str, Dict[str, Any]] = {}
        if job_ids:
            j_placeholders = ", ".join("?" for _ in job_ids)
            job_rows = await db.fetchall(
                f"SELECT id, source_db, target_db, status, timestamp FROM migration_jobs WHERE org_id = ? AND id IN ({j_placeholders})",
                [org_id] + job_ids,
            )
            for jr in job_rows:
                job_meta[jr["id"]] = jr

        grouped_map: Dict[str, Dict[str, Any]] = {}
        for b in serialized_job_rows:
            jid = b["job_id"]
            if jid not in grouped_map:
                jm = job_meta.get(jid, {})
                grouped_map[jid] = {
                    "job_id": jid,
                    "source_dialect": jm.get("source_db"),
                    "target_dialect": jm.get("target_db"),
                    "job_status": jm.get("status"),
                    "pre_migration": None,
                    "post_migration": None,
                    "created_at": b.get("created_at") or jm.get("timestamp"),
                    "total_size_bytes": 0,
                }
            g = grouped_map[jid]
            if b["stage"] == "pre_migration" and g["pre_migration"] is None:
                g["pre_migration"] = b
                g["source_dialect"] = g["source_dialect"] or b.get("dialect")
            elif b["stage"] == "post_migration" and g["post_migration"] is None:
                g["post_migration"] = b
                g["target_dialect"] = g["target_dialect"] or b.get("dialect")
            g["total_size_bytes"] += int(b.get("size_bytes") or 0)
            if (b.get("created_at") or "") > (g.get("created_at") or ""):
                g["created_at"] = b.get("created_at")

        groups: List[Dict[str, Any]] = []
        for g in grouped_map.values():
            pre = g["pre_migration"]
            post = g["post_migration"]
            pre_ok = bool(pre and pre.get("status") == "completed" and pre.get("sha256"))
            post_ok = bool(post and post.get("status") == "completed" and post.get("sha256"))
            src_disp = _display_dialect(g["source_dialect"]) if g["source_dialect"] else "Source"
            tgt_disp = _display_dialect(g["target_dialect"]) if g["target_dialect"] else "Target"
            g["direction"] = f"{src_disp} -> {tgt_disp}"
            g["verified"] = pre_ok and post_ok
            groups.append(g)

        groups.sort(key=lambda item: item.get("created_at") or "", reverse=True)
        response["groups"] = groups

    return response


@router.get("/api/backups/{backup_id}")
async def get_backup_details(
    backup_id: str,
    current_user: dict = Depends(get_current_user),
):
    """Get single backup details by ID."""
    org_id = current_user.get("org_id", "default_org")
    backup = await db.fetchone(
        "SELECT * FROM backups WHERE id = ? AND org_id = ?",
        [backup_id, org_id],
    )
    if not backup:
        raise HTTPException(status_code=404, detail="Backup not found")
    return _serialize_backup(backup)


@router.post("/api/backups")
async def create_backup(
    req: CreateBackupRequest,
    background_tasks: BackgroundTasks,
    current_user: dict = Depends(get_current_user),
):
    """
    Create a manual backup.
    Returns immediately with backup_id and runs as a background task.
    """
    org_id = current_user.get("org_id", "default_org")
    user_id = current_user.get("id", "default_admin")
    backup_id = str(uuid.uuid4())

    async def _run_backup_task():
        agent = BackupAgent()
        try:
            await agent.create_backup(
                db_config=req.db_config,
                backup_type=req.backup_type or "manual",
                job_id=req.job_id,
                org_id=org_id,
                user_id=user_id,
                notes=req.notes,
                backup_id=backup_id,
            )
        except Exception:
            pass

    background_tasks.add_task(_run_backup_task)

    return {
        "backup_id": backup_id,
        "status": "running",
    }


@router.delete("/api/backups/{backup_id}")
async def delete_backup(
    backup_id: str,
    confirm: bool = Query(False),
    current_user: dict = Depends(get_current_user),
):
    """Deletes backup file and marks record as deleted. Requires ?confirm=true."""
    if not confirm:
        raise HTTPException(
            status_code=400,
            detail="Confirmation required to delete backup (?confirm=true)",
        )

    org_id = current_user.get("org_id", "default_org")
    user_id = current_user.get("id", "default_admin")

    backup = await db.fetchone(
        "SELECT * FROM backups WHERE id = ? AND org_id = ?",
        [backup_id, org_id],
    )
    if not backup:
        raise HTTPException(status_code=404, detail="Backup not found")

    # Safely delete file on disk
    backup_path = backup.get("backup_path")
    if backup_path:
        p = Path(backup_path)
        if p.exists() and p.is_file():
            try:
                p.unlink()
            except Exception:
                pass

    await db.execute(
        "UPDATE backups SET status = 'deleted' WHERE id = ?",
        [backup_id],
    )

    await async_log_security_audit(
        event_type="backup_deleted",
        user_id=user_id,
        org_id=org_id,
        details=f"Backup {backup_id} deleted by user",
    )

    return {"status": "deleted", "backup_id": backup_id}


@router.get("/api/backups/{backup_id}/download")
async def download_backup(
    backup_id: str,
    current_user: dict = Depends(get_current_user),
):
    """Streams the backup file as a download."""
    org_id = current_user.get("org_id", "default_org")
    backup = await db.fetchone(
        "SELECT * FROM backups WHERE id = ? AND org_id = ?",
        [backup_id, org_id],
    )
    if not backup:
        raise HTTPException(status_code=404, detail="Backup not found")

    if backup.get("status") == "deleted":
        raise HTTPException(status_code=410, detail="Backup has been deleted")

    backup_path = backup.get("backup_path")
    if not backup_path or not Path(backup_path).exists():
        raise HTTPException(status_code=404, detail="Backup file not found on disk")

    p = Path(backup_path)
    return FileResponse(
        path=str(p),
        filename=p.name,
        media_type="application/octet-stream",
        headers={"Content-Disposition": f'attachment; filename="{p.name}"'},
    )


@router.get("/api/backups/{backup_id}/verify")
async def verify_backup_integrity(
    backup_id: str,
    current_user: dict = Depends(get_current_user),
):
    """
    Re-checks SHA256 checksum of the backup file on disk.
    Returns: {valid: bool, expected: str, actual: str}
    """
    org_id = current_user.get("org_id", "default_org")
    backup = await db.fetchone(
        "SELECT * FROM backups WHERE id = ? AND org_id = ?",
        [backup_id, org_id],
    )
    if not backup:
        raise HTTPException(status_code=404, detail="Backup not found")

    expected = backup.get("checksum") or ""
    backup_path = backup.get("backup_path")

    if not backup_path or not Path(backup_path).exists():
        return {
            "valid": False,
            "expected": expected,
            "actual": "file_not_found",
            "error": "Backup file not found on disk",
        }

    agent = BackupAgent()
    actual = agent._checksum_file(Path(backup_path))
    valid = actual.lower() == expected.lower() if expected else False

    return {
        "valid": valid,
        "expected": expected,
        "actual": actual,
    }


# ─────────────────────────────────────────────────────────────
# 2. Restores Endpoints
# ─────────────────────────────────────────────────────────────

@router.get("/api/restores")
async def list_restores(
    current_user: dict = Depends(get_current_user),
):
    """List all restore jobs for current organization."""
    org_id = current_user.get("org_id", "default_org")
    rows = await db.fetchall(
        """
        SELECT r.*, b.db_name as source_db_name, b.db_type as source_db_type, b.backup_path
        FROM restore_jobs r
        LEFT JOIN backups b ON r.backup_id = b.id
        WHERE r.org_id = ?
        ORDER BY r.started_at DESC
        """,
        [org_id],
    )
    return rows


@router.get("/api/restores/{restore_id}")
async def get_restore_details(
    restore_id: str,
    current_user: dict = Depends(get_current_user),
):
    """Get full restore job record by ID."""
    org_id = current_user.get("org_id", "default_org")
    row = await db.fetchone(
        """
        SELECT r.*, b.db_name as source_db_name, b.db_type as source_db_type
        FROM restore_jobs r
        LEFT JOIN backups b ON r.backup_id = b.id
        WHERE r.id = ? AND r.org_id = ?
        """,
        [restore_id, org_id],
    )
    if not row:
        raise HTTPException(status_code=404, detail="Restore job not found")
    return row


@router.post("/api/restores")
async def create_restore(
    req: CreateRestoreRequest,
    background_tasks: BackgroundTasks,
    current_user: dict = Depends(get_current_user),
):
    """
    Create a restore job.
    Runs as a background task and returns restore_id immediately.
    """
    org_id = current_user.get("org_id", "default_org")
    user_id = current_user.get("id", "default_admin")

    # Verify backup exists for organization before launching
    backup = await db.fetchone(
        "SELECT * FROM backups WHERE id = ? AND org_id = ?",
        [req.backup_id, org_id],
    )
    if not backup:
        raise HTTPException(status_code=404, detail="Backup not found")

    if backup.get("status") != "completed":
        raise HTTPException(
            status_code=400,
            detail=f"Cannot restore backup in status: {backup.get('status')}",
        )

    restore_id = str(uuid.uuid4())

    async def _run_restore_task():
        agent = RestoreAgent()
        try:
            await agent.restore_backup(
                backup_id=req.backup_id,
                target_config=req.target_config,
                org_id=org_id,
                user_id=user_id,
                drop_existing=req.drop_existing,
                restore_id=restore_id,
            )
        except Exception:
            pass

    background_tasks.add_task(_run_restore_task)

    return {
        "restore_id": restore_id,
        "status": "running",
    }


@router.post("/api/backups/{backup_id}/restore")
async def restore_backup_by_id(
    backup_id: str,
    background_tasks: BackgroundTasks,
    req: Optional[DirectRestoreRequest] = Body(default=None),
    current_user: dict = Depends(get_current_user),
):
    """
    Trigger a restore directly from a backup record back into its stored
    source/target connection (or an explicitly supplied `target_config`).
    """
    org_id = current_user.get("org_id", "default_org")
    user_id = current_user.get("id", "default_admin")

    backup = await db.fetchone(
        "SELECT * FROM backups WHERE id = ? AND org_id = ?",
        [backup_id, org_id],
    )
    if not backup:
        raise HTTPException(status_code=404, detail="Backup not found")

    if backup.get("status") != "completed":
        raise HTTPException(
            status_code=400,
            detail=f"Cannot restore backup in status: {backup.get('status')}",
        )

    body = req or DirectRestoreRequest()
    target_config = body.target_config

    if target_config is None:
        stored_cfg: Optional[Dict[str, Any]] = None
        if backup.get("job_id"):
            job_row = await db.fetchone(
                "SELECT full_payload FROM migration_jobs WHERE id = ? AND org_id = ?",
                [backup["job_id"], org_id],
            )
            if job_row and job_row.get("full_payload"):
                try:
                    payload = json.loads(job_row["full_payload"])
                    role = backup.get("role") or (
                        "target" if (backup.get("stage") or backup.get("backup_type")) == "post_migration" else "source"
                    )
                    cfg_key = "_target_config" if role == "target" else "_source_config"
                    if isinstance(payload.get(cfg_key), dict):
                        stored_cfg = dict(payload[cfg_key])
                except Exception:
                    stored_cfg = None

        if stored_cfg:
            if body.password is not None:
                stored_cfg["password"] = body.password
            target_config = DBConfig(**stored_cfg)
        else:
            db_t = (backup.get("dialect") or backup.get("db_type") or "postgres").lower()
            target_config = DBConfig(
                db_type=db_t,
                host=backup.get("db_host") or "localhost",
                port=_DEFAULT_PORTS.get(db_t, 5432),
                username=backup.get("db_username") or "",
                password=body.password or "",
                database=backup.get("db_name") or "",
            )

    restore_id = str(uuid.uuid4())

    async def _run_restore_task():
        agent = RestoreAgent()
        try:
            await agent.restore_backup(
                backup_id=backup_id,
                target_config=target_config,
                org_id=org_id,
                user_id=user_id,
                drop_existing=body.drop_existing,
                restore_id=restore_id,
            )
        except Exception:
            pass

    background_tasks.add_task(_run_restore_task)

    return {
        "restore_id": restore_id,
        "backup_id": backup_id,
        "status": "running",
        "target_db_type": target_config.db_type,
        "target_database": target_config.database,
    }
