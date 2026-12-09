"""
Dialect-agnostic database backup runner for Fluxline.

Dispatches native CLI/SQL dump utilities (`mysqldump`, `pg_dump`, `sqlcmd`
`BACKUP DATABASE`, `expdp`) and automatically falls back to deterministic
Python-driven SQL schema + data snapshots when CLI binaries or server-side
filesystem permissions are unavailable.
"""

from __future__ import annotations

import asyncio
import datetime
import decimal
import gzip
import hashlib
import json
import math
import os
import re
import shutil
import subprocess
from pathlib import Path
from typing import Any, Callable, Dict, Iterable, List, Optional, Tuple

from structlog import get_logger

from backend.database.config import PROJECT_ROOT
from backend.models import DBConfig

logger = get_logger()


def get_backup_root() -> Path:
    """Resolve the persistent backup directory (defaults to `<repo>/data/backups`)."""
    raw = (os.environ.get("BACKUP_DIR") or "").strip()
    if not raw:
        root = PROJECT_ROOT / "data" / "backups"
    else:
        p = Path(raw)
        root = p if p.is_absolute() else (PROJECT_ROOT / p).resolve()
    root.mkdir(parents=True, exist_ok=True)
    return root


def normalize_dialect(dialect: str) -> str:
    """Canonical lowercase dialect token (`mysql`, `postgresql`, `mssql`, `oracle`)."""
    d = (dialect or "").strip().lower()
    if d in ("postgres", "postgresql", "pg"):
        return "postgresql"
    if d in ("mssql", "sqlserver", "sql_server"):
        return "mssql"
    if d in ("mysql", "mariadb"):
        return "mysql"
    if d in ("oracle", "ora"):
        return "oracle"
    return d


def dialect_aliases(dialect: str) -> Tuple[str, ...]:
    """Return stored db_type aliases matching the requested dialect."""
    norm = normalize_dialect(dialect)
    if norm == "postgresql":
        return ("postgres", "postgresql")
    if norm == "mssql":
        return ("mssql", "sqlserver")
    return (norm,)


def compute_sha256(path: Path | str) -> str:
    """Compute hex SHA-256 checksum for a file."""
    sha256 = hashlib.sha256()
    with open(path, "rb") as f:
        for chunk in iter(lambda: f.read(65536), b""):
            sha256.update(chunk)
    return sha256.hexdigest()


def _escape_sql_string(value: str, dialect: str) -> str:
    """Escape string literal safely per SQL dialect."""
    if dialect == "mysql":
        escaped = (
            value.replace("\\", "\\\\")
            .replace("\x00", "\\0")
            .replace("\n", "\\n")
            .replace("\r", "\\r")
            .replace("'", "''")
        )
        return f"'{escaped}'"
    return "'" + value.replace("'", "''") + "'"


def format_sql_literal(val: Any, dialect: str) -> str:
    """Format a Python DB value as a dialect-valid SQL literal."""
    if val is None:
        return "NULL"
    # Handle Oracle LOB objects cleanly if not already materialized
    if hasattr(val, "read") and callable(val.read):
        val = val.read()
        if val is None:
            return "NULL"
    if isinstance(val, bool):
        if dialect == "postgresql":
            return "TRUE" if val else "FALSE"
        return "1" if val else "0"
    if isinstance(val, int):
        return str(val)
    if isinstance(val, float):
        if math.isnan(val) or math.isinf(val):
            return "NULL"
        return repr(val)
    if isinstance(val, decimal.Decimal):
        if val.is_nan() or val.is_infinite():
            return "NULL"
        return str(val)
    if isinstance(val, (bytes, bytearray, memoryview)):
        raw = bytes(val)
        hex_str = raw.hex()
        if dialect == "mysql":
            return f"X'{hex_str}'" if hex_str else "X''"
        if dialect == "postgresql":
            return f"E'\\\\x{hex_str}'"
        if dialect == "mssql":
            return f"0x{hex_str}" if hex_str else "0x"
        if dialect == "oracle":
            return f"HEXTORAW('{hex_str.upper()}')" if hex_str else "NULL"
        return f"'{hex_str}'"
    if isinstance(val, datetime.datetime):
        iso = val.strftime("%Y-%m-%d %H:%M:%S.%f").rstrip("0").rstrip(".") if val.microsecond else val.strftime("%Y-%m-%d %H:%M:%S")
        if dialect == "oracle":
            return f"TO_TIMESTAMP('{iso[:19]}', 'YYYY-MM-DD HH24:MI:SS')"
        return f"'{iso}'"
    if isinstance(val, datetime.date):
        if dialect == "oracle":
            return f"TO_DATE('{val.strftime('%Y-%m-%d')}', 'YYYY-MM-DD')"
        return f"'{val.strftime('%Y-%m-%d')}'"
    if isinstance(val, datetime.time):
        return f"'{val.strftime('%H:%M:%S')}'"
    if isinstance(val, datetime.timedelta):
        return _escape_sql_string(str(val), dialect)
    if isinstance(val, (dict, list)):
        return _escape_sql_string(json.dumps(val, default=str), dialect)
    return _escape_sql_string(str(val), dialect)


