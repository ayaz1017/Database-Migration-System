"""
Idempotent local test database seeder for Fluxline E2E verification.

Creates (only if missing) a dedicated test database and drops/recreates ONLY
`test_orders` and `test_users` inside that test database with mixed column
types and a foreign-key constraint so AST DDL translation, FK DAG ordering,
keyset streaming, SHA-256 parity, and pre/post backups are all exercised.

Usage:
    backend\\venv\\Scripts\\python.exe scripts\\seed_test_db.py --source-dialect mysql --target-dialect postgresql
"""

from __future__ import annotations

import argparse
import datetime
import decimal
import os
from pathlib import Path
import sys
import uuid

from dotenv import load_dotenv

REPO_ROOT = Path(__file__).resolve().parent.parent
if str(REPO_ROOT) not in sys.path:
    sys.path.insert(0, str(REPO_ROOT))

load_dotenv(REPO_ROOT / "backend" / ".env", override=False)

DEFAULT_PORTS = {
    "mysql": 3306,
    "postgresql": 5432,
    "mssql": 1433,
    "oracle": 1521,
}

ORDER_STATUSES = ("paid", "pending", "shipped", "refunded")


def normalize_dialect(raw: str) -> str:
    d = (raw or "").strip().lower()
    if d in ("postgres", "postgresql", "pg"):
        return "postgresql"
    if d in ("mssql", "sqlserver", "sql_server"):
        return "mssql"
    if d in ("mysql", "mariadb"):
        return "mysql"
    if d in ("oracle", "ora"):
        return "oracle"
    raise ValueError(f"Unsupported dialect: {raw}")


def default_conn_params(dialect: str, database: str) -> dict:
    norm = normalize_dialect(dialect)
    if norm == "mysql":
        return {
            "host": os.getenv("MYSQL_HOST", "localhost"),
            "port": int(os.getenv("MYSQL_PORT", "3306")),
            "user": os.getenv("MYSQL_USER", "root"),
            "password": os.getenv("MYSQL_PASS", ""),
            "database": database,
        }
    if norm == "postgresql":
        return {
            "host": os.getenv("PG_HOST", "127.0.0.1"),
            "port": int(os.getenv("PG_PORT", "5432")),
            "user": os.getenv("PG_USER", "postgres"),
            "password": os.getenv("PG_PASS", ""),
            "database": database,
        }
    if norm == "mssql":
        return {
            "host": os.getenv("MSSQL_HOST", "127.0.0.1"),
            "port": int(os.getenv("MSSQL_PORT", "1433")),
            "user": os.getenv("MSSQL_USER", "sa"),
            "password": os.getenv("MSSQL_PASS", ""),
            "database": database,
        }
    return {
        "host": os.getenv("ORACLE_HOST", "127.0.0.1"),
        "port": int(os.getenv("ORACLE_PORT", "1521")),
        "user": os.getenv("ORACLE_USER", "SYSTEM"),
        "password": os.getenv("ORACLE_PASS", ""),
        "database": database or os.getenv("ORACLE_DB", "XEPDB1"),
    }


def _build_seed_rows(user_count: int = 50, order_count: int = 200):
    base_dt = datetime.datetime(2026, 1, 1, 9, 0, 0)
    users = []
    for uid in range(1, user_count + 1):
        u_uuid = str(uuid.uuid5(uuid.NAMESPACE_DNS, f"fluxline.user.{uid}"))
        full_name = f"Test User {uid:03d}"
        email = f"test.user.{uid:03d}@fluxline.local"
        balance = decimal.Decimal(f"{(uid * 37.25):.2f}")
        is_active = (uid % 5) != 0
        created_at = base_dt + datetime.timedelta(hours=uid)
        users.append((uid, u_uuid, full_name, email, balance, is_active, created_at))

    orders = []
    for oid in range(1, order_count + 1):
        o_uuid = str(uuid.uuid5(uuid.NAMESPACE_DNS, f"fluxline.order.{oid}"))
        user_id = ((oid - 1) % user_count) + 1
        amount = decimal.Decimal(f"{(15.50 + oid * 4.75):.2f}")
        is_paid = (oid % 4) != 0
        status = ORDER_STATUSES[oid % len(ORDER_STATUSES)]
        ordered_at = base_dt + datetime.timedelta(days=10, minutes=oid * 15)
        orders.append((oid, o_uuid, user_id, amount, is_paid, status, ordered_at))

    return users, orders


