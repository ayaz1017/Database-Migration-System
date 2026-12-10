import pytest
from fastapi import Response
from fastapi.testclient import TestClient
from starlette.websockets import WebSocketDisconnect

from backend.main import ALLOWED_ORIGINS, ConnectionConfig, app, enforce_probe_limit
from backend.routers.auth import _set_auth_cookies
from backend.services.auth_service import get_secret_key


def test_production_secret_fails_closed(monkeypatch):
    monkeypatch.setenv("ENVIRONMENT", "production")
    monkeypatch.delenv("SECRET_KEY", raising=False)
    monkeypatch.delenv("JWT_SECRET_KEY", raising=False)
    with pytest.raises(RuntimeError, match="must be set"):
        get_secret_key()
    monkeypatch.setenv("JWT_SECRET_KEY", "super_secret_dev_key_only_for_testing")
    with pytest.raises(RuntimeError, match="development default"):
        get_secret_key()
    monkeypatch.setenv("JWT_SECRET_KEY", "a-strong-runtime-secret-value")
    assert get_secret_key() == "a-strong-runtime-secret-value"


def test_production_database_host_blocks_private_ips(monkeypatch):
    monkeypatch.setenv("ENVIRONMENT", "production")
    monkeypatch.delenv("DB_HOST_ALLOWLIST", raising=False)
    with pytest.raises(ValueError, match="Private"):
        ConnectionConfig(db_type="postgres", host="127.0.0.1", port=5432, username="u", password="p", database="db")


def test_explicit_database_host_allowlist(monkeypatch):
    monkeypatch.setenv("ENVIRONMENT", "production")
    monkeypatch.setenv("DB_HOST_ALLOWLIST", "127.0.0.1")
    config = ConnectionConfig(db_type="postgres", host="127.0.0.1", port=5432, username="u", password="p", database="db")
    assert config.host == "127.0.0.1"


def test_probe_limit_is_per_authenticated_user(monkeypatch):
    monkeypatch.setenv("ENVIRONMENT", "production")
    user = {"id": "rate-limited-user"}
    for _ in range(20):
        enforce_probe_limit(user)
    from fastapi import HTTPException
    with pytest.raises(HTTPException) as caught:
        enforce_probe_limit(user)
    assert caught.value.status_code == 429


def test_auth_cookies_are_secure_in_production(monkeypatch):
    monkeypatch.setenv("ENVIRONMENT", "production")
    response = Response()
    _set_auth_cookies(response, "access", "refresh")
    cookies = response.headers.getlist("set-cookie")
    assert all("httponly" in cookie.lower() and "secure" in cookie.lower() and "samesite=lax" in cookie.lower() for cookie in cookies)


@pytest.mark.parametrize(
    ("origin", "expected_code"),
    [(ALLOWED_ORIGINS[0], 4401), ("https://untrusted.example", 4403)],
)
def test_websocket_rejects_missing_auth_or_untrusted_origin_without_hanging(origin, expected_code):
    client = TestClient(app)
    with pytest.raises(WebSocketDisconnect) as disconnected:
        with client.websocket_connect(
            "/ws/migrations/missing-job",
            headers={"origin": origin},
        ):
            pytest.fail("unauthenticated or untrusted WebSocket unexpectedly connected")
    assert disconnected.value.code == expected_code
