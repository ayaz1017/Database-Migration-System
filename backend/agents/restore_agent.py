import asyncio
import gzip
import hashlib
import json
import os
import re
import shutil
import uuid
from datetime import datetime as dt
from pathlib import Path
from typing import Any, Dict, Optional
from structlog import get_logger

from backend.database import db, async_log_security_audit
from backend.models import DBConfig
from backend.services.backup_runner import get_backup_root, normalize_dialect

logger = get_logger()


def _split_sql_statements(sql_text: str) -> list[str]:
    """
    Split a SQL script into individual statements while respecting single-quoted
    strings, double-quoted identifiers, backticks, line comments, and block comments.
    """
    statements: list[str] = []
    buf: list[str] = []
    i = 0
    n = len(sql_text)
    in_single = False
    in_double = False
    in_backtick = False
    in_line_comment = False
    in_block_comment = False

    while i < n:
        ch = sql_text[i]
        nxt = sql_text[i + 1] if i + 1 < n else ""

        if in_line_comment:
            buf.append(ch)
            if ch == "\n":
                in_line_comment = False
            i += 1
            continue

        if in_block_comment:
            buf.append(ch)
            if ch == "*" and nxt == "/":
                buf.append("/")
                in_block_comment = False
                i += 2
                continue
            i += 1
            continue

        if not in_single and not in_double and not in_backtick:
            if ch == "-" and nxt == "-":
                in_line_comment = True
                buf.append(ch)
                buf.append(nxt)
                i += 2
                continue
            if ch == "/" and nxt == "*":
                in_block_comment = True
                buf.append(ch)
                buf.append(nxt)
                i += 2
                continue

        if ch == "'" and not in_double and not in_backtick:
            if in_single and nxt == "'":
                buf.append("''")
                i += 2
                continue
            if in_single and i > 0 and sql_text[i - 1] == "\\":
                # Check consecutive backslashes
                bs = 0
                k = i - 1
                while k >= 0 and sql_text[k] == "\\":
                    bs += 1
                    k -= 1
                if bs % 2 == 1:
                    buf.append(ch)
                    i += 1
                    continue
            in_single = not in_single
            buf.append(ch)
            i += 1
            continue

        if ch == '"' and not in_single and not in_backtick:
            in_double = not in_double
            buf.append(ch)
            i += 1
            continue

        if ch == "`" and not in_single and not in_double:
            in_backtick = not in_backtick
            buf.append(ch)
            i += 1
            continue

        if ch == ";" and not in_single and not in_double and not in_backtick:
            stmt = "".join(buf).strip()
            if stmt:
                statements.append(stmt)
            buf.clear()
            i += 1
            continue

        buf.append(ch)
        i += 1

    tail = "".join(buf).strip()
    if tail:
        statements.append(tail)
    return statements


