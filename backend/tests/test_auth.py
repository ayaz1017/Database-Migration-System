import os
import tempfile
import sqlite3
import uuid
import json
import pytest

# Safety net: guarantee auth tests never touch the persistent dev/prod database
# even if executed outside backend/tests/conftest.py.
_current_db = os.environ.get("DB_PATH", "")
if not _current_db or "fluxline_pytest_" not in _current_db:
    _tmp_auth_dir = tempfile.mkdtemp(prefix="fluxline_auth_test_")
    os.environ["DB_PATH"] = os.path.join(_tmp_auth_dir, "test_auth.db")

from fastapi.testclient import TestClient
from backend.database.config import DEFAULT_DB_PATH, get_db_path, get_sqlite_connection
from backend.main import app, init_db
from backend.services.auth_service import get_password_hash

client = TestClient(app)

@pytest.fixture(autouse=True)
def setup_db():
    from backend.routers.auth import _auth_attempts
    _auth_attempts.clear()
    client.cookies.clear()
    init_db()
    current_db = get_db_path()
    assert os.path.normcase(os.path.abspath(current_db)) != os.path.normcase(os.path.abspath(str(DEFAULT_DB_PATH))), (
        f"Refusing to run destructive test fixture against live database: {current_db}"
    )

    conn = get_sqlite_connection()
    cursor = conn.cursor()
    # Clear tables inside isolated test database only
    cursor.execute("DELETE FROM users")
    cursor.execute("DELETE FROM organizations")
    cursor.execute("DELETE FROM refresh_tokens")
    cursor.execute("DELETE FROM migration_jobs")
    cursor.execute("DELETE FROM migration_logs")

    # Create default org and admin
    org_id = "test_org"
    admin_id = "test_admin"
    hashed_pw = get_password_hash("password")
    cursor.execute("INSERT INTO organizations (id, name) VALUES (?, ?)", (org_id, "Test Org"))
    cursor.execute(
        "INSERT INTO users (id, org_id, email, hashed_password, role) VALUES (?, ?, ?, ?, ?)",
        (admin_id, org_id, "admin@test.com", hashed_pw, "Admin"),
    )
    conn.commit()
    conn.close()

    yield

    # Teardown isolated test database only
    if os.path.exists(current_db):
        conn = get_sqlite_connection()
        cursor = conn.cursor()
        cursor.execute("DELETE FROM users")
        cursor.execute("DELETE FROM organizations")
        cursor.execute("DELETE FROM refresh_tokens")
        cursor.execute("DELETE FROM migration_jobs")
        cursor.execute("DELETE FROM migration_logs")
        conn.commit()
        conn.close()
    _auth_attempts.clear()

def login(email="admin@test.com", password="password"):
    client.cookies.clear()
    res = client.post("/auth/login", data={"username": email, "password": password})
    assert res.status_code == 200
    return {
        "access_token": res.cookies.get("access_token"),
        "refresh_token": res.cookies.get("refresh_token"),
    }

def csrf_headers():
    token = client.get("/auth/csrf").json()["csrf_token"]
    return {"X-CSRF-Token": token}

def test_1_register():
    # 1. Test registration
    res = client.post("/auth/register", json={"email": "new@test.com", "password": "password", "role": "Admin"})
    assert res.status_code == 200
    data = res.json()
    assert data["email"] == "new@test.com"
    assert data["role"] == "Admin"

def test_2_login():
    # 2. Test successful login
    res = client.post("/auth/login", data={"username": "admin@test.com", "password": "password"})
    assert res.status_code == 200
    assert "access_token" not in res.json()
    assert "refresh_token" not in res.json()
    assert res.cookies.get("access_token")
    assert res.cookies.get("refresh_token")
    assert "httponly" in res.headers["set-cookie"].lower()

def test_3_login_failure():
    # 3. Test failed login
    res = client.post("/auth/login", data={"username": "admin@test.com", "password": "wrong"})
    assert res.status_code == 401

def test_4_token_rotation():
    # 4. Test token refresh
    tokens = login()
    res = client.post("/auth/refresh", json={"refresh_token": tokens["refresh_token"]}, headers=csrf_headers())
    assert res.status_code == 200
    assert "access_token" not in res.json()
    assert res.cookies.get("access_token") != tokens["access_token"]
    assert res.cookies.get("refresh_token") != tokens["refresh_token"]

def test_5_route_protection_unauthenticated():
    # 5. Test protected route without token
    res = client.get("/api/migrations/history")
    assert res.status_code == 401

def test_6_route_protection_authenticated():
    # 6. Test protected route with token
    tokens = login()
    res = client.get("/api/migrations/history", headers={"Authorization": f"Bearer {tokens['access_token']}"})
    assert res.status_code == 200

def test_7_role_based_access_admin_route():
    # 7. Test Admin route as Admin
    tokens = login()
    res = client.get("/auth/users", headers={"Authorization": f"Bearer {tokens['access_token']}"})
    assert res.status_code == 200