def _quote_ident(name: str, dialect: str) -> str:
    if dialect == "mysql":
        return f"`{name.replace('`', '``')}`"
    if dialect == "mssql":
        return f"[{name.replace(']', ']]')}]"
    return '"' + name.replace('"', '""') + '"'


def _write_insert_batches(
    out_file,
    table_ref: str,
    columns: List[str],
    rows: List[Tuple[Any, ...]],
    dialect: str,
    batch_size: int = 250,
) -> None:
    if not rows or not columns:
        return
    col_list = ", ".join(_quote_ident(c, dialect) for c in columns)
    if dialect == "oracle":
        for row in rows:
            vals = ", ".join(format_sql_literal(v, dialect) for v in row)
            out_file.write(f"INSERT INTO {table_ref} ({col_list}) VALUES ({vals});\n")
        return

    for i in range(0, len(rows), batch_size):
        chunk = rows[i : i + batch_size]
        tuples_sql = []
        for row in chunk:
            vals = ", ".join(format_sql_literal(v, dialect) for v in row)
            tuples_sql.append(f"({vals})")
        out_file.write(f"INSERT INTO {table_ref} ({col_list}) VALUES\n  " + ",\n  ".join(tuples_sql) + ";\n")


def _coerce_config(connection_config: DBConfig | Dict[str, Any], dialect: str) -> DBConfig:
    if isinstance(connection_config, DBConfig):
        return connection_config
    cfg = dict(connection_config)
    cfg.setdefault("db_type", dialect)
    return DBConfig(**cfg)


# ── MySQL ────────────────────────────────────────────────────────────────────

