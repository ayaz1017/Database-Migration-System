"""
Automated End-to-End Smoke Test for Fluxline Migration + Pre/Post Backups.

Exercises:
  1. Source & target connection verification (`POST /api/test-db`)
  2. Triggering migration (`POST /api/migrate` with `auto_backup: true`)
  3. Live job log streaming & fail-fast status tracking
  4. Row-count match assertion (`50` test_users, `200` test_orders)
  5. SHA-256 data & validation parity assertion
  6. Pre-migration & Post-migration backup existence on disk + `/api/backups` check

Usage:
    backend\\venv\\Scripts\\python.exe scripts\\test_migration_e2e.py --source-dialect mysql --target-dialect postgresql
"""

from __future__ import annotations

import argparse
import datetime
import decimal
import hashlib
import json
import os
from pathlib import Path
import sys
import threading
import time
import urllib.error
import urllib.parse
import urllib.request

from dotenv import load_dotenv

REPO_ROOT = Path(__file__).resolve().parent.parent
if str(REPO_ROOT) not in sys.path:
    sys.path.insert(0, str(REPO_ROOT))

load_dotenv(REPO_ROOT / "backend" / ".env", override=False)

from scripts.seed_test_db import default_conn_params, normalize_dialect


def _api_db_type(dialect: str) -> str:
    norm = normalize_dialect(dialect)
    return "postgres" if norm == "postgresql" else norm


def _http_json(
    url: str,
    method: str = "GET",
    body: dict | None = None,
    headers: dict | None = None,
    timeout: float = 30.0,
) -> tuple[int, dict]:
    hdrs = dict(headers or {})
    data = None
    if body is not None:
        if hdrs.get("Content-Type") == "application/x-www-form-urlencoded":
            data = urllib.parse.urlencode(body).encode("utf-8")
        else:
            hdrs.setdefault("Content-Type", "application/json")
            data = json.dumps(body).encode("utf-8")
    req = urllib.request.Request(url, data=data, headers=hdrs, method=method)
    try:
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            raw = resp.read().decode("utf-8")
            return resp.status, (json.loads(raw) if raw else {})
    except urllib.error.HTTPError as err:
        raw = err.read().decode("utf-8", errors="replace")
        try:
            parsed = json.loads(raw)
        except Exception:
            parsed = {"raw": raw}
        raise RuntimeError(f"HTTP {err.code} from {method} {url}: {parsed}") from err


def _open_direct_conn(dialect: str, cfg: dict):
    norm = normalize_dialect(dialect)
    if norm == "mysql":
        import mysql.connector
        return mysql.connector.connect(
            host=cfg["host"],
            port=cfg["port"],
            user=cfg["user"],
            password=cfg["password"],
            database=cfg["database"],
        )
    if norm == "postgresql":
        import psycopg2
        return psycopg2.connect(
            host=cfg["host"],
            port=cfg["port"],
            user=cfg["user"],
            password=cfg["password"],
            dbname=cfg["database"],
        )
    if norm == "mssql":
        from backend.connectors.mssql import connect_mssql
        return connect_mssql(
            host=cfg["host"],
            port=cfg["port"],
            username=cfg["user"],
            password=cfg["password"],
            database=cfg["database"],
        )
    if norm == "oracle":
        import oracledb
        return oracledb.connect(
            user=cfg["user"],
            password=cfg["password"],
            dsn=f"{cfg['host']}:{cfg['port']}/{cfg['database']}",
        )
    raise ValueError(f"Unsupported dialect: {dialect}")


def _canonical_cell(val, col_name: str) -> str:
    if val is None:
        return "NULL"
    if hasattr(val, "read") and callable(val.read):
        val = val.read()
    # Normalize booleans vs TINYINT(1)/BIT (`is_active`, `is_paid`)
    if isinstance(val, bool):
        return "1" if val else "0"
    if col_name in ("is_active", "is_paid") and isinstance(val, int):
        return "1" if val else "0"
    if isinstance(val, decimal.Decimal):
        return f"{val:.2f}"
    if isinstance(val, float):
        return f"{val:.2f}"
    if isinstance(val, datetime.datetime):
        return val.strftime("%Y-%m-%d %H:%M:%S")
    if isinstance(val, datetime.date):
        return val.strftime("%Y-%m-%d")
    return str(val).strip()


