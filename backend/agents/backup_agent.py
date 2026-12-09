import asyncio
import datetime
import gzip
import hashlib
import json
import os
import re
import shutil
import uuid
from datetime import datetime as dt, timezone
from pathlib import Path
from typing import Any, Dict, Optional
from structlog import get_logger

from backend.database import db, async_log_security_audit
from backend.models import DBConfig
from backend.services.backup_runner import (
    compute_sha256,
    get_backup_root,
    normalize_dialect,
    run_dialect_backup,
)

logger = get_logger()

BACKUP_MAX_SIZE_GB = float(os.getenv("BACKUP_MAX_SIZE_GB", "10.0"))


class BackupAgent:
    """
    Autonomous agent that creates and manages database backups.
    Each DB type uses the fastest native backup tool available, or falls back
    to deterministic SQL schema+data snapshots.
    """

    async def create_backup(
        self,
        db_config: DBConfig,
        backup_type: str,
        job_id: Optional[str] = None,
        org_id: Optional[str] = None,
        user_id: Optional[str] = None,
        notes: Optional[str] = None,
        backup_id: Optional[str] = None,
        progress_callback: Optional[Any] = None,
        role: Optional[str] = None,
        output_path: Optional[Path | str] = None,
        stage: Optional[str] = None,
    ) -> dict:
        """
        Main backup method. Dispatches to the correct DB-specific runner and
        records persistent metadata in SQLite.
        """
        backup_id = backup_id or str(uuid.uuid4())
        started_at = dt.now(timezone.utc)
        effective_org = org_id or "default_org"
        effective_user = user_id or "default_admin"
        effective_stage = stage or backup_type
        effective_dialect = (db_config.db_type or "").lower()
        effective_role = role or (
            "source" if effective_stage == "pre_migration"
            else "target" if effective_stage == "post_migration"
            else None
        )

        backup_root = get_backup_root()
        timestamp = started_at.strftime("%Y%m%d_%H%M%S")

        if output_path is not None:
            target_path = Path(output_path)
            target_path.parent.mkdir(parents=True, exist_ok=True)
        elif job_id:
            backup_dir = backup_root / str(job_id)
            backup_dir.mkdir(parents=True, exist_ok=True)
            prefix = "pre" if effective_stage == "pre_migration" else "post" if effective_stage == "post_migration" else backup_type
            dialect_slug = normalize_dialect(effective_dialect) or "db"
            ext = ".bak" if dialect_slug == "mssql" else ".sql"
            target_path = backup_dir / f"{prefix}_{dialect_slug}_{timestamp}{ext}"
        else:
            backup_dir = backup_root / effective_org
            backup_dir.mkdir(parents=True, exist_ok=True)
            safe_dbname = "".join(c if c.isalnum() or c in ("_", "-") else "_" for c in db_config.database)
            filename = f"{effective_dialect}_{safe_dbname}_{timestamp}_{backup_id[:8]}"
            ext = ".bak" if effective_dialect == "mssql" else ".sql"
            target_path = backup_dir / f"{filename}{ext}"

        # Insert initial backup record
        await db.execute(
            """
            INSERT INTO backups (
                id, org_id, user_id,
                job_id, backup_type, stage, role, dialect,
                db_type, db_host, db_name,
                db_username, status,
                started_at, notes
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'running', ?, ?)
            """,
            [
                backup_id,
                effective_org,
                effective_user,
                job_id,
                backup_type,
                effective_stage,
                effective_role,
                effective_dialect,
                effective_dialect,
                db_config.host,
                db_config.database,
                db_config.username,
                started_at.isoformat(),
                notes,
            ],
        )

        await async_log_security_audit(
            event_type="backup_started",
            user_id=effective_user,
            org_id=effective_org,
            details=f"Backup started for {db_config.db_type} database '{db_config.database}' (type: {backup_type}, id: {backup_id})",
        )

        try:
            result = await run_dialect_backup(
                dialect=effective_dialect,
                connection_config=db_config,
                output_path=target_path,
                progress_callback=progress_callback,
            )

            backup_file_path = Path(result["path"])
            if not backup_file_path.exists():
                raise FileNotFoundError(f"Backup file was not created at {backup_file_path}")

            size_bytes = backup_file_path.stat().st_size
            max_bytes = int(BACKUP_MAX_SIZE_GB * 1024 * 1024 * 1024)
            if size_bytes > max_bytes:
                raise ValueError(
                    f"Backup size ({size_bytes / (1024**3):.2f} GB) exceeded limit of {BACKUP_MAX_SIZE_GB} GB"
                )

            checksum = result.get("sha256") or self._checksum_file(backup_file_path)
            completed_at = dt.now(timezone.utc)
            duration = (completed_at - started_at).total_seconds()
            resolved_path = str(backup_file_path.resolve())

            await db.execute(
                """
                UPDATE backups SET
                    status = 'completed',
                    backup_path = ?,
                    backup_size_bytes = ?,
                    tables_count = ?,
                    rows_count = ?,
                    completed_at = ?,
                    duration_seconds = ?,
                    checksum = ?,
                    stage = COALESCE(stage, ?),
                    role = COALESCE(role, ?),
                    dialect = COALESCE(dialect, ?)
                WHERE id = ?
                """,
                [
                    resolved_path,
                    size_bytes,
                    result.get("tables_count", 0),
                    result.get("rows_count", 0),
                    completed_at.isoformat(),
                    duration,
                    checksum,
                    effective_stage,
                    effective_role,
                    effective_dialect,
                    backup_id,
                ],
            )

            await async_log_security_audit(
                event_type="backup_completed",
                user_id=effective_user,
                org_id=effective_org,
                details=f"Backup completed: {backup_id} ({size_bytes} bytes, duration: {duration:.2f}s, checksum: {checksum[:12]}...)",
            )

            return {
                "backup_id": backup_id,
                "status": "completed",
                "stage": effective_stage,
                "role": effective_role,
                "dialect": effective_dialect,
                "database_name": db_config.database,
                "path": resolved_path,
                "file_path": resolved_path,
                "size_bytes": size_bytes,
                "duration_seconds": duration,
                "checksum": checksum,
                "sha256": checksum,
                "tables_count": result.get("tables_count", 0),
                "rows_count": result.get("rows_count", 0),
                "created_at": started_at.isoformat(),
            }

        except Exception as e:
            err_msg = str(e)
            await db.execute(
                """
                UPDATE backups SET
                    status = 'failed',
                    error_detail = ?,
                    completed_at = ?
                WHERE id = ?
                """,
                [err_msg, dt.now(timezone.utc).isoformat(), backup_id],
            )

            await async_log_security_audit(
                event_type="backup_failed",
                user_id=effective_user,
                org_id=effective_org,
                details=f"Backup failed for {db_config.database} (id: {backup_id}): {err_msg}",
            )
            raise

    async def _backup_by_type(self, db_config: DBConfig, backup_dir: Path, filename: str, progress_callback: Optional[Any] = None) -> dict:
        """Route to correct backup method."""
        db_type = db_config.db_type.lower()
        if db_type in ("postgres", "postgresql"):
            return await self._backup_postgres(db_config, backup_dir, filename)
        elif db_type == "mysql":
            return await self._backup_mysql(db_config, backup_dir, filename)
        elif db_type == "mssql":
            return await self._backup_mssql(db_config, backup_dir, filename, progress_callback=progress_callback)
        elif db_type == "oracle":
            return await self._backup_oracle(db_config, backup_dir, filename)
        else:
            raise ValueError(f"Unsupported DB type: {db_config.db_type}")

    # ── PostgreSQL Backup ──────────────────────────────────
    async def _backup_postgres(self, config: DBConfig, backup_dir: Path, filename: str) -> dict:
        """
        Uses pg_dump for reliable, fast PostgreSQL backups.
        Creates a custom compressed SQL dump.
        """
        backup_path = backup_dir / f"{filename}.sql.gz"

        env = os.environ.copy()
        if config.password:
            env["PGPASSWORD"] = config.password

        # Determine if pg_dump is available
        pg_dump_path = shutil.which("pg_dump")
        if not pg_dump_path:
            # Fall back to custom export if pg_dump is not installed
            return await self._backup_postgres_custom(config, backup_dir, filename)

        cmd = [
            pg_dump_path,
            "-h", config.host,
            "-p", str(config.port or 5432),
            "-U", config.username,
            "-d", config.database,
            "--verbose",
            "--no-password",
            "--format=custom",  # faster restore
            "--compress=9",
            "-f", str(backup_path),
        ]

        process = await asyncio.create_subprocess_exec(
            *cmd,
            env=env,
            stdout=asyncio.subprocess.PIPE,
            stderr=asyncio.subprocess.PIPE,
        )

        stdout, stderr = await asyncio.wait_for(
            process.communicate(),
            timeout=3600,  # 1 hour max
        )

        if process.returncode != 0:
            raise RuntimeError(f"pg_dump failed: {stderr.decode(errors='replace')}")

        stats = await self._get_postgres_stats(config)

        return {
            "path": backup_path,
            "size_bytes": backup_path.stat().st_size,
            "tables_count": stats["tables"],
            "rows_count": stats["rows"],
        }

    async def _backup_postgres_custom(self, config: DBConfig, backup_dir: Path, filename: str) -> dict:
        """Fallback Python-native PostgreSQL backup when pg_dump is unavailable."""
        import psycopg2
        import psycopg2.extras

        backup_path = backup_dir / f"{filename}.json.gz"

        def _do_export():
            conn = psycopg2.connect(
                host=config.host,
                port=config.port or 5432,
                user=config.username,
                password=config.password,
                dbname=config.database,
            )
            cur = conn.cursor()
            cur.execute("""
                SELECT table_name 
                FROM information_schema.tables 
                WHERE table_schema = 'public' AND table_type = 'BASE TABLE'
                ORDER BY table_name;
            """)
            tables = [r[0] for r in cur.fetchall()]

            backup_data = {
                "metadata": {
                    "db_type": "postgres",
                    "database": config.database,
                    "exported_at": dt.now(timezone.utc).isoformat(),
                    "format": "fluxline_json_dump",
                },
                "tables": {},
            }

            total_rows = 0
            for t in tables:
                cur.execute(f'SELECT * FROM "{t}"')
                columns = [desc[0] for desc in cur.description]
                t_rows = []
                while True:
                    batch = cur.fetchmany(5000)
                    if not batch:
                        break
                    t_rows.extend([list(row) for row in batch])
                backup_data["tables"][t] = {
                    "columns": columns,
                    "rows": t_rows,
                }
                total_rows += len(t_rows)

            cur.close()
            conn.close()

            with gzip.open(backup_path, "wt", encoding="utf-8") as f:
                json.dump(backup_data, f, default=str)

            return len(tables), total_rows

        tables_count, rows_count = await asyncio.to_thread(_do_export)

        return {
            "path": backup_path,
            "size_bytes": backup_path.stat().st_size,
            "tables_count": tables_count,
            "rows_count": rows_count,
        }

    async def _get_postgres_stats(self, config: DBConfig) -> dict:
        def _query():
            try:
                import psycopg2
                conn = psycopg2.connect(
                    host=config.host,
                    port=config.port or 5432,
                    user=config.username,
                    password=config.password,
                    dbname=config.database,
                    connect_timeout=10,
                )
                cur = conn.cursor()
                cur.execute("""
                    SELECT count(*) 
                    FROM information_schema.tables 
                    WHERE table_schema NOT IN ('pg_catalog', 'information_schema') 
                      AND table_type = 'BASE TABLE'
                """)
                tables = cur.fetchone()[0] or 0
                cur.execute("SELECT COALESCE(SUM(n_live_tup), 0) FROM pg_stat_user_tables")
                rows = cur.fetchone()[0] or 0
                cur.close()
                conn.close()
                return {"tables": int(tables), "rows": int(rows)}
            except Exception:
                return {"tables": 0, "rows": 0}

        return await asyncio.to_thread(_query)

    # ── MySQL Backup ───────────────────────────────────────
    async def _backup_mysql(self, config: DBConfig, backup_dir: Path, filename: str) -> dict:
        """
        Uses mysqldump for MySQL backups.
        Creates a compressed SQL dump.
        """
        backup_path = backup_dir / f"{filename}.sql.gz"

        mysqldump_path = shutil.which("mysqldump")
        if not mysqldump_path:
            return await self._backup_mysql_custom(config, backup_dir, filename)

        config_file = backup_dir / f".mysql_config_{filename}"
        config_file.write_text(f"""[client]
host={config.host}
port={config.port or 3306}
user={config.username}
password="{config.password}"
""")
        try:
            config_file.chmod(0o600)
        except Exception:
            pass

        try:
            mysqldump_cmd = [
                mysqldump_path,
                f"--defaults-file={config_file}",
                "--single-transaction",
                "--quick",
                "--routines",
                "--triggers",
                "--events",
                "--hex-blob",
                "--add-drop-table",
                config.database,
            ]

            dump_proc = await asyncio.create_subprocess_exec(
                *mysqldump_cmd,
                stdout=asyncio.subprocess.PIPE,
                stderr=asyncio.subprocess.PIPE,
            )

            # Compress stream with python gzip for guaranteed cross-platform reliability (level 4 for fast throughput)
            def _compress_stream(stdout_pipe, out_path):
                with open(out_path, "wb") as f_out:
                    with gzip.GzipFile(fileobj=f_out, mode="wb", compresslevel=4) as gz_out:
                        shutil.copyfileobj(stdout_pipe, gz_out)

            # Run in worker thread while process streams stdout
            await asyncio.to_thread(_compress_stream, dump_proc.stdout, backup_path)
            stderr_out = await dump_proc.stderr.read()
            await dump_proc.wait()

            if dump_proc.returncode != 0:
                raise RuntimeError(f"mysqldump failed: {stderr_out.decode(errors='replace')}")

        finally:
            config_file.unlink(missing_ok=True)

        stats = await self._get_mysql_stats(config)

        return {
            "path": backup_path,
            "size_bytes": backup_path.stat().st_size,
            "tables_count": stats["tables"],
            "rows_count": stats["rows"],
        }

    async def _backup_mysql_custom(self, config: DBConfig, backup_dir: Path, filename: str) -> dict:
        """Fallback Python-native MySQL backup when mysqldump is unavailable."""
        backup_path = backup_dir / f"{filename}.json.gz"

        def _do_export():
            import mysql.connector
            conn = mysql.connector.connect(
                host=config.host,
                port=config.port or 3306,
                user=config.username,
                password=config.password,
                database=config.database,
            )
            cur = conn.cursor()
            cur.execute("""
                SELECT table_name 
                FROM information_schema.tables 
                WHERE table_schema = %s AND table_type = 'BASE TABLE'
                ORDER BY table_name
            """, (config.database,))
            tables = [r[0] for r in cur.fetchall()]

            backup_data = {
                "metadata": {
                    "db_type": "mysql",
                    "database": config.database,
                    "exported_at": dt.now(timezone.utc).isoformat(),
                    "format": "fluxline_json_dump",
                },
                "tables": {},
            }

            total_rows = 0
            for t in tables:
                cur.execute(f"SELECT * FROM `{t}`")
                columns = [desc[0] for desc in cur.description]
                t_rows = []
                while True:
                    batch = cur.fetchmany(5000)
                    if not batch:
                        break
                    t_rows.extend([list(row) for row in batch])
                backup_data["tables"][t] = {
                    "columns": columns,
                    "rows": t_rows,
                }
                total_rows += len(t_rows)

            cur.close()
            conn.close()

            with gzip.open(backup_path, "wt", encoding="utf-8") as f:
                json.dump(backup_data, f, default=str)

            return len(tables), total_rows

        tables_count, rows_count = await asyncio.to_thread(_do_export)

        return {
            "path": backup_path,
            "size_bytes": backup_path.stat().st_size,
            "tables_count": tables_count,
            "rows_count": rows_count,
        }

    async def _get_mysql_stats(self, config: DBConfig) -> dict:
        def _query():
            try:
                import mysql.connector
                conn = mysql.connector.connect(
                    host=config.host,
                    port=config.port or 3306,
                    user=config.username,
                    password=config.password,
                    database=config.database,
                    connection_timeout=10,
                )
                cur = conn.cursor()
                cur.execute("""
                    SELECT COUNT(*), COALESCE(SUM(TABLE_ROWS), 0)
                    FROM information_schema.tables
                    WHERE table_schema = %s AND table_type = 'BASE TABLE'
                """, (config.database,))
                row = cur.fetchone()
                cur.close()
                conn.close()
                return {"tables": int(row[0] or 0), "rows": int(row[1] or 0)}
            except Exception:
                return {"tables": 0, "rows": 0}

        return await asyncio.to_thread(_query)

    # ── MSSQL Backup ───────────────────────────────────────
    async def _backup_mssql(self, config: DBConfig, backup_dir: Path, filename: str, progress_callback: Optional[Any] = None) -> dict:
        """
        Uses MSSQL BACKUP DATABASE command.
        Creates a native .bak file.
        """
        backup_path = backup_dir / f"{filename}.bak"

        def _do_backup():
            from backend.connectors.mssql import connect_mssql
            conn = connect_mssql(
                host=config.host,
                port=config.port or 1433,
                username=config.username,
                password=config.password,
                database=config.database,
                autocommit=True,
                timeout=10,
            )
            conn.timeout = 10
            cursor = conn.cursor()
            try:
                abs_path = str(backup_path.resolve())
                cursor.execute(f"""
                    BACKUP DATABASE [{config.database}]
                    TO DISK = N'{abs_path}'
                    WITH 
                        FORMAT,
                        INIT,
                        NAME = N'Fluxline Backup',
                        SKIP,
                        NOREWIND,
                        NOUNLOAD,
                        COMPRESSION,
                        STATS = 10
                """)
                while cursor.nextset():
                    pass
            finally:
                cursor.close()
                conn.close()

        try:
            if progress_callback:
                progress_callback("Attempting native MSSQL BACKUP DATABASE (timeout: 10s)...")
            await asyncio.wait_for(asyncio.to_thread(_do_backup), timeout=10.0)
        except Exception as e:
            # If BACKUP DATABASE fails (e.g. disk permission for SQL Server engine service account or timeout),
            # fall back to custom table export
            logger.info(f"Native BACKUP DATABASE not accessible ({e}); falling back to table export.")
            if progress_callback:
                progress_callback("Native backup not permitted on server disk; streaming table export...")
            return await self._backup_mssql_custom(config, backup_dir, filename, progress_callback=progress_callback)

        stats = await self._get_mssql_stats(config)

        return {
            "path": backup_path,
            "size_bytes": backup_path.stat().st_size if backup_path.exists() else 0,
            "tables_count": stats["tables"],
            "rows_count": stats["rows"],
        }

    async def _backup_mssql_custom(self, config: DBConfig, backup_dir: Path, filename: str, progress_callback: Optional[Any] = None) -> dict:
        """Fallback Python-native MSSQL backup when filesystem permissions block BACKUP DISK."""
        backup_path = backup_dir / f"{filename}.json.gz"

        def _do_export():
            from backend.connectors.mssql import connect_mssql
            conn = connect_mssql(
                host=config.host,
                port=config.port or 1433,
                username=config.username,
                password=config.password,
                database=config.database,
                timeout=15,
            )
            conn.timeout = 30
            cursor = conn.cursor()

            cursor.execute("""
                SELECT TABLE_SCHEMA, TABLE_NAME 
                FROM INFORMATION_SCHEMA.TABLES 
                WHERE TABLE_TYPE = 'BASE TABLE'
                ORDER BY TABLE_NAME
            """)
            tables = cursor.fetchall()

            backup_data = {
                "metadata": {
                    "db_type": "mssql",
                    "database": config.database,
                    "exported_at": dt.now(timezone.utc).isoformat(),
                    "format": "fluxline_json_dump",
                },
                "tables": {},
            }

            total_rows = 0
            total_tables = len(tables)
            for idx, (schema, t) in enumerate(tables):
                qualified = f"[{schema}].[{t}]"
                if progress_callback:
                    progress_callback(f"Backing up table {idx+1}/{total_tables}: {qualified}...")
                try:
                    cursor.execute(f"SELECT * FROM {qualified}")
                    columns = [desc[0] for desc in cursor.description]
                    t_rows = []
                    while True:
                        batch = cursor.fetchmany(5000)
                        if not batch:
                            break
                        t_rows.extend([list(row) for row in batch])
                    backup_data["tables"][f"{schema}.{t}"] = {
                        "columns": columns,
                        "rows": t_rows,
                    }
                    total_rows += len(t_rows)
                except Exception as t_err:
                    print(f"Warning: could not backup table {qualified}: {t_err}")

            cursor.close()
            conn.close()

            with gzip.open(backup_path, "wt", encoding="utf-8") as f:
                json.dump(backup_data, f, default=str)

            return len(tables), total_rows

        tables_count, rows_count = await asyncio.to_thread(_do_export)

        return {
            "path": backup_path,
            "size_bytes": backup_path.stat().st_size,
            "tables_count": tables_count,
            "rows_count": rows_count,
        }

    async def _get_mssql_stats(self, config: DBConfig) -> dict:
        def _query():
            try:
                from backend.connectors.mssql import connect_mssql
                conn = connect_mssql(
                    host=config.host,
                    port=config.port or 1433,
                    username=config.username,
                    password=config.password,
                    database=config.database,
                    timeout=15,
                )
                cur = conn.cursor()
                cur.execute("""
                    SELECT 
                        COUNT(DISTINCT t.object_id),
                        COALESCE(SUM(p.rows), 0)
                    FROM sys.tables t
                    JOIN sys.partitions p ON t.object_id = p.object_id AND p.index_id IN (0, 1)
                    WHERE t.is_ms_shipped = 0
                """)
                row = cur.fetchone()
                cur.close()
                conn.close()
                return {"tables": int(row[0] or 0), "rows": int(row[1] or 0)}
            except Exception:
                return {"tables": 0, "rows": 0}

        return await asyncio.to_thread(_query)

    # ── Oracle Backup ──────────────────────────────────────
    async def _backup_oracle(self, config: DBConfig, backup_dir: Path, filename: str) -> dict:
        """
        Uses Oracle Data Pump (expdp) for schema export.
        Falls back to custom SQL export if expdp not available.
        """
        backup_path = backup_dir / f"{filename}.dmp"

        # Try expdp first if in PATH
        expdp_path = shutil.which("expdp")
        if expdp_path:
            try:
                return await self._backup_oracle_expdp(config, backup_dir, filename, backup_path, expdp_path)
            except Exception:
                pass

        # Fall back to custom export
        return await self._backup_oracle_custom(config, backup_dir, filename)

    async def _backup_oracle_expdp(
        self, config: DBConfig, backup_dir: Path, filename: str, backup_path: Path, expdp_path: str
    ) -> dict:
        """expdp export execution."""
        dsn = f"{config.host}:{config.port or 1521}/{config.database}"
        cmd = [
            expdp_path,
            f"{config.username}/{config.password}@{dsn}",
            f"DUMPFILE={filename}.dmp",
            f"DIRECTORY=DATA_PUMP_DIR",
            "FULL=Y",
        ]
        proc = await asyncio.create_subprocess_exec(
            *cmd,
            stdout=asyncio.subprocess.PIPE,
            stderr=asyncio.subprocess.PIPE,
        )
        stdout, stderr = await asyncio.wait_for(proc.communicate(), timeout=3600)
        if proc.returncode != 0:
            raise RuntimeError(f"expdp failed: {stderr.decode(errors='replace')}")

        stats = await self._get_oracle_stats(config)
        return {
            "path": backup_path,
            "size_bytes": backup_path.stat().st_size if backup_path.exists() else 0,
            "tables_count": stats["tables"],
            "rows_count": stats["rows"],
        }

    async def _backup_oracle_custom(self, config: DBConfig, backup_dir: Path, filename: str) -> dict:
        """
        Custom Oracle backup using SELECT statements to export 
        all table data to compressed JSON.
        """
        backup_path = backup_dir / f"{filename}.json.gz"

        def _do_export():
            import oracledb
            conn = oracledb.connect(
                user=config.username,
                password=config.password,
                dsn=f"{config.host}:{config.port or 1521}/{config.database}",
            )
            cursor = conn.cursor()
            backup_data = {
                "metadata": {
                    "db_type": "oracle",
                    "database": config.database,
                    "exported_at": dt.now(timezone.utc).isoformat(),
                    "format": "fluxline_json_dump",
                },
                "tables": {},
            }

            cursor.execute("""
                SELECT table_name 
                FROM user_tables
                WHERE table_name NOT LIKE '%$%'
                ORDER BY table_name
            """)
            tables = [row[0] for row in cursor.fetchall()]

            total_rows = 0
            for table in tables:
                cursor.execute(f'SELECT * FROM "{table}"')
                columns = [desc[0] for desc in cursor.description]
                rows = cursor.fetchall()
                backup_data["tables"][table] = {
                    "columns": columns,
                    "rows": [list(row) for row in rows],
                }
                total_rows += len(rows)

            cursor.close()
            conn.close()

            with gzip.open(backup_path, "wt", encoding="utf-8") as f:
                json.dump(backup_data, f, default=str)

            return len(tables), total_rows

        tables_count, rows_count = await asyncio.to_thread(_do_export)

        return {
            "path": backup_path,
            "size_bytes": backup_path.stat().st_size,
            "tables_count": tables_count,
            "rows_count": rows_count,
        }

    async def _get_oracle_stats(self, config: DBConfig) -> dict:
        def _query():
            try:
                import oracledb
                conn = oracledb.connect(
                    user=config.username,
                    password=config.password,
                    dsn=f"{config.host}:{config.port or 1521}/{config.database}",
                )
                cur = conn.cursor()
                cur.execute("SELECT count(*), COALESCE(SUM(num_rows), 0) FROM user_tables WHERE table_name NOT LIKE '%$%'")
                row = cur.fetchone()
                cur.close()
                conn.close()
                return {"tables": int(row[0] or 0), "rows": int(row[1] or 0)}
            except Exception:
                return {"tables": 0, "rows": 0}

        return await asyncio.to_thread(_query)

    # ── Checksum Helper ────────────────────────────────────
    def _checksum_file(self, path: Path | str) -> str:
        """SHA256 checksum of backup file."""
        return compute_sha256(path)