def _ensure_mysql_db(cfg: dict) -> None:
    import mysql.connector

    conn = mysql.connector.connect(
        host=cfg["host"], port=cfg["port"], user=cfg["user"], password=cfg["password"]
    )
    cur = conn.cursor()
    cur.execute(f"CREATE DATABASE IF NOT EXISTS `{cfg['database']}`")
    cur.close()
    conn.close()


def _ensure_postgres_db(cfg: dict) -> None:
    import psycopg2

    conn = psycopg2.connect(
        host=cfg["host"],
        port=cfg["port"],
        user=cfg["user"],
        password=cfg["password"],
        dbname="postgres",
    )
    conn.autocommit = True
    cur = conn.cursor()
    cur.execute("SELECT 1 FROM pg_database WHERE datname = %s", (cfg["database"],))
    if not cur.fetchone():
        cur.execute(f'CREATE DATABASE "{cfg["database"]}"')
    cur.close()
    conn.close()


def _ensure_mssql_db(cfg: dict) -> None:
    from backend.connectors.mssql import connect_mssql

    conn = connect_mssql(
        host=cfg["host"],
        port=cfg["port"],
        username=cfg["user"],
        password=cfg["password"],
        database="master",
        autocommit=True,
    )
    cur = conn.cursor()
    db_name = cfg["database"]
    cur.execute("SELECT 1 FROM sys.databases WHERE name = ?", (db_name,))
    if not cur.fetchone():
        cur.execute(f"CREATE DATABASE [{db_name}]")
    cur.close()
    conn.close()


def clean_target_tables(dialect: str, cfg: dict) -> None:
    """Drop ONLY `test_orders` and `test_users` in a clean target test DB."""
    norm = normalize_dialect(dialect)
    if norm == "mysql":
        import mysql.connector

        _ensure_mysql_db(cfg)
        conn = mysql.connector.connect(
            host=cfg["host"], port=cfg["port"], user=cfg["user"], password=cfg["password"], database=cfg["database"]
        )
        cur = conn.cursor()
        cur.execute("DROP TABLE IF EXISTS `test_orders`")
        cur.execute("DROP TABLE IF EXISTS `test_users`")
        conn.commit()
        cur.close()
        conn.close()
    elif norm == "postgresql":
        import psycopg2

        _ensure_postgres_db(cfg)
        conn = psycopg2.connect(
            host=cfg["host"], port=cfg["port"], user=cfg["user"], password=cfg["password"], dbname=cfg["database"]
        )
        cur = conn.cursor()
        cur.execute('DROP TABLE IF EXISTS "test_orders" CASCADE')
        cur.execute('DROP TABLE IF EXISTS "test_users" CASCADE')
        conn.commit()
        cur.close()
        conn.close()
    elif norm == "mssql":
        from backend.connectors.mssql import connect_mssql

        _ensure_mssql_db(cfg)
        conn = connect_mssql(
            host=cfg["host"], port=cfg["port"], username=cfg["user"], password=cfg["password"], database=cfg["database"], autocommit=True
        )
        cur = conn.cursor()
        cur.execute("IF OBJECT_ID(N'dbo.test_orders', N'U') IS NOT NULL DROP TABLE [dbo].[test_orders]")
        cur.execute("IF OBJECT_ID(N'dbo.test_users', N'U') IS NOT NULL DROP TABLE [dbo].[test_users]")
        cur.close()
        conn.close()
    elif norm == "oracle":
        import oracledb

        conn = oracledb.connect(user=cfg["user"], password=cfg["password"], dsn=f"{cfg['host']}:{cfg['port']}/{cfg['database']}")
        cur = conn.cursor()
        for tbl in ("TEST_ORDERS", "TEST_USERS"):
            try:
                cur.execute(f'DROP TABLE "{tbl}" CASCADE CONSTRAINTS')
            except Exception:
                pass
        conn.commit()
        cur.close()
        conn.close()