async def _backup_mysql(
    config: DBConfig,
    output_path: Path,
    progress_callback: Optional[Callable[[str], None]] = None,
) -> Dict[str, Any]:
    is_gzip = output_path.name.endswith(".sql.gz")
    mysqldump_path = shutil.which("mysqldump")

    if mysqldump_path:
        if progress_callback:
            progress_callback(f"Running mysqldump (--single-transaction) for '{config.database}'...")
        cnf_file = output_path.parent / f".mysql_cnf_{output_path.stem}"
        cnf_file.write_text(
            f"[client]\nhost={config.host}\nport={config.port or 3306}\n"
            f"user={config.username}\npassword=\"{config.password}\"\n",
            encoding="utf-8",
        )
        try:
            try:
                cnf_file.chmod(0o600)
            except Exception:
                pass

            cmd = [
                mysqldump_path,
                f"--defaults-file={cnf_file}",
                "--single-transaction",
                "--quick",
                "--routines",
                "--triggers",
                "--events",
                "--hex-blob",
                "--add-drop-table",
                config.database,
            ]
            proc = await asyncio.create_subprocess_exec(
                *cmd,
                stdout=asyncio.subprocess.PIPE,
                stderr=asyncio.subprocess.PIPE,
            )

            def _write_stream():
                if is_gzip:
                    with open(output_path, "wb") as raw_out:
                        with gzip.GzipFile(fileobj=raw_out, mode="wb", compresslevel=4) as gz_out:
                            shutil.copyfileobj(proc.stdout, gz_out)
                else:
                    with open(output_path, "wb") as raw_out:
                        shutil.copyfileobj(proc.stdout, raw_out)

            await asyncio.to_thread(_write_stream)
            stderr_out = await proc.stderr.read()
            await proc.wait()
            if proc.returncode != 0:
                raise RuntimeError(f"mysqldump failed: {stderr_out.decode(errors='replace')}")

            stats = await _get_mysql_stats(config)
            return {
                "path": str(output_path.resolve()),
                "size_bytes": output_path.stat().st_size,
                "tables_count": stats["tables"],
                "rows_count": stats["rows"],
                "format": "mysqldump",
            }
        finally:
            cnf_file.unlink(missing_ok=True)

    if progress_callback:
        progress_callback(f"mysqldump unavailable; exporting MySQL SQL snapshot for '{config.database}'...")

    def _export_sql() -> Tuple[int, int]:
        import mysql.connector

        conn = mysql.connector.connect(
            host=config.host,
            port=config.port or 3306,
            user=config.username,
            password=config.password,
            database=config.database,
            connection_timeout=15,
        )
        cur = conn.cursor()
        try:
            cur.execute(
                """
                SELECT table_name
                FROM information_schema.tables
                WHERE table_schema = %s AND table_type = 'BASE TABLE'
                ORDER BY table_name
                """,
                (config.database,),
            )
            tables = [r[0] for r in cur.fetchall()]

            opener = gzip.open if is_gzip else open
            total_rows = 0
            with opener(output_path, "wt", encoding="utf-8") as f:
                f.write(f"-- Fluxline MySQL Snapshot\n-- Database: {config.database}\n-- Exported: {datetime.datetime.utcnow().isoformat()}Z\n\n")
                f.write("SET FOREIGN_KEY_CHECKS=0;\n\n")
                for table in tables:
                    quoted = _quote_ident(table, "mysql")
                    cur.execute(f"SHOW CREATE TABLE {quoted}")
                    ddl_row = cur.fetchone()
                    create_sql = ddl_row[1] if ddl_row and len(ddl_row) > 1 else ""
                    f.write(f"DROP TABLE IF EXISTS {quoted};\n")
                    if create_sql:
                        f.write(f"{create_sql};\n\n")

                    cur.execute(f"SELECT * FROM {quoted}")
                    columns = [d[0] for d in cur.description]
                    while True:
                        batch = cur.fetchmany(2000)
                        if not batch:
                            break
                        _write_insert_batches(f, quoted, columns, batch, "mysql")
                        total_rows += len(batch)
                    f.write("\n")

                cur.execute(
                    """
                    SELECT table_name
                    FROM information_schema.views
                    WHERE table_schema = %s
                    ORDER BY table_name
                    """,
                    (config.database,),
                )
                for (view_name,) in cur.fetchall():
                    try:
                        cur.execute(f"SHOW CREATE VIEW {_quote_ident(view_name, 'mysql')}")
                        vrow = cur.fetchone()
                        if vrow and len(vrow) > 1:
                            f.write(f"DROP VIEW IF EXISTS {_quote_ident(view_name, 'mysql')};\n{vrow[1]};\n\n")
                    except Exception:
                        pass

                f.write("SET FOREIGN_KEY_CHECKS=1;\n")
            return len(tables), total_rows
        finally:
            cur.close()
            conn.close()

    tables_count, rows_count = await asyncio.to_thread(_export_sql)
    return {
        "path": str(output_path.resolve()),
        "size_bytes": output_path.stat().st_size,
        "tables_count": tables_count,
        "rows_count": rows_count,
        "format": "sql_snapshot",
    }


async def _get_mysql_stats(config: DBConfig) -> Dict[str, int]:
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
            cur.execute(
                """
                SELECT COUNT(*), COALESCE(SUM(TABLE_ROWS), 0)
                FROM information_schema.tables
                WHERE table_schema = %s AND table_type = 'BASE TABLE'
                """,
                (config.database,),
            )
            row = cur.fetchone()
            cur.close()
            conn.close()
            return {"tables": int(row[0] or 0), "rows": int(row[1] or 0)}
        except Exception:
            return {"tables": 0, "rows": 0}

    return await asyncio.to_thread(_query)


# ── PostgreSQL ───────────────────────────────────────────────────────────────

