import os
import re
from typing import Optional, List, Dict, Any
import pyodbc
from structlog import get_logger

logger = get_logger()

# Supported MSSQL ODBC drivers in order of preference
KNOWN_MSSQL_DRIVERS = [
    "ODBC Driver 18 for SQL Server",
    "ODBC Driver 17 for SQL Server",
    "ODBC Driver 13 for SQL Server",
    "ODBC Driver 11 for SQL Server",
    "SQL Server",
]


def is_running_in_container() -> bool:
    """
    Check if current process is running inside Docker or another container environment.
    """
    if os.path.exists("/.dockerenv"):
        return True
    if os.getenv("RUNNING_IN_DOCKER", "").lower() in ("1", "true", "yes"):
        return True
    if os.getenv("CONTAINER", "").lower() in ("1", "true", "yes"):
        return True
    try:
        if os.path.exists("/proc/1/cgroup"):
            with open("/proc/1/cgroup", "r") as f:
                content = f.read()
                if any(x in content for x in ["docker", "containerd", "kubepods"]):
                    return True
    except Exception:
        pass
    return False


def get_best_mssql_driver(preferred_driver: Optional[str] = None) -> str:
    """
    Detect the best installed MSSQL ODBC driver.
    Allows override via MSSQL_ODBC_DRIVER env var or preferred_driver argument.
    """
    env_driver = os.getenv("MSSQL_ODBC_DRIVER", "").strip()
    if env_driver:
        return env_driver
    if preferred_driver:
        return preferred_driver

    try:
        available_drivers = pyodbc.drivers()
    except Exception:
        available_drivers = []

    for driver in KNOWN_MSSQL_DRIVERS:
        if driver in available_drivers:
            return driver

    return "ODBC Driver 18 for SQL Server"


def get_candidate_hosts(host: str) -> List[str]:
    """
    Resolve host aliases for container and host networking.
    - If running in Docker: 'localhost' / '127.0.0.1' maps to host.docker.internal first
    - If running on host (Windows/Linux): 'localhost' maps to 127.0.0.1 first (avoids IPv6 ::1 timeout)
    - Supports named instances (e.g., 'localhost\\SQLEXPRESS' -> ['127.0.0.1\\SQLEXPRESS', 'localhost\\SQLEXPRESS'])
    - Supports MSSQL_HOST_OVERRIDE env var
    """
    h = str(host or "").strip()
    candidates: List[str] = []

    # 1. Environment override takes top priority
    override = os.getenv("MSSQL_HOST_OVERRIDE", "").strip()
    if override:
        candidates.append(override)

    # Parse named instance if present
    instance = None
    if "\\" in h:
        base_host, instance = h.split("\\", 1)
    else:
        base_host = h

    base_lower = base_host.lower()
    is_local = base_lower in ("localhost", "127.0.0.1", "::1", "")

    if is_local:
        if is_running_in_container():
            # In container, localhost is the container itself, so we want the host machine
            local_list = ["host.docker.internal", "172.17.0.1", "127.0.0.1", "localhost"]
        else:
            # On host (Windows/Linux), 127.0.0.1 avoids IPv6 resolution issues with WSL / Windows
            local_list = ["127.0.0.1", "localhost"]

        for cand_base in local_list:
            cand = f"{cand_base}\\{instance}" if instance else cand_base
            if cand not in candidates:
                candidates.append(cand)
    else:
        if h not in candidates:
            candidates.append(h)

    return candidates


def build_mssql_conn_str(
    host: str,
    port: Optional[int] = 1433,
    database: Optional[str] = None,
    username: Optional[str] = None,
    password: Optional[str] = None,
    driver: Optional[str] = None,
    timeout: int = 15,
    encrypt: Optional[str] = None,
    trust_server_certificate: Optional[str] = None,
    extra_params: Optional[Dict[str, str]] = None,
) -> str:
    """
    Build a standard, battle-tested ODBC connection string for SQL Server.
    """
    selected_driver = driver or get_best_mssql_driver()

    h = str(host or "").strip() or "127.0.0.1"

    if "\\" in h:
        # Named instance: SERVER=host\instance or SERVER=host\instance,port
        server_str = f"{h},{port}" if port and port != 1433 else h
    else:
        p = port or 1433
        server_str = f"{h},{p}"

    parts = [
        f"DRIVER={{{selected_driver}}}",
        f"SERVER={server_str}",
    ]

    if database:
        parts.append(f"DATABASE={database}")
    if username is not None:
        parts.append(f"UID={username}")
    if password is not None:
        parts.append(f"PWD={password}")

    # TLS / Encryption settings:
    # ODBC Driver 18 defaults to Encrypt=yes, which requires TrustServerCertificate=yes
    # unless a valid CA-signed certificate is installed.
    trust_cert = trust_server_certificate or os.getenv("MSSQL_TRUST_SERVER_CERTIFICATE", "yes")
    parts.append(f"TrustServerCertificate={trust_cert}")

    enc = encrypt or os.getenv("MSSQL_ENCRYPT", "")
    if enc:
        parts.append(f"Encrypt={enc}")
    elif "18" in selected_driver:
        parts.append("Encrypt=Optional")

    t = timeout or int(os.getenv("MSSQL_LOGIN_TIMEOUT", "15"))
    parts.append(f"LoginTimeout={t}")

    if extra_params:
        for k, v in extra_params.items():
            parts.append(f"{k}={v}")

    return ";".join(parts) + ";"