def seed_source(dialect: str, cfg: dict, user_count: int = 50, order_count: int = 200) -> None:
    """Create ONLY `test_users` (50 rows) and `test_orders` (200 rows) in source DB."""
    norm = normalize_dialect(dialect)
    users, orders = _build_seed_rows(user_count=user_count, order_count=order_count)

    if norm == "mysql":
        import mysql.connector

        _ensure_mysql_db(cfg)
        conn = mysql.connector.connect(
            host=cfg["host"], port=cfg["port"], user=cfg["user"], password=cfg["password"], database=cfg["database"]
        )
        cur = conn.cursor()
        cur.execute("DROP TABLE IF EXISTS `test_orders`")
        cur.execute("DROP TABLE IF EXISTS `test_users`")
        cur.execute(
            """
            CREATE TABLE `test_users` (
                `id` INT PRIMARY KEY,
                `user_uuid` VARCHAR(36) NOT NULL,
                `full_name` VARCHAR(120) NOT NULL,
                `email` VARCHAR(180) NOT NULL UNIQUE,
                `account_balance` DECIMAL(12, 2) NOT NULL,
                `is_active` TINYINT(1) NOT NULL DEFAULT 1,
                `created_at` TIMESTAMP NOT NULL
            ) ENGINE=InnoDB
            """
        )
        cur.execute(
            """
            CREATE TABLE `test_orders` (
                `id` INT PRIMARY KEY,
                `order_uuid` VARCHAR(36) NOT NULL,
                `user_id` INT NOT NULL,
                `order_total` DECIMAL(10, 2) NOT NULL,
                `is_paid` TINYINT(1) NOT NULL DEFAULT 1,
                `status` VARCHAR(32) NOT NULL,
                `ordered_at` TIMESTAMP NOT NULL,
                CONSTRAINT `fk_test_orders_user` FOREIGN KEY (`user_id`) REFERENCES `test_users` (`id`)
            ) ENGINE=InnoDB
            """
        )
        cur.executemany(
            """
            INSERT INTO `test_users` (`id`, `user_uuid`, `full_name`, `email`, `account_balance`, `is_active`, `created_at`)
            VALUES (%s, %s, %s, %s, %s, %s, %s)
            """,
            [(u[0], u[1], u[2], u[3], u[4], 1 if u[5] else 0, u[6]) for u in users],
        )
        cur.executemany(
            """
            INSERT INTO `test_orders` (`id`, `order_uuid`, `user_id`, `order_total`, `is_paid`, `status`, `ordered_at`)
            VALUES (%s, %s, %s, %s, %s, %s, %s)
            """,
            [(o[0], o[1], o[2], o[3], 1 if o[4] else 0, o[5], o[6]) for o in orders],
        )
        conn.commit()
        cur.close()
        conn.close()

    elif norm == "postgresql":
        import psycopg2

        _ensure_postgres_db(cfg)
        conn = psycopg2.connect(
            host=cfg["host"], port=cfg["port"], user=cfg["user"], password=cfg["password"], dbname=cfg["database"]
        )
        cur = conn.cursor()
        cur.execute('DROP TABLE IF EXISTS "test_orders" CASCADE')
        cur.execute('DROP TABLE IF EXISTS "test_users" CASCADE')
        cur.execute(
            """
            CREATE TABLE "test_users" (
                id INTEGER PRIMARY KEY,
                user_uuid VARCHAR(36) NOT NULL,
                full_name VARCHAR(120) NOT NULL,
                email VARCHAR(180) NOT NULL UNIQUE,
                account_balance NUMERIC(12, 2) NOT NULL,
                is_active BOOLEAN NOT NULL DEFAULT TRUE,
                created_at TIMESTAMP NOT NULL
            )
            """
        )
        cur.execute(
            """
            CREATE TABLE "test_orders" (
                id INTEGER PRIMARY KEY,
                order_uuid VARCHAR(36) NOT NULL,
                user_id INTEGER NOT NULL REFERENCES "test_users"(id),
                order_total NUMERIC(10, 2) NOT NULL,
                is_paid BOOLEAN NOT NULL DEFAULT TRUE,
                status VARCHAR(32) NOT NULL,
                ordered_at TIMESTAMP NOT NULL
            )
            """
        )
        cur.executemany(
            """
            INSERT INTO "test_users" (id, user_uuid, full_name, email, account_balance, is_active, created_at)
            VALUES (%s, %s, %s, %s, %s, %s, %s)
            """,
            users,
        )
        cur.executemany(
            """
            INSERT INTO "test_orders" (id, order_uuid, user_id, order_total, is_paid, status, ordered_at)
            VALUES (%s, %s, %s, %s, %s, %s, %s)
            """,
            orders,
        )
        conn.commit()
        cur.close()
        conn.close()

    elif norm == "mssql":
        from backend.connectors.mssql import connect_mssql

        _ensure_mssql_db(cfg)
        conn = connect_mssql(
            host=cfg["host"], port=cfg["port"], username=cfg["user"], password=cfg["password"], database=cfg["database"], autocommit=False
        )
        cur = conn.cursor()
        cur.execute("IF OBJECT_ID(N'dbo.test_orders', N'U') IS NOT NULL DROP TABLE [dbo].[test_orders]")
        cur.execute("IF OBJECT_ID(N'dbo.test_users', N'U') IS NOT NULL DROP TABLE [dbo].[test_users]")
        cur.execute(
            """
            CREATE TABLE [dbo].[test_users] (
                [id] INT PRIMARY KEY,
                [user_uuid] VARCHAR(36) NOT NULL,
                [full_name] VARCHAR(120) NOT NULL,
                [email] VARCHAR(180) NOT NULL UNIQUE,
                [account_balance] DECIMAL(12, 2) NOT NULL,
                [is_active] BIT NOT NULL,
                [created_at] DATETIME2 NOT NULL
            )
            """
        )
        cur.execute(
            """
            CREATE TABLE [dbo].[test_orders] (
                [id] INT PRIMARY KEY,
                [order_uuid] VARCHAR(36) NOT NULL,
                [user_id] INT NOT NULL CONSTRAINT [fk_test_orders_user] FOREIGN KEY REFERENCES [dbo].[test_users]([id]),
                [order_total] DECIMAL(10, 2) NOT NULL,
                [is_paid] BIT NOT NULL,
                [status] VARCHAR(32) NOT NULL,
                [ordered_at] DATETIME2 NOT NULL
            )
            """
        )
        cur.executemany(
            """
            INSERT INTO [dbo].[test_users] ([id], [user_uuid], [full_name], [email], [account_balance], [is_active], [created_at])
            VALUES (?, ?, ?, ?, ?, ?, ?)
            """,
            [(u[0], u[1], u[2], u[3], u[4], 1 if u[5] else 0, u[6]) for u in users],
        )
        cur.executemany(
            """
            INSERT INTO [dbo].[test_orders] ([id], [order_uuid], [user_id], [order_total], [is_paid], [status], [ordered_at])
            VALUES (?, ?, ?, ?, ?, ?, ?)
            """,
            [(o[0], o[1], o[2], o[3], 1 if o[4] else 0, o[5], o[6]) for o in orders],
        )
        conn.commit()
        cur.close()
        conn.close()

    elif norm == "oracle":
        import oracledb

        conn = oracledb.connect(
            user=cfg["user"], password=cfg["password"], dsn=f"{cfg['host']}:{cfg['port']}/{cfg['database']}"
        )
        cur = conn.cursor()
        for tbl in ("TEST_ORDERS", "TEST_USERS"):
            try:
                cur.execute(f'DROP TABLE "{tbl}" CASCADE CONSTRAINTS')
            except Exception:
                pass
        cur.execute(
            """
            CREATE TABLE "TEST_USERS" (
                "ID" NUMBER(10) PRIMARY KEY,
                "USER_UUID" VARCHAR2(36) NOT NULL,
                "FULL_NAME" VARCHAR2(120) NOT NULL,
                "EMAIL" VARCHAR2(180) NOT NULL UNIQUE,
                "ACCOUNT_BALANCE" NUMBER(12, 2) NOT NULL,
                "IS_ACTIVE" NUMBER(1) NOT NULL,
                "CREATED_AT" TIMESTAMP NOT NULL
            )
            """
        )
        cur.execute(
            """
            CREATE TABLE "TEST_ORDERS" (
                "ID" NUMBER(10) PRIMARY KEY,
                "ORDER_UUID" VARCHAR2(36) NOT NULL,
                "USER_ID" NUMBER(10) NOT NULL REFERENCES "TEST_USERS"("ID"),
                "ORDER_TOTAL" NUMBER(10, 2) NOT NULL,
                "IS_PAID" NUMBER(1) NOT NULL,
                "STATUS" VARCHAR2(32) NOT NULL,
                "ORDERED_AT" TIMESTAMP NOT NULL
            )
            """
        )
        cur.executemany(
            """
            INSERT INTO "TEST_USERS" ("ID", "USER_UUID", "FULL_NAME", "EMAIL", "ACCOUNT_BALANCE", "IS_ACTIVE", "CREATED_AT")
            VALUES (:1, :2, :3, :4, :5, :6, :7)
            """,
            [(u[0], u[1], u[2], u[3], float(u[4]), 1 if u[5] else 0, u[6]) for u in users],
        )
        cur.executemany(
            """
            INSERT INTO "TEST_ORDERS" ("ID", "ORDER_UUID", "USER_ID", "ORDER_TOTAL", "IS_PAID", "STATUS", "ORDERED_AT")
            VALUES (:1, :2, :3, :4, :5, :6, :7)
            """,
            [(o[0], o[1], o[2], float(o[3]), 1 if o[4] else 0, o[5], o[6]) for o in orders],
        )
        conn.commit()
        cur.close()
        conn.close()