def _pg_col_type_sql(col: Tuple[Any, ...]) -> str:
    _, data_type, udt_name, char_len, num_prec, num_scale, _, _ = col
    dt_lower = (data_type or "").lower()
    if dt_lower in ("character varying", "varchar"):
        return f"VARCHAR({char_len})" if char_len else "VARCHAR"
    if dt_lower in ("character", "char"):
        return f"CHAR({char_len})" if char_len else "CHAR(1)"
    if dt_lower in ("numeric", "decimal") and num_prec:
        return f"NUMERIC({num_prec},{num_scale or 0})"
    if dt_lower == "array" and udt_name:
        base = udt_name.lstrip("_")
        return f"{base}[]"
    if dt_lower == "user-defined" and udt_name:
        return udt_name
    return (data_type or "TEXT").upper()


async def _backup_postgresql(
    config: DBConfig,
    output_path: Path,
    progress_callback: Optional[Callable[[str], None]] = None,
) -> Dict[str, Any]:
    is_custom = output_path.suffix.lower() == ".dump"
    is_gzip = output_path.name.endswith(".sql.gz")
    pg_dump_path = shutil.which("pg_dump")

    if pg_dump_path:
        if progress_callback:
            progress_callback(f"Running pg_dump for '{config.database}'...")
        env = os.environ.copy()
        if config.password:
            env["PGPASSWORD"] = config.password

        if is_custom:
            cmd = [
                pg_dump_path,
                "-h", config.host,
                "-p", str(config.port or 5432),
                "-U", config.username,
                "-d", config.database,
                "--no-password",
                "--format=custom",
                "--compress=9",
                "-f", str(output_path),
            ]
            proc = await asyncio.create_subprocess_exec(*cmd, env=env, stdout=asyncio.subprocess.PIPE, stderr=asyncio.subprocess.PIPE)
            _, stderr = await asyncio.wait_for(proc.communicate(), timeout=3600)
        elif is_gzip:
            cmd = [
                pg_dump_path,
                "-h", config.host,
                "-p", str(config.port or 5432),
                "-U", config.username,
                "-d", config.database,
                "--no-password",
                "--format=plain",
                "--no-owner",
                "--no-privileges",
                "--clean",
                "--if-exists",
            ]
            proc = await asyncio.create_subprocess_exec(*cmd, env=env, stdout=asyncio.subprocess.PIPE, stderr=asyncio.subprocess.PIPE)

            def _gzip_pg():
                with open(output_path, "wb") as f_out:
                    with gzip.GzipFile(fileobj=f_out, mode="wb", compresslevel=4) as gz:
                        shutil.copyfileobj(proc.stdout, gz)

            await asyncio.to_thread(_gzip_pg)
            stderr = await proc.stderr.read()
            await proc.wait()
        else:
            cmd = [
                pg_dump_path,
                "-h", config.host,
                "-p", str(config.port or 5432),
                "-U", config.username,
                "-d", config.database,
                "--no-password",
                "--format=plain",
                "--no-owner",
                "--no-privileges",
                "--clean",
                "--if-exists",
                "-f", str(output_path),
            ]
            proc = await asyncio.create_subprocess_exec(*cmd, env=env, stdout=asyncio.subprocess.PIPE, stderr=asyncio.subprocess.PIPE)
            _, stderr = await asyncio.wait_for(proc.communicate(), timeout=3600)

        if proc.returncode != 0:
            raise RuntimeError(f"pg_dump failed: {stderr.decode(errors='replace')}")

        stats = await _get_postgres_stats(config)
        return {
            "path": str(output_path.resolve()),
            "size_bytes": output_path.stat().st_size,
            "tables_count": stats["tables"],
            "rows_count": stats["rows"],
            "format": "pg_dump",
        }

    if progress_callback:
        progress_callback(f"pg_dump unavailable; exporting PostgreSQL SQL snapshot for '{config.database}'...")

    def _export_sql() -> Tuple[int, int]:
        import psycopg2

        conn = psycopg2.connect(
            host=config.host,
            port=config.port or 5432,
            user=config.username,
            password=config.password,
            dbname=config.database,
            connect_timeout=15,
        )
        cur = conn.cursor()
        try:
            cur.execute(
                """
                SELECT table_name
                FROM information_schema.tables
                WHERE table_schema = 'public' AND table_type = 'BASE TABLE'
                ORDER BY table_name
                """
            )
            tables = [r[0] for r in cur.fetchall()]

            opener = gzip.open if is_gzip else open
            total_rows = 0
            with opener(output_path, "wt", encoding="utf-8") as f:
                f.write(f"-- Fluxline PostgreSQL Snapshot\n-- Database: {config.database}\n-- Exported: {datetime.datetime.utcnow().isoformat()}Z\n\n")
                for table in tables:
                    cur.execute(
                        """
                        SELECT column_name, data_type, udt_name, character_maximum_length,
                               numeric_precision, numeric_scale, is_nullable, column_default
                        FROM information_schema.columns
                        WHERE table_schema = 'public' AND table_name = %s
                        ORDER BY ordinal_position
                        """,
                        (table,),
                    )
                    cols = cur.fetchall()
                    cur.execute(
                        """
                        SELECT a.attname
                        FROM pg_index i
                        JOIN pg_attribute a ON a.attrelid = i.indrelid AND a.attnum = ANY(i.indkey)
                        JOIN pg_class c ON c.oid = i.indrelid
                        JOIN pg_namespace n ON n.oid = c.relnamespace
                        WHERE n.nspname = 'public' AND c.relname = %s AND i.indisprimary
                        ORDER BY array_position(i.indkey, a.attnum)
                        """,
                        (table,),
                    )
                    pks = [r[0] for r in cur.fetchall()]

                    quoted = _quote_ident(table, "postgresql")
                    f.write(f"DROP TABLE IF EXISTS {quoted} CASCADE;\n")
                    col_defs = []
                    for col in cols:
                        c_name = _quote_ident(col[0], "postgresql")
                        c_type = _pg_col_type_sql(col)
                        c_null = " NOT NULL" if col[6] == "NO" else ""
                        c_def = ""
                        if col[7] and not str(col[7]).startswith("nextval("):
                            c_def = f" DEFAULT {col[7]}"
                        elif col[7] and "nextval(" in str(col[7]):
                            c_type = "BIGSERIAL" if "bigint" in col[1].lower() else "SERIAL"
                        col_defs.append(f"  {c_name} {c_type}{c_def}{c_null}")
                    if pks:
                        pk_cols = ", ".join(_quote_ident(pk, "postgresql") for pk in pks)
                        col_defs.append(f"  PRIMARY KEY ({pk_cols})")
                    f.write(f"CREATE TABLE {quoted} (\n" + ",\n".join(col_defs) + "\n);\n\n")

                    cur.execute(f"SELECT * FROM {quoted}")
                    col_names = [d[0] for d in cur.description]
                    while True:
                        batch = cur.fetchmany(2000)
                        if not batch:
                            break
                        _write_insert_batches(f, quoted, col_names, batch, "postgresql")
                        total_rows += len(batch)
                    f.write("\n")
            return len(tables), total_rows
        finally:
            cur.close()
            conn.close()

    tables_count, rows_count = await asyncio.to_thread(_export_sql)
    return {
        "path": str(output_path.resolve()),
        "size_bytes": output_path.stat().st_size,
        "tables_count": tables_count,
        "rows_count": rows_count,
        "format": "sql_snapshot",
    }