def compute_table_sha256(dialect: str, cfg: dict, table_name: str, columns: list[str]) -> tuple[int, str]:
    """Query all rows ordered by `id` and compute a deterministic SHA-256 digest."""
    norm = normalize_dialect(dialect)
    conn = _open_direct_conn(norm, cfg)
    cur = conn.cursor()
    try:
        if norm == "mysql":
            cols_sql = ", ".join(f"`{c}`" for c in columns)
            cur.execute(f"SELECT {cols_sql} FROM `{table_name}` ORDER BY `id` ASC")
        elif norm == "mssql":
            cols_sql = ", ".join(f"[{c}]" for c in columns)
            cur.execute(f"SELECT {cols_sql} FROM [dbo].[{table_name}] ORDER BY [id] ASC")
        elif norm == "oracle":
            cols_sql = ", ".join(f'"{c.upper()}"' for c in columns)
            cur.execute(f'SELECT {cols_sql} FROM "{table_name.upper()}" ORDER BY "ID" ASC')
        else:
            cols_sql = ", ".join(f'"{c}"' for c in columns)
            cur.execute(f'SELECT {cols_sql} FROM "{table_name}" ORDER BY "id" ASC')

        rows = cur.fetchall()
        hasher = hashlib.sha256()
        for row in rows:
            canonical = "|".join(_canonical_cell(v, columns[idx]) for idx, v in enumerate(row))
            hasher.update((canonical + "\n").encode("utf-8"))
        return len(rows), hasher.hexdigest()
    finally:
        cur.close()
        conn.close()