def main() -> int:
    parser = argparse.ArgumentParser(description="Seed Fluxline E2E test tables (test_users=50, test_orders=200).")
    parser.add_argument("--source-dialect", default="mysql", help="Source engine: mysql, postgresql, mssql, oracle")
    parser.add_argument("--host", default=None)
    parser.add_argument("--port", type=int, default=None)
    parser.add_argument("--user", default=None)
    parser.add_argument("--password", default=None)
    parser.add_argument("--database", default="fluxline_e2e_src", help="Dedicated source test DB name")
    parser.add_argument("--users", type=int, default=50)
    parser.add_argument("--orders", type=int, default=200)
    parser.add_argument("--target-dialect", default=None, help="Optional target dialect to ensure empty test tables")
    parser.add_argument("--target-database", default="fluxline_e2e_tgt", help="Dedicated target test DB name")
    args = parser.parse_args()

    src_dialect = normalize_dialect(args.source_dialect)
    src_cfg = default_conn_params(src_dialect, args.database)
    if args.host:
        src_cfg["host"] = args.host
    if args.port:
        src_cfg["port"] = args.port
    if args.user:
        src_cfg["user"] = args.user
    if args.password is not None:
        src_cfg["password"] = args.password

    seed_source(src_dialect, src_cfg, user_count=args.users, order_count=args.orders)
    print(
        f"[OK] Seeded {src_dialect} ({src_cfg['host']}:{src_cfg['port']}/{src_cfg['database']}): "
        f"test_users={args.users} rows, test_orders={args.orders} rows (FK -> test_users.id)"
    )

    if args.target_dialect:
        tgt_dialect = normalize_dialect(args.target_dialect)
        tgt_cfg = default_conn_params(tgt_dialect, args.target_database)
        clean_target_tables(tgt_dialect, tgt_cfg)
        print(
            f"[OK] Prepared clean {tgt_dialect} target ({tgt_cfg['host']}:{tgt_cfg['port']}/{tgt_cfg['database']}): "
            "dropped test_orders/test_users if present"
        )

    return 0


if __name__ == "__main__":
    raise SystemExit(main())