async def _get_postgres_stats(config: DBConfig) -> Dict[str, int]:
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
            cur.execute(
                """
                SELECT count(*)
                FROM information_schema.tables
                WHERE table_schema NOT IN ('pg_catalog', 'information_schema')
                  AND table_type = 'BASE TABLE'
                """
            )
            tables = cur.fetchone()[0] or 0
            cur.execute("SELECT COALESCE(SUM(n_live_tup), 0) FROM pg_stat_user_tables")
            rows = cur.fetchone()[0] or 0
            cur.close()
            conn.close()
            return {"tables": int(tables), "rows": int(rows)}
        except Exception:
            return {"tables": 0, "rows": 0}

    return await asyncio.to_thread(_query)


# ── MSSQL ────────────────────────────────────────────────────────────────────

async def _backup_mssql(
    config: DBConfig,
    output_path: Path,
    progress_callback: Optional[Callable[[str], None]] = None,
) -> Dict[str, Any]:
    if output_path.suffix.lower() == ".bak":
        bak_path = output_path.resolve()
        sqlcmd_path = shutil.which("sqlcmd")
        try:
            if progress_callback:
                progress_callback(f"Attempting MSSQL BACKUP DATABASE for '{config.database}'...")
            if sqlcmd_path:
                server = f"{config.host},{config.port or 1433}"
                bak_literal = str(bak_path).replace("'", "''")
                db_name = config.database.replace("]", "]]")
                tsql = (
                    f"BACKUP DATABASE [{db_name}] TO DISK = N'{bak_literal}' "
                    "WITH FORMAT, INIT, NAME = N'Fluxline Backup', SKIP, NOREWIND, NOUNLOAD;"
                )
                cmd = [sqlcmd_path, "-S", server, "-U", config.username, "-P", config.password, "-C", "-Q", tsql]
                proc = await asyncio.create_subprocess_exec(*cmd, stdout=asyncio.subprocess.PIPE, stderr=asyncio.subprocess.PIPE)
                _, stderr = await asyncio.wait_for(proc.communicate(), timeout=15.0)
                if proc.returncode != 0:
                    raise RuntimeError(stderr.decode(errors="replace") or "sqlcmd failed")
            else:
                def _native_bak():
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
                    cur = conn.cursor()
                    try:
                        bak_literal = str(bak_path).replace("'", "''")
                        db_name = config.database.replace("]", "]]")
                        cur.execute(
                            f"BACKUP DATABASE [{db_name}] TO DISK = N'{bak_literal}' "
                            "WITH FORMAT, INIT, NAME = N'Fluxline Backup', SKIP, NOREWIND, NOUNLOAD, COMPRESSION"
                        )
                        while cur.nextset():
                            pass
                    finally:
                        cur.close()
                        conn.close()

                await asyncio.wait_for(asyncio.to_thread(_native_bak), timeout=12.0)

            if bak_path.exists() and bak_path.stat().st_size > 0:
                stats = await _get_mssql_stats(config)
                return {
                    "path": str(bak_path),
                    "size_bytes": bak_path.stat().st_size,
                    "tables_count": stats["tables"],
                    "rows_count": stats["rows"],
                    "format": "mssql_bak",
                }
            raise FileNotFoundError("MSSQL BACKUP DATABASE did not produce a local .bak file")
        except Exception as exc:
            bak_path.unlink(missing_ok=True)
            logger.info("Native MSSQL .bak unavailable (%s); falling back to SQL snapshot.", exc)
            output_path = output_path.with_suffix(".sql")

    if progress_callback:
        progress_callback(f"Exporting MSSQL schema + data SQL snapshot for '{config.database}'...")

    def _export_sql() -> Tuple[int, int]:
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
        cur = conn.cursor()
        try:
            cur.execute(
                """
                SELECT TABLE_SCHEMA, TABLE_NAME
                FROM INFORMATION_SCHEMA.TABLES
                WHERE TABLE_TYPE = 'BASE TABLE'
                ORDER BY TABLE_SCHEMA, TABLE_NAME
                """
            )
            tables = cur.fetchall()
            total_rows = 0
            with open(output_path, "w", encoding="utf-8") as f:
                f.write(f"-- Fluxline MSSQL Snapshot\n-- Database: {config.database}\n-- Exported: {datetime.datetime.utcnow().isoformat()}Z\n\n")
                for schema, table in tables:
                    qualified = f"{_quote_ident(schema, 'mssql')}.{_quote_ident(table, 'mssql')}"
                    cur.execute(
                        """
                        SELECT COLUMN_NAME, DATA_TYPE, CHARACTER_MAXIMUM_LENGTH,
                               NUMERIC_PRECISION, NUMERIC_SCALE, IS_NULLABLE,
                               COLUMNPROPERTY(OBJECT_ID(?), COLUMN_NAME, 'IsIdentity')
                        FROM INFORMATION_SCHEMA.COLUMNS
                        WHERE TABLE_SCHEMA = ? AND TABLE_NAME = ?
                        ORDER BY ORDINAL_POSITION
                        """,
                        (f"{schema}.{table}", schema, table),
                    )
                    cols = cur.fetchall()
                    col_defs = []
                    has_identity = False
                    for c_name, d_type, char_len, n_prec, n_scale, is_null, is_ident in cols:
                        dt_u = d_type.upper()
                        if dt_u in ("VARCHAR", "NVARCHAR", "CHAR", "NCHAR", "VARBINARY", "BINARY"):
                            type_sql = f"{dt_u}({'MAX' if char_len == -1 else char_len})"
                        elif dt_u in ("DECIMAL", "NUMERIC") and n_prec:
                            type_sql = f"{dt_u}({n_prec},{n_scale or 0})"
                        else:
                            type_sql = dt_u
                        ident_sql = " IDENTITY(1,1)" if is_ident else ""
                        if is_ident:
                            has_identity = True
                        null_sql = " NOT NULL" if is_null == "NO" else " NULL"
                        col_defs.append(f"  {_quote_ident(c_name, 'mssql')} {type_sql}{ident_sql}{null_sql}")

                    f.write(f"IF OBJECT_ID(N'{schema}.{table}', N'U') IS NOT NULL DROP TABLE {qualified};\n")
                    f.write(f"CREATE TABLE {qualified} (\n" + ",\n".join(col_defs) + "\n);\n")

                    cur.execute(f"SELECT * FROM {qualified}")
                    col_names = [d[0] for d in cur.description]
                    wrote_any = False
                    while True:
                        batch = cur.fetchmany(2000)
                        if not batch:
                            break
                        if not wrote_any and has_identity:
                            f.write(f"SET IDENTITY_INSERT {qualified} ON;\n")
                        wrote_any = True
                        _write_insert_batches(f, qualified, col_names, batch, "mssql")
                        total_rows += len(batch)
                    if wrote_any and has_identity:
                        f.write(f"SET IDENTITY_INSERT {qualified} OFF;\n")
                    f.write("\n")
            return len(tables), total_rows
        finally:
            cur.close()
            conn.close()

    tables_count, rows_count = await asyncio.to_thread(_export_sql)
    return {
        "path": str(output_path.resolve()),
        "size_bytes": output_path.stat().st_size,
        "tables_count": tables_count,
        "rows_count": rows_count,
        "format": "sql_snapshot",
    }