def test_8_role_based_access_denied():
    # 8. Test Admin route as Viewer
    client.post("/auth/register", json={"email": "viewer@test.com", "password": "password", "role": "Viewer"})
    tokens = login("viewer@test.com", "password")
    # Actually register creates an Admin in their own org, so let's invite a viewer
    admin_tokens = login()
    client.post("/auth/invite", json={"email": "invited@test.com", "password": "password", "role": "Viewer"},
                headers={"Authorization": f"Bearer {admin_tokens['access_token']}"})
    viewer_tokens = login("invited@test.com", "password")
    
    res = client.get("/auth/users", headers={"Authorization": f"Bearer {viewer_tokens['access_token']}"})
    assert res.status_code == 403

def test_9_data_isolation():
    # 9. Test Data Isolation (Org A shouldn't see Org B's jobs)
    admin_tokens = login()
    payload = {
        "source": {"db_type": "postgres", "host": "localhost", "port": 5432, "username": "u", "password": "p", "database": "db1"},
        "target": {"db_type": "mysql", "host": "localhost", "port": 3306, "username": "u", "password": "p", "database": "db2"},
        "mode": "schema_and_data"
    }
    # Create a job for admin
    client.post("/api/migrate", json=payload, 
                headers={"Authorization": f"Bearer {admin_tokens['access_token']}"})
    
    # Org A sees it
    res = client.get("/api/migrations/history", headers={"Authorization": f"Bearer {admin_tokens['access_token']}"})
    assert res.status_code == 200
    assert len(res.json()["items"]) == 1

    # Org B registers
    client.post("/auth/register", json={"email": "org_b@test.com", "password": "password"}, headers=csrf_headers())
    org_b_tokens = login("org_b@test.com", "password")
    
    # Org B sees 0
    res = client.get("/api/migrations/history", headers={"Authorization": f"Bearer {org_b_tokens['access_token']}"})
    assert res.status_code == 200
    assert len(res.json()["items"]) == 0

def test_10_change_password():
    # 10. Test password change
    tokens = login()
    res = client.post("/auth/change-password", json={"old_password": "password", "new_password": "new_password"},
                      headers={"Authorization": f"Bearer {tokens['access_token']}"})
    assert res.status_code == 200
    
    # old password fails
    client.cookies.clear()
    res = client.post("/auth/login", data={"username": "admin@test.com", "password": "password"})
    assert res.status_code == 401
    
    # new password works
    res = client.post("/auth/login", data={"username": "admin@test.com", "password": "new_password"})
    assert res.status_code == 200

def test_11_logout():
    # 11. Test logout invalidates refresh token
    tokens = login()
    client.post("/auth/logout", json={"refresh_token": tokens["refresh_token"]}, 
                headers={"Authorization": f"Bearer {tokens['access_token']}"})
    
    res = client.post("/auth/refresh", json={"refresh_token": tokens["refresh_token"]})
    assert res.status_code == 401

def test_12_me_endpoint():
    # 12. Test /me returns correct user
    tokens = login()
    res = client.get("/auth/me", headers={"Authorization": f"Bearer {tokens['access_token']}"})
    assert res.status_code == 200
    assert res.json()["email"] == "admin@test.com"

def test_cookie_authenticated_mutation_requires_csrf():
    login()
    res = client.post("/auth/change-password", json={"old_password": "password", "new_password": "new-password-123"})
    assert res.status_code == 403
    res = client.post("/auth/change-password", json={"old_password": "password", "new_password": "new-password-123"}, headers=csrf_headers())
    assert res.status_code == 200

def test_database_probes_and_global_lock_reset_require_authentication():
    config = {"db_type": "postgres", "host": "localhost", "port": 5432, "username": "u", "password": "p", "database": "db"}
    assert client.post("/api/discover", json=config).status_code == 401
    assert client.post("/api/discover/tables", json=config).status_code == 401
    assert client.post("/api/test-db", json=config).status_code == 401
    assert client.post("/api/discover/resolve_dependencies", json={"config": config, "selected_tables": []}).status_code == 401
    assert client.post("/api/migrations/clear_lock").status_code == 401

def test_signup_flag_blocks_public_account_creation(monkeypatch):
    monkeypatch.setenv("ENVIRONMENT", "production")
    monkeypatch.setenv("ALLOW_PUBLIC_SIGNUP", "false")
    res = client.post("/auth/register", json={"email": "closed@test.com", "password": "long-password-123"})
    assert res.status_code == 403

def test_signup_rate_limit_is_applied_in_production(monkeypatch):
    monkeypatch.setenv("ENVIRONMENT", "production")
    monkeypatch.setenv("ALLOW_PUBLIC_SIGNUP", "true")
    for index in range(5):
        assert client.post("/auth/register", json={"email": f"rate-{index}@test.com", "password": "long-password-123"}).status_code == 200
    assert client.post("/auth/register", json={"email": "rate-final@test.com", "password": "long-password-123"}).status_code == 429