class RestoreAgent:
    """
    Autonomous agent that restores database backups.
    Supports restoring to the original DB or a different target DB.
    """

    async def restore_backup(
        self,
        backup_id: str,
        target_config: DBConfig,
        org_id: str,
        user_id: str,
        drop_existing: bool = False,
        restore_id: Optional[str] = None,
    ) -> dict:
        """
        Restore a backup to a target DB.
        
        drop_existing: if True, drops all tables in target before 
        restoring (clean restore). If False, merges/inserts data.
        """
        restore_id = restore_id or str(uuid.uuid4())
        started_at = dt.utcnow()
        effective_org = org_id or "default_org"
        effective_user = user_id or "default_admin"

        # Get backup record, enforcing organization boundary
        backup = await db.fetchone(
            "SELECT * FROM backups WHERE id = ? AND org_id = ?",
            [backup_id, effective_org],
        )

        if not backup:
            raise ValueError(f"Backup {backup_id} not found for this organization")

        if backup["status"] != "completed":
            raise ValueError(f"Backup is not in completed state: {backup['status']}")

        backup_path = Path(backup["backup_path"])
        if not backup_path.exists():
            raise FileNotFoundError(f"Backup file not found on disk: {backup_path}")

        # Verify checksum before restoring
        current_checksum = self._checksum_file(backup_path)
        if current_checksum != backup["checksum"]:
            raise ValueError("Backup file checksum mismatch! File may be corrupted.")

        # Insert restore job record
        await db.execute(
            """
            INSERT INTO restore_jobs (
                id, org_id, user_id,
                backup_id, target_db_type,
                target_db_host, target_db_name,
                target_db_username, status,
                started_at
            ) VALUES (
                ?, ?, ?, ?, ?, ?, ?, ?, 
                'running', ?
            )
            """,
            [
                restore_id,
                effective_org,
                effective_user,
                backup_id,
                target_config.db_type,
                target_config.host,
                target_config.database,
                target_config.username,
                started_at.isoformat(),
            ],
        )

        await async_log_security_audit(
            event_type="restore_started",
            user_id=effective_user,
            org_id=effective_org,
            details=f"Restore job {restore_id} started for backup {backup_id} into {target_config.db_type}:{target_config.database}",
        )

        try:
            result = await self._restore_by_type(backup, target_config, drop_existing)

            duration = (dt.utcnow() - started_at).total_seconds()

            await db.execute(
                """
                UPDATE restore_jobs SET
                    status = 'completed',
                    completed_at = ?,
                    duration_seconds = ?,
                    rows_restored = ?,
                    tables_restored = ?
                WHERE id = ?
                """,
                [
                    dt.utcnow().isoformat(),
                    duration,
                    result.get("rows_restored", 0),
                    result.get("tables_restored", 0),
                    restore_id,
                ],
            )

            await async_log_security_audit(
                event_type="restore_completed",
                user_id=effective_user,
                org_id=effective_org,
                details=f"Restore job {restore_id} completed successfully ({result.get('rows_restored', 0)} rows, duration: {duration:.2f}s)",
            )

            return {
                "restore_id": restore_id,
                "status": "completed",
                "rows_restored": result.get("rows_restored", 0),
                "tables_restored": result.get("tables_restored", 0),
                "duration_seconds": duration,
            }

        except Exception as e:
            err_msg = str(e)
            await db.execute(
                """
                UPDATE restore_jobs SET
                    status = 'failed',
                    error_detail = ?,
                    completed_at = ?
                WHERE id = ?
                """,
                [err_msg, dt.utcnow().isoformat(), restore_id],
            )

            await async_log_security_audit(
                event_type="restore_failed",
                user_id=effective_user,
                org_id=effective_org,
                details=f"Restore job {restore_id} failed: {err_msg}",
            )
            raise

    async def _restore_by_type(self, backup: dict, target_config: DBConfig, drop_existing: bool) -> dict:
        """Route to correct restore method."""
        db_type = target_config.db_type.lower()
        backup_path = Path(backup["backup_path"])

        if db_type in ("postgres", "postgresql"):
            return await self._restore_postgres(backup_path, target_config, drop_existing)
        elif db_type == "mysql":
            return await self._restore_mysql(backup_path, target_config, drop_existing)
        elif db_type == "mssql":
            return await self._restore_mssql(backup_path, target_config, drop_existing)
        elif db_type == "oracle":
            return await self._restore_oracle(backup_path, target_config, drop_existing)
        else:
            raise ValueError(f"Unsupported target DB type: {target_config.db_type}")

    # ── PostgreSQL Restore ─────────────────────────────────
    async def _restore_postgres(self, backup_path: Path, config: DBConfig, drop_existing: bool) -> dict:
        """Restore PostgreSQL from pg_dump, plain .sql, or JSON backup."""
        if str(backup_path).endswith(".json.gz"):
            return await self._restore_json_dump(backup_path, config, drop_existing)
        if str(backup_path).endswith(".sql") or self._is_plain_sql_gzip(backup_path):
            return await self._restore_sql_file(backup_path, config, drop_existing)

        pg_restore_path = shutil.which("pg_restore")
        psql_path = shutil.which("psql")

        env = os.environ.copy()
        if config.password:
            env["PGPASSWORD"] = config.password

        if not pg_restore_path:
            raise RuntimeError("pg_restore tool not found in system PATH. Install postgresql-client.")

        if drop_existing and psql_path:
            try:
                cmd_drop = [
                    psql_path,
                    "-h", config.host,
                    "-p", str(config.port or 5432),
                    "-U", config.username,
                    "-d", "postgres",
                    "-c", f'DROP DATABASE IF EXISTS "{config.database}";',
                ]
                cmd_create = [
                    psql_path,
                    "-h", config.host,
                    "-p", str(config.port or 5432),
                    "-U", config.username,
                    "-d", "postgres",
                    "-c", f'CREATE DATABASE "{config.database}";',
                ]
                for cmd in [cmd_drop, cmd_create]:
                    proc = await asyncio.create_subprocess_exec(
                        *cmd, env=env, stdout=asyncio.subprocess.PIPE, stderr=asyncio.subprocess.PIPE
                    )
                    await proc.communicate()
            except Exception:
                pass

        cmd = [
            pg_restore_path,
            "-h", config.host,
            "-p", str(config.port or 5432),
            "-U", config.username,
            "-d", config.database,
            "--verbose",
            "--no-password",
            "--clean" if drop_existing else "--if-exists",
            str(backup_path),
        ]

        proc = await asyncio.create_subprocess_exec(
            *cmd,
            env=env,
            stdout=asyncio.subprocess.PIPE,
            stderr=asyncio.subprocess.PIPE,
        )

        stdout, stderr = await asyncio.wait_for(proc.communicate(), timeout=3600)

        # returncode 0 or 1 is normal (1 is often non-fatal warnings on pre-existing roles)
        if proc.returncode not in (0, 1):
            raise RuntimeError(f"pg_restore failed: {stderr.decode(errors='replace')}")

        stats = await self._get_postgres_stats(config)
        return {
            "rows_restored": stats["rows"],
            "tables_restored": stats["tables"],
        }

    # ── MySQL Restore ──────────────────────────────────────
    async def _restore_mysql(self, backup_path: Path, config: DBConfig, drop_existing: bool) -> dict:
        """Restore MySQL from mysqldump, plain .sql, or JSON backup."""
        if str(backup_path).endswith(".json.gz"):
            return await self._restore_json_dump(backup_path, config, drop_existing)

        mysql_path = shutil.which("mysql")
        if not mysql_path:
            if str(backup_path).endswith((".sql", ".sql.gz")):
                return await self._restore_sql_file(backup_path, config, drop_existing)
            raise RuntimeError("mysql command line client not found in system PATH. Install default-mysql-client.")

        config_file = get_backup_root() / f".mysql_restore_config_{uuid.uuid4().hex[:6]}"
        config_file.parent.mkdir(parents=True, exist_ok=True)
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
            if drop_existing:
                def _recreate_db():
                    import mysql.connector
                    conn = mysql.connector.connect(
                        host=config.host,
                        port=config.port or 3306,
                        user=config.username,
                        password=config.password,
                    )
                    cur = conn.cursor()
                    cur.execute(f"DROP DATABASE IF EXISTS `{config.database}`")
                    cur.execute(f"CREATE DATABASE `{config.database}`")
                    cur.close()
                    conn.close()

                await asyncio.to_thread(_recreate_db)

            mysql_cmd = [
                mysql_path,
                f"--defaults-file={config_file}",
                config.database,
            ]

            mysql_proc = await asyncio.create_subprocess_exec(
                *mysql_cmd,
                stdin=asyncio.subprocess.PIPE,
                stdout=asyncio.subprocess.PIPE,
                stderr=asyncio.subprocess.PIPE,
            )

            def _stream_to_proc(pipe_in, file_path):
                if str(file_path).endswith(".gz"):
                    with gzip.open(file_path, "rb") as gz_in:
                        shutil.copyfileobj(gz_in, pipe_in)
                else:
                    with open(file_path, "rb") as raw_in:
                        shutil.copyfileobj(raw_in, pipe_in)
                pipe_in.close()

            await asyncio.to_thread(_stream_to_proc, mysql_proc.stdin, backup_path)
            stdout, stderr = await mysql_proc.communicate()

            if mysql_proc.returncode != 0:
                raise RuntimeError(f"mysql restore failed: {stderr.decode(errors='replace')}")

        finally:
            config_file.unlink(missing_ok=True)

        stats = await self._get_mysql_stats(config)
        return {
            "rows_restored": stats["rows"],
            "tables_restored": stats["tables"],
        }

    # ── MSSQL Restore ──────────────────────────────────────
    async def _restore_mssql(self, backup_path: Path, config: DBConfig, drop_existing: bool) -> dict:
        """Restore MSSQL from native .bak, plain .sql, or JSON backup."""
        if str(backup_path).endswith(".json.gz"):
            return await self._restore_json_dump(backup_path, config, drop_existing)
        if str(backup_path).endswith((".sql", ".sql.gz")):
            return await self._restore_sql_file(backup_path, config, drop_existing)

        def _do_restore():
            from backend.connectors.mssql import connect_mssql
            conn = connect_mssql(
                host=config.host,
                port=config.port or 1433,
                username=config.username,
                password=config.password,
                database="master",
                autocommit=True,
                timeout=60,
            )
            cur = conn.cursor()
            try:
                if drop_existing:
                    try:
                        cur.execute(f"ALTER DATABASE [{config.database}] SET SINGLE_USER WITH ROLLBACK IMMEDIATE")
                    except Exception:
                        pass

                abs_path = str(backup_path.resolve())
                cur.execute(f"""
                    RESTORE DATABASE [{config.database}]
                    FROM DISK = N'{abs_path}'
                    WITH REPLACE, RECOVERY
                """)
                while cur.nextset():
                    pass

                cur.execute(f"ALTER DATABASE [{config.database}] SET MULTI_USER")
            finally:
                cur.close()
                conn.close()

        await asyncio.to_thread(_do_restore)
        stats = await self._get_mssql_stats(config)
        return {
            "rows_restored": stats["rows"],
            "tables_restored": stats["tables"],
        }

    # ── Oracle Restore ─────────────────────────────────────
    async def _restore_oracle(self, backup_path: Path, config: DBConfig, drop_existing: bool) -> dict:
        """Restore Oracle from impdp, plain .sql, or JSON dump."""
        if str(backup_path).endswith(".json.gz"):
            return await self._restore_json_dump(backup_path, config, drop_existing)
        if str(backup_path).endswith((".sql", ".sql.gz")):
            return await self._restore_sql_file(backup_path, config, drop_existing)

        impdp_path = shutil.which("impdp")
        if not impdp_path:
            raise RuntimeError("impdp tool not found in PATH")

        dsn = f"{config.host}:{config.port or 1521}/{config.database}"
        cmd = [
            impdp_path,
            f"{config.username}/{config.password}@{dsn}",
            f"DUMPFILE={backup_path.name}",
            f"DIRECTORY=DATA_PUMP_DIR",
            "TABLE_EXISTS_ACTION=REPLACE" if drop_existing else "TABLE_EXISTS_ACTION=APPEND",
        ]

        proc = await asyncio.create_subprocess_exec(
            *cmd, stdout=asyncio.subprocess.PIPE, stderr=asyncio.subprocess.PIPE
        )
        stdout, stderr = await asyncio.wait_for(proc.communicate(), timeout=3600)
        if proc.returncode != 0:
            raise RuntimeError(f"impdp failed: {stderr.decode(errors='replace')}")

        stats = await self._get_oracle_stats(config)
        return {
            "rows_restored": stats["rows"],
            "tables_restored": stats["tables"],
        }

    # ── Generic JSON Dump Restore (Universal cross-platform) ──
    async def _restore_json_dump(self, backup_path: Path, config: DBConfig, drop_existing: bool) -> dict:
        """Universal restore from Fluxline compressed JSON dump."""
        def _execute():
            with gzip.open(backup_path, "rt", encoding="utf-8") as f:
                dump = json.load(f)

            tables = dump.get("tables", {})
            total_rows = 0
            tables_count = len(tables)

            db_type = config.db_type.lower()
            if db_type in ("postgres", "postgresql"):
                import psycopg2
                conn = psycopg2.connect(
                    host=config.host,
                    port=config.port or 5432,
                    user=config.username,
                    password=config.password,
                    dbname=config.database,
                )
                cur = conn.cursor()
                for table_name, data in tables.items():
                    columns = data.get("columns", [])
                    rows = data.get("rows", [])
                    if drop_existing:
                        cur.execute(f'TRUNCATE TABLE "{table_name}" CASCADE;')
                    if columns and rows:
                        col_names = ", ".join(f'"{c}"' for c in columns)
                        placeholders = ", ".join(["%s"] * len(columns))
                        query = f'INSERT INTO "{table_name}" ({col_names}) VALUES ({placeholders})'
                        cur.executemany(query, rows)
                    total_rows += len(rows)
                conn.commit()
                cur.close()
                conn.close()

            elif db_type == "mysql":
                import mysql.connector
                conn_cfg = {
                    "host": config.host,
                    "port": config.port or 3306,
                    "user": config.username,
                    "password": config.password,
                    "database": config.database,
                }
                try:
                    conn = mysql.connector.connect(**conn_cfg, use_pure=False)
                except Exception:
                    conn = mysql.connector.connect(**conn_cfg, use_pure=True)

                cur = conn.cursor()
                try:
                    cur.execute("SET SESSION bulk_insert_buffer_size = 268435456")
                    cur.execute("SET SESSION unique_checks = 0")
                    cur.execute("SET SESSION foreign_key_checks = 0")
                    for table_name, data in tables.items():
                        columns = data.get("columns", [])
                        rows = data.get("rows", [])
                        if drop_existing:
                            cur.execute(f"TRUNCATE TABLE `{table_name}`;")
                        if columns and rows:
                            col_names = ", ".join(f"`{c}`" for c in columns)
                            placeholders_row = "(" + ", ".join(["%s"] * len(columns)) + ")"
                            sub_batch_size = 3000
                            for i in range(0, len(rows), sub_batch_size):
                                batch = rows[i : i + sub_batch_size]
                                query = (
                                    f"INSERT INTO `{table_name}` ({col_names}) VALUES "
                                    + ", ".join([placeholders_row] * len(batch))
                                )
                                flat_data = tuple(val for row in batch for val in row)
                                cur.execute(query, flat_data)
                        total_rows += len(rows)
                    conn.commit()
                finally:
                    try:
                        cur.execute("SET SESSION unique_checks = 1")
                        cur.execute("SET SESSION foreign_key_checks = 1")
                    except Exception:
                        pass
                    cur.close()
                    conn.close()

            elif db_type == "mssql":
                from backend.connectors.mssql import connect_mssql
                conn = connect_mssql(
                    host=config.host,
                    port=config.port or 1433,
                    username=config.username,
                    password=config.password,
                    database=config.database,
                    timeout=30,
                )
                cur = conn.cursor()
                for table_name, data in tables.items():
                    columns = data.get("columns", [])
                    rows = data.get("rows", [])
                    if drop_existing:
                        cur.execute(f"DELETE FROM [{table_name}];")
                    if columns and rows:
                        col_names = ", ".join(f"[{c}]" for c in columns)
                        placeholders = ", ".join(["?"] * len(columns))
                        query = f"INSERT INTO [{table_name}] ({col_names}) VALUES ({placeholders})"
                        cur.executemany(query, rows)
                    total_rows += len(rows)
                conn.commit()
                cur.close()
                conn.close()

            elif db_type == "oracle":
                import oracledb
                conn = oracledb.connect(
                    user=config.username,
                    password=config.password,
                    dsn=f"{config.host}:{config.port or 1521}/{config.database}",
                )
                cur = conn.cursor()
                for table_name, data in tables.items():
                    columns = data.get("columns", [])
                    rows = data.get("rows", [])
                    if drop_existing:
                        cur.execute(f'TRUNCATE TABLE "{table_name}"')
                    if columns and rows:
                        col_names = ", ".join(f'"{c}"' for c in columns)
                        placeholders = ", ".join([f":{i+1}" for i in range(len(columns))])
                        query = f'INSERT INTO "{table_name}" ({col_names}) VALUES ({placeholders})'
                        cur.executemany(query, rows)
                    total_rows += len(rows)
                conn.commit()
                cur.close()
                conn.close()

            return {"tables_restored": tables_count, "rows_restored": total_rows}

        return await asyncio.to_thread(_execute)

    def _is_plain_sql_gzip(self, path: Path) -> bool:
        """Return True if a .sql.gz file contains plain text SQL rather than PGDMP custom format."""
        if not str(path).endswith(".sql.gz"):
            return False
        try:
            with gzip.open(path, "rb") as f:
                header = f.read(16)
            return not header.startswith(b"PGDMP")
        except Exception:
            return False

    async def _restore_sql_file(self, backup_path: Path, config: DBConfig, drop_existing: bool) -> dict:
        """Execute a plain .sql or gzipped .sql.gz snapshot against the target database."""
        norm = normalize_dialect(config.db_type)

        def _execute() -> dict:
            if str(backup_path).endswith(".gz"):
                with gzip.open(backup_path, "rt", encoding="utf-8", errors="replace") as f:
                    sql_text = f.read()
            else:
                sql_text = backup_path.read_text(encoding="utf-8", errors="replace")

            statements = _split_sql_statements(sql_text)
            rows_restored = 0
            tables_touched: set[str] = set()

            if norm == "mysql":
                import mysql.connector
                conn = mysql.connector.connect(
                    host=config.host,
                    port=config.port or 3306,
                    user=config.username,
                    password=config.password,
                    database=config.database,
                )
                cur = conn.cursor()
                try:
                    for stmt in statements:
                        upper = stmt.lstrip().upper()
                        if not drop_existing and upper.startswith("DROP TABLE"):
                            continue
                        cur.execute(stmt)
                        if upper.startswith("INSERT"):
                            rows_restored += max(cur.rowcount, 0)
                        elif upper.startswith("CREATE TABLE"):
                            m = re.search(r"CREATE\s+TABLE\s+[`\"[]?([A-Za-z0-9_]+)", stmt, re.IGNORECASE)
                            if m:
                                tables_touched.add(m.group(1))
                    conn.commit()
                finally:
                    cur.close()
                    conn.close()
            elif norm == "postgresql":
                import psycopg2
                conn = psycopg2.connect(
                    host=config.host,
                    port=config.port or 5432,
                    user=config.username,
                    password=config.password,
                    dbname=config.database,
                )
                cur = conn.cursor()
                try:
                    for stmt in statements:
                        upper = stmt.lstrip().upper()
                        if not drop_existing and upper.startswith("DROP TABLE"):
                            continue
                        cur.execute(stmt)
                        if upper.startswith("INSERT"):
                            rows_restored += max(cur.rowcount, 0)
                        elif upper.startswith("CREATE TABLE"):
                            m = re.search(r'CREATE\s+TABLE\s+"?([A-Za-z0-9_]+)"?', stmt, re.IGNORECASE)
                            if m:
                                tables_touched.add(m.group(1))
                    conn.commit()
                finally:
                    cur.close()
                    conn.close()
            elif norm == "mssql":
                from backend.connectors.mssql import connect_mssql
                conn = connect_mssql(
                    host=config.host,
                    port=config.port or 1433,
                    username=config.username,
                    password=config.password,
                    database=config.database,
                    autocommit=True,
                )
                cur = conn.cursor()
                try:
                    for stmt in statements:
                        upper = stmt.lstrip().upper()
                        if not drop_existing and ("DROP TABLE" in upper):
                            continue
                        cur.execute(stmt)
                        if upper.startswith("INSERT"):
                            rows_restored += max(cur.rowcount, 0)
                        elif upper.startswith("CREATE TABLE"):
                            m = re.search(r"CREATE\s+TABLE\s+(?:\[[^\]]+\]\.)?\[?([A-Za-z0-9_]+)", stmt, re.IGNORECASE)
                            if m:
                                tables_touched.add(m.group(1))
                finally:
                    cur.close()
                    conn.close()
            elif norm == "oracle":
                import oracledb
                conn = oracledb.connect(
                    user=config.username,
                    password=config.password,
                    dsn=f"{config.host}:{config.port or 1521}/{config.database}",
                )
                cur = conn.cursor()
                try:
                    for stmt in statements:
                        upper = stmt.lstrip().upper()
                        if upper.startswith("DROP TABLE"):
                            if not drop_existing:
                                continue
                            try:
                                cur.execute(stmt)
                            except Exception:
                                continue
                        else:
                            cur.execute(stmt)
                            if upper.startswith("INSERT"):
                                rows_restored += max(cur.rowcount, 0)
                            elif upper.startswith("CREATE TABLE"):
                                m = re.search(r'CREATE\s+TABLE\s+"?([A-Za-z0-9_]+)"?', stmt, re.IGNORECASE)
                                if m:
                                    tables_touched.add(m.group(1))
                    conn.commit()
                finally:
                    cur.close()
                    conn.close()
            else:
                raise ValueError(f"Unsupported SQL restore dialect: {config.db_type}")

            return {"tables_restored": len(tables_touched), "rows_restored": rows_restored}

        return await asyncio.to_thread(_execute)

    # ── Database Stats Helpers ─────────────────────────────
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
        sha256 = hashlib.sha256()
        with open(path, "rb") as f:
            for chunk in iter(lambda: f.read(65536), b""):
                sha256.update(chunk)
        return sha256.hexdigest()