async def _get_mssql_stats(config: DBConfig) -> Dict[str, int]:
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
            cur.execute(
                """
                SELECT COUNT(DISTINCT t.object_id), COALESCE(SUM(p.rows), 0)
                FROM sys.tables t
                JOIN sys.partitions p ON t.object_id = p.object_id AND p.index_id IN (0, 1)
                WHERE t.is_ms_shipped = 0
                """
            )
            row = cur.fetchone()
            cur.close()
            conn.close()
            return {"tables": int(row[0] or 0), "rows": int(row[1] or 0)}
        except Exception:
            return {"tables": 0, "rows": 0}

    return await asyncio.to_thread(_query)


# ── Oracle ───────────────────────────────────────────────────────────────────

async def _backup_oracle(
    config: DBConfig,
    output_path: Path,
    progress_callback: Optional[Callable[[str], None]] = None,
) -> Dict[str, Any]:
    if output_path.suffix.lower() == ".dmp":
        expdp_path = shutil.which("expdp")
        if expdp_path:
            try:
                dsn = f"{config.host}:{config.port or 1521}/{config.database}"
                cmd = [
                    expdp_path,
                    f"{config.username}/{config.password}@{dsn}",
                    f"DUMPFILE={output_path.name}",
                    "DIRECTORY=DATA_PUMP_DIR",
                    "FULL=Y",
                ]
                proc = await asyncio.create_subprocess_exec(*cmd, stdout=asyncio.subprocess.PIPE, stderr=asyncio.subprocess.PIPE)
                _, stderr = await asyncio.wait_for(proc.communicate(), timeout=3600)
                if proc.returncode == 0 and output_path.exists():
                    return {
                        "path": str(output_path.resolve()),
                        "size_bytes": output_path.stat().st_size,
                        "tables_count": 0,
                        "rows_count": 0,
                        "format": "expdp",
                    }
            except Exception as exc:
                logger.info("Oracle expdp unavailable/restricted (%s); falling back to SQL snapshot.", exc)
        output_path = output_path.with_suffix(".sql")

    if progress_callback:
        progress_callback(f"Exporting Oracle schema + data SQL snapshot for '{config.database}'...")

    def _export_sql() -> Tuple[int, int]:
        import oracledb

        conn = oracledb.connect(
            user=config.username,
            password=config.password,
            dsn=f"{config.host}:{config.port or 1521}/{config.database}",
        )
        cur = conn.cursor()
        try:
            cur.execute(
                """
                SELECT table_name
                FROM user_tables
                WHERE table_name NOT LIKE '%$%'
                ORDER BY table_name
                """
            )
            tables = [r[0] for r in cur.fetchall()]
            total_rows = 0
            with open(output_path, "w", encoding="utf-8") as f:
                f.write(f"-- Fluxline Oracle Snapshot\n-- Service: {config.database}\n-- Exported: {datetime.datetime.utcnow().isoformat()}Z\n\n")
                for table in tables:
                    quoted = _quote_ident(table, "oracle")
                    cur.execute(
                        """
                        SELECT column_name, data_type, data_length, data_precision, data_scale, nullable
                        FROM user_tab_columns
                        WHERE table_name = :1
                        ORDER BY column_id
                        """,
                        (table,),
                    )
                    cols = cur.fetchall()
                    col_defs = []
                    for c_name, d_type, d_len, d_prec, d_scale, nullable in cols:
                        dt_u = d_type.upper()
                        if dt_u in ("VARCHAR2", "NVARCHAR2", "CHAR", "NCHAR", "RAW"):
                            type_sql = f"{dt_u}({d_len})"
                        elif dt_u == "NUMBER" and d_prec:
                            type_sql = f"NUMBER({d_prec},{d_scale or 0})"
                        else:
                            type_sql = dt_u
                        null_sql = " NOT NULL" if nullable == "N" else ""
                        col_defs.append(f"  {_quote_ident(c_name, 'oracle')} {type_sql}{null_sql}")

                    f.write(f"DROP TABLE {quoted} CASCADE CONSTRAINTS;\n")
                    f.write(f"CREATE TABLE {quoted} (\n" + ",\n".join(col_defs) + "\n);\n\n")

                    cur.execute(f"SELECT * FROM {quoted}")
                    col_names = [d[0] for d in cur.description]
                    while True:
                        batch = cur.fetchmany(2000)
                        if not batch:
                            break
                        _write_insert_batches(f, quoted, col_names, batch, "oracle")
                        total_rows += len(batch)
                    f.write("\n")
            return len(tables), total_rows
        finally:
            cur.close()
            conn.close()

    tables_count, rows_count = await asyncio.to_thread(_export_sql)
    return {
        "path": str(output_path.resolve()),
        "size_bytes": output_path.stat().st_size,
        "tables_count": tables_count,
        "rows_count": rows_count,
        "format": "sql_snapshot",
    }