def test_13_newly_created_user_only_sees_own_records():
    # Register user A and get their org_id
    client.post("/auth/register", json={"email": "userA@test.com", "password": "passwordA123!"})
    tokens_A = login("userA@test.com", "passwordA123!")
    me_A = client.get("/auth/me", headers={"Authorization": f"Bearer {tokens_A['access_token']}"}).json()
    org_A = me_A["org_id"]

    # Register user B and get their org_id
    client.post("/auth/register", json={"email": "userB@test.com", "password": "passwordB123!"}, headers=csrf_headers())
    tokens_B = login("userB@test.com", "passwordB123!")
    me_B = client.get("/auth/me", headers={"Authorization": f"Bearer {tokens_B['access_token']}"}).json()
    org_B = me_B["org_id"]

    from backend.services.cache_service import cache
    cache.invalidate_tag("history")

    # Insert migration records directly for user A and user B in isolated test DB
    conn = get_sqlite_connection()
    cursor = conn.cursor()
    cursor.execute(
        "INSERT OR REPLACE INTO migration_jobs (id, org_id, source_db, target_db, status, tables_migrated, rows_migrated, duration, timestamp, full_payload) "
        "VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
        ("job_A", org_A, "postgres", "mysql", "SUCCESS", 5, 100, "1.2s", "2026-01-01T00:00:00", json.dumps({"id": "job_A", "status": "success"}))
    )
    cursor.execute(
        "INSERT OR REPLACE INTO migration_logs (job_id, timestamp, level, step, message) VALUES (?, ?, ?, ?, ?)",
        ("job_A", "2026-01-01T00:00:00", "info", "init", "Started job A")
    )
    cursor.execute(
        "INSERT OR REPLACE INTO migration_jobs (id, org_id, source_db, target_db, status, tables_migrated, rows_migrated, duration, timestamp, full_payload) "
        "VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
        ("job_B", org_B, "oracle", "postgres", "SUCCESS", 2, 50, "0.8s", "2026-01-01T01:00:00", json.dumps({"id": "job_B", "status": "success"}))
    )
    conn.commit()
    conn.close()

    # User A checks history
    res_A_history = client.get("/api/migrations/history", headers={"Authorization": f"Bearer {tokens_A['access_token']}"})
    assert res_A_history.status_code == 200
    items_A = res_A_history.json()["items"]
    assert len(items_A) == 1
    assert items_A[0]["id"] == "job_A"

    # User A checks job detail endpoints for job_A
    assert client.get("/api/migrations/job_A", headers={"Authorization": f"Bearer {tokens_A['access_token']}"}).status_code == 200
    assert client.get("/api/migrations/job_A/details", headers={"Authorization": f"Bearer {tokens_A['access_token']}"}).status_code == 200
    assert client.get("/api/migrations/job_A/logs", headers={"Authorization": f"Bearer {tokens_A['access_token']}"}).status_code == 200

    # User B checks history (must NOT see job_A)
    res_B_history = client.get("/api/migrations/history", headers={"Authorization": f"Bearer {tokens_B['access_token']}"})
    assert res_B_history.status_code == 200
    items_B = res_B_history.json()["items"]
    assert len(items_B) == 1
    assert items_B[0]["id"] == "job_B"

    # User B checks job detail endpoints for job_A (must return 404 Not Found)
    assert client.get("/api/migrations/job_A", headers={"Authorization": f"Bearer {tokens_B['access_token']}"}).status_code == 404
    assert client.get("/api/migrations/job_A/details", headers={"Authorization": f"Bearer {tokens_B['access_token']}"}).status_code == 404
    assert client.get("/api/migrations/job_A/logs", headers={"Authorization": f"Bearer {tokens_B['access_token']}"}).status_code == 404


def test_14_user_persists_across_reinit_and_cwd_change(tmp_path, monkeypatch):
    # Register a persistent user account
    res = client.post("/auth/register", json={"email": "persist@test.com", "password": "PersistPass123!", "role": "Admin"})
    assert res.status_code == 200
    created = res.json()

    # Simulate changing CWD (e.g. launching uvicorn from backend/ vs repo root)
    # with a relative DB_PATH and re-running idempotent startup init_db().
    other_cwd = tmp_path / "subdir"
    other_cwd.mkdir()
    monkeypatch.chdir(other_cwd)
    monkeypatch.setenv("DB_PATH", "./data/fluxline.db")

    from backend.database.config import PROJECT_ROOT
    resolved = get_db_path()
    assert resolved == str((PROJECT_ROOT / "data" / "fluxline.db").resolve())

    # Restore isolated test DB and re-run init_db() to verify existing users are not wiped
    monkeypatch.undo()
    init_db()
    tokens = login("persist@test.com", "PersistPass123!")
    me = client.get("/auth/me", headers={"Authorization": f"Bearer {tokens['access_token']}"})
    assert me.status_code == 200
    assert me.json()["id"] == created["id"]
    assert me.json()["email"] == "persist@test.com"