def connect_mssql(
    host: str,
    port: Optional[int] = 1433,
    username: Optional[str] = None,
    password: Optional[str] = None,
    database: Optional[str] = None,
    autocommit: bool = False,
    timeout: int = 15,
    max_retries: int = 2,
    preferred_driver: Optional[str] = None,
) -> pyodbc.Connection:
    """
    Establish a connection to SQL Server with candidate host fallback, driver detection,
    and retry logic.
    """
    candidate_hosts = get_candidate_hosts(host)
    driver = get_best_mssql_driver(preferred_driver)

    last_err = None
    attempted_servers = []

    for cand_host in candidate_hosts:
        conn_str = build_mssql_conn_str(
            host=cand_host,
            port=port,
            database=database,
            username=username,
            password=password,
            driver=driver,
            timeout=timeout,
        )
        attempted_servers.append(f"{cand_host}:{port or 1433}")

        for attempt in range(max_retries):
            try:
                conn = pyodbc.connect(conn_str, autocommit=autocommit, timeout=timeout)
                return conn
            except pyodbc.Error as e:
                last_err = e
                # If error is credentials/authentication (e.g. 18456 Login failed), don't retry other hosts
                err_msg = str(e)
                if "18456" in err_msg or "Login failed" in err_msg:
                    raise e
                logger.warning(
                    f"MSSQL connection attempt failed to {cand_host} (attempt {attempt+1}/{max_retries}): {e}"
                )

    hint = (
        f"Failed to connect to Microsoft SQL Server at {host}:{port or 1433} "
        f"(attempted: {', '.join(attempted_servers)} with driver '{driver}'). "
        "Troubleshooting suggestions:\n"
        "1. If running in Docker, ensure host.docker.internal is reachable.\n"
        "2. If connecting to a local instance, verify the SQL Server service (e.g. MSSQLSERVER or MSSQL$SQLEXPRESS) is RUNNING.\n"
        "3. In SQL Server Configuration Manager, verify TCP/IP is ENABLED and listening on port 1433.\n"
        "4. If using a named instance (e.g. SQLEXPRESS), verify SQL Server Browser service is active or connect with instance name.\n"
        f"Original error: {last_err}"
    )
    raise ConnectionError(hint) from last_err


class MSSQLConnector:
    def __init__(self, host, port, database, user, password):
        self.host = host
        self.port = port
        self.database = database
        self.user = user
        self.password = password
        self.connection = None

    def get_connection_string(self):
        return build_mssql_conn_str(
            host=self.host,
            port=self.port,
            database=self.database,
            username=self.user,
            password=self.password,
        )

    def connect(self):
        try:
            self.connection = connect_mssql(
                host=self.host,
                port=self.port,
                database=self.database,
                username=self.user,
                password=self.password,
            )
            logger.info(f"Connected to MSSQL database: {self.database}")
            return True
        except Exception as e:
            logger.error("Failed to connect to MSSQL", error=str(e))
            return False

    def close(self):
        if self.connection:
            try:
                self.connection.close()
            except Exception:
                pass

    def test_connection(self):
        success = self.connect()
        if success:
            self.close()
            return {"status": "success", "message": "Connection successful"}
        return {"status": "error", "message": "Connection failed"}

    def execute_query(self, query: str, params: tuple = None):
        if not self.connection:
            self.connect()
        cursor = self.connection.cursor()
        cursor.execute(query, params or ())
        if query.strip().upper().startswith("SELECT"):
            columns = [column[0] for column in cursor.description]
            results = []
            for row in cursor.fetchall():
                results.append(dict(zip(columns, row)))
            return results
        self.connection.commit()
        return None