# ── Public Dispatcher ────────────────────────────────────────────────────────

async def run_dialect_backup(
    dialect: str,
    connection_config: DBConfig | Dict[str, Any],
    output_path: Path | str,
    progress_callback: Optional[Callable[[str], None]] = None,
) -> Dict[str, Any]:
    """
    Create a dialect-appropriate backup at `output_path`.

    Supports `mysql`, `postgresql` (`postgres`), `mssql`, and `oracle`.
    Automatically falls back from native CLI / `.bak` tools to clean `.sql`
    schema+data snapshots when binaries or filesystem writes are unavailable.
    """
    norm = normalize_dialect(dialect)
    config = _coerce_config(connection_config, dialect)
    dest = Path(output_path)
    dest.parent.mkdir(parents=True, exist_ok=True)

    if norm == "mysql":
        result = await _backup_mysql(config, dest, progress_callback=progress_callback)
    elif norm == "postgresql":
        result = await _backup_postgresql(config, dest, progress_callback=progress_callback)
    elif norm == "mssql":
        result = await _backup_mssql(config, dest, progress_callback=progress_callback)
    elif norm == "oracle":
        result = await _backup_oracle(config, dest, progress_callback=progress_callback)
    else:
        raise ValueError(f"Unsupported backup dialect: {dialect}")

    final_path = Path(result["path"])
    result["sha256"] = compute_sha256(final_path)
    result["size_bytes"] = final_path.stat().st_size
    result["dialect"] = dialect.lower()
    return result