def main() -> int:
    parser = argparse.ArgumentParser(description="Run end-to-end Fluxline migration & backup smoke test.")
    parser.add_argument("--api-url", default="http://127.0.0.1:8000")
    parser.add_argument("--email", default=os.getenv("E2E_USER_EMAIL", "admin@example.com"))
    parser.add_argument("--password", default=os.getenv("E2E_USER_PASSWORD", "admin"))
    parser.add_argument("--source-dialect", default="mysql")
    parser.add_argument("--target-dialect", default="postgresql")
    parser.add_argument("--source-db", default="fluxline_e2e_src")
    parser.add_argument("--target-db", default="fluxline_e2e_tgt")
    parser.add_argument("--source-host", default=None)
    parser.add_argument("--source-port", type=int, default=None)
    parser.add_argument("--source-user", default=None)
    parser.add_argument("--source-password", default=None)
    parser.add_argument("--target-host", default=None)
    parser.add_argument("--target-port", type=int, default=None)
    parser.add_argument("--target-user", default=None)
    parser.add_argument("--target-password", default=None)
    parser.add_argument("--expected-users", type=int, default=50)
    parser.add_argument("--expected-orders", type=int, default=200)
    parser.add_argument("--timeout", type=float, default=180.0)
    args = parser.parse_args()

    api_url = args.api_url.rstrip("/")
    src_dialect = normalize_dialect(args.source_dialect)
    tgt_dialect = normalize_dialect(args.target_dialect)

    src_cfg = default_conn_params(src_dialect, args.source_db)
    if args.source_host:
        src_cfg["host"] = args.source_host
    if args.source_port:
        src_cfg["port"] = args.source_port
    if args.source_user:
        src_cfg["user"] = args.source_user
    if args.source_password is not None:
        src_cfg["password"] = args.source_password

    tgt_cfg = default_conn_params(tgt_dialect, args.target_db)
    if args.target_host:
        tgt_cfg["host"] = args.target_host
    if args.target_port:
        tgt_cfg["port"] = args.target_port
    if args.target_user:
        tgt_cfg["user"] = args.target_user
    if args.target_password is not None:
        tgt_cfg["password"] = args.target_password

    src_conn_payload = {
        "db_type": _api_db_type(src_dialect),
        "host": src_cfg["host"],
        "port": src_cfg["port"],
        "username": src_cfg["user"],
        "password": src_cfg["password"],
        "database": src_cfg["database"],
    }
    tgt_conn_payload = {
        "db_type": _api_db_type(tgt_dialect),
        "host": tgt_cfg["host"],
        "port": tgt_cfg["port"],
        "username": tgt_cfg["user"],
        "password": tgt_cfg["password"],
        "database": tgt_cfg["database"],
    }

    print(f"[0/6] Checking backend health at {api_url} & authenticating...")
    status, health = _http_json(f"{api_url}/health")
    assert status == 200 and health.get("status") in ("ok", "healthy"), f"Unexpected /health: {health}"

    _, tok = _http_json(
        f"{api_url}/auth/login",
        method="POST",
        body={"username": args.email, "password": args.password},
        headers={"Content-Type": "application/x-www-form-urlencoded"},
    )
    auth_headers = {"Authorization": f"Bearer {tok['access_token']}"}
    print(f"      Authenticated as {args.email}.")

    print("[1/6] Verifying source & target connections...")
    _, s_test = _http_json(f"{api_url}/api/test-db", method="POST", body=src_conn_payload, headers=auth_headers)
    _, t_test = _http_json(f"{api_url}/api/test-db", method="POST", body=tgt_conn_payload, headers=auth_headers)
    print(f"      Source: {s_test['message']}")
    print(f"      Target: {t_test['message']}")

    _, discovered = _http_json(f"{api_url}/api/discover/tables", method="POST", body=src_conn_payload, headers=auth_headers)
    discovered_names = {t["name"].lower() for t in discovered.get("tables", [])}
    assert "test_users" in discovered_names and "test_orders" in discovered_names, (
        f"Expected test_users & test_orders in source schema; got {discovered_names}. Run seed_test_db.py first."
    )

    job_id = f"mig_e2e_{int(time.time())}"
    migrate_payload = {
        "id": job_id,
        "source": src_conn_payload,
        "target": tgt_conn_payload,
        "mode": "full_load",
        "auto_backup": True,
        "options": {
            "migrate_all_tables": True,
            "fk_dependency_mode": "auto_include",
            "migrate_data": True,
            "validate_after": True,
            "auto_fix": True,
            "auto_backup": True,
            "backup_before_migration": True,
            "backup_after_migration": True,
            "migrate_views": False,
            "migrate_procedures": False,
            "migrate_triggers": False,
        },
    }

    print(f"[2/6] Triggering migration {job_id} ({src_dialect} -> {tgt_dialect}) with auto_backup=true...")
    result_box: dict = {}
    error_box: list[BaseException] = []

    def _run_migrate():
        try:
            _, body = _http_json(
                f"{api_url}/api/migrate",
                method="POST",
                body=migrate_payload,
                headers=auth_headers,
                timeout=args.timeout,
            )
            result_box["payload"] = body
        except BaseException as exc:  # noqa: BLE001
            error_box.append(exc)

    worker = threading.Thread(target=_run_migrate, daemon=True)
    worker.start()

    print("[3/6] Polling migration logs & monitoring stages for fail-fast errors...")
    cursor_log_id = 0
    deadline = time.time() + args.timeout
    while worker.is_alive():
        if time.time() > deadline:
            raise TimeoutError(f"Migration {job_id} timed out after {args.timeout}s")
        try:
            _, log_resp = _http_json(
                f"{api_url}/api/migrations/{job_id}/logs?cursor={cursor_log_id}&page_size=50",
                headers=auth_headers,
            )
            for item in log_resp.get("items", []):
                msg = item.get("message") or item.get("step") or ""
                lvl = (item.get("level") or "INFO").upper()
                print(f"      [{lvl}] {msg}")
                if lvl == "ERROR" or (item.get("step") == "error"):
                    print(f"      [FAIL-FAST] Detected error log in stage stream: {msg}")
            cursor_log_id = log_resp.get("next_cursor", cursor_log_id)
        except Exception:
            pass
        time.sleep(0.6)

    worker.join(timeout=5.0)
    if error_box:
        raise RuntimeError(f"Migration API call failed: {error_box[0]}") from error_box[0]

    mig_res = result_box.get("payload") or {}
    # Fetch trailing logs cleanly
    try:
        _, tail_logs = _http_json(
            f"{api_url}/api/migrations/{job_id}/logs?cursor={cursor_log_id}&page_size=100",
            headers=auth_headers,
        )
        for item in tail_logs.get("items", []):
            msg = item.get("message") or item.get("step") or ""
            print(f"      [{(item.get('level') or 'INFO').upper()}] {msg}")
    except Exception:
        pass

    final_status = (mig_res.get("status") or "").lower()
    assert final_status in ("success", "completed"), f"Migration {job_id} failed: status={final_status}, detail={mig_res}"
    print(f"      Migration finished cleanly: status={final_status}, total_rows={mig_res.get('total_rows')}")

    print(f"[4/6] Asserting row counts match ({args.expected_users} test_users, {args.expected_orders} test_orders)...")
    val_report = mig_res.get("validation_report") or {}
    val_tables = {t["table"].lower(): t for t in val_report.get("tables", [])}
    for tbl, expected in (("test_users", args.expected_users), ("test_orders", args.expected_orders)):
        entry = val_tables.get(tbl)
        assert entry is not None, f"Missing '{tbl}' in validation_report tables: {val_tables.keys()}"
        assert entry["source_row_count"] == expected, f"{tbl} source count={entry['source_row_count']} != {expected}"
        assert entry["target_row_count"] == expected, f"{tbl} target count={entry['target_row_count']} != {expected}"
        assert entry["row_count_match"] is True, f"{tbl} row_count_match=False: {entry}"
        assert entry["checksum_match"] is True, f"{tbl} checksum_match=False: {entry}"
    print(
        f"      Validation report OK (score={val_report.get('validation_score')}): "
        f"test_users={args.expected_users}, test_orders={args.expected_orders}"
    )

    print("[5/6] Computing canonical SHA-256 parity across source and target tables...")
    schema_cols = {
        "test_users": ["id", "user_uuid", "full_name", "email", "account_balance", "is_active", "created_at"],
        "test_orders": ["id", "order_uuid", "user_id", "order_total", "is_paid", "status", "ordered_at"],
    }
    expected_counts = {"test_users": args.expected_users, "test_orders": args.expected_orders}

    for tbl, cols in schema_cols.items():
        s_cnt, s_sha = compute_table_sha256(src_dialect, src_cfg, tbl, cols)
        t_cnt, t_sha = compute_table_sha256(tgt_dialect, tgt_cfg, tbl, cols)
        assert s_cnt == expected_counts[tbl], f"Direct source count {tbl}: {s_cnt} != {expected_counts[tbl]}"
        assert t_cnt == expected_counts[tbl], f"Direct target count {tbl}: {t_cnt} != {expected_counts[tbl]}"
        assert s_sha == t_sha, f"SHA-256 data parity mismatch on {tbl}: source={s_sha} target={t_sha}"
        print(f"      {tbl}: {t_cnt} rows | sha256={t_sha[:16]}... MATCH")

    print("[6/6] Verifying pre_migration & post_migration backups in /api/backups and on disk...")
    _, b_resp = _http_json(
        f"{api_url}/api/backups?job_id={urllib.parse.quote(job_id)}&group_by=job_id",
        headers=auth_headers,
    )
    groups = [g for g in b_resp.get("groups", []) if g.get("job_id") == job_id]
    assert len(groups) == 1, f"Expected 1 grouped backup pair for {job_id}, got: {b_resp}"
    grp = groups[0]
    assert grp.get("verified") is True, f"Backup pair not verified: {grp}"

    pre = grp.get("pre_migration")
    post = grp.get("post_migration")
    assert pre and pre.get("status") == "completed", f"Missing/incomplete pre_migration backup: {pre}"
    assert post and post.get("status") == "completed", f"Missing/incomplete post_migration backup: {post}"

    for label, rec in (("pre_migration", pre), ("post_migration", post)):
        fpath = Path(rec.get("file_path") or rec.get("backup_path") or "")
        assert fpath.is_file(), f"{label} file missing on disk: {fpath}"
        disk_size = fpath.stat().st_size
        assert disk_size > 0 and rec.get("size_bytes", 0) > 0, f"{label} file is empty: {fpath}"
        _, verify_res = _http_json(f"{api_url}/api/backups/{rec['id']}/verify", headers=auth_headers)
        assert verify_res.get("valid") is True, f"{label} SHA-256 disk verify failed: {verify_res}"
        print(f"      {label}: {fpath.name} ({disk_size} bytes, sha256={verify_res['actual'][:16]}...)")

    print("\nALL E2E MIGRATION + BACKUP + PARITY CHECKS PASSED!")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
