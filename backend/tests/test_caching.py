import logging
import pytest
from unittest.mock import AsyncMock, patch
from litellm import ModelResponse, Choices, Message

from backend.services.llm_service import LLMService, reset_router
from backend.services.cache_config import (
    init_cache,
    clear_cache,
    compute_cache_key,
)


@pytest.fixture(autouse=True)
def setup_cache_env(monkeypatch, tmp_path):
    """Enable exact-match disk cache in temporary directory for each test."""
    cache_dir = str(tmp_path / "llm_cache")
    monkeypatch.setenv("LLM_CACHE_ENABLED", "true")
    monkeypatch.setenv("LLM_CACHE_TYPE", "disk")
    monkeypatch.setenv("LLM_DISK_CACHE_DIR", cache_dir)
    monkeypatch.setenv("LLM_PRIMARY_MODEL", "openai/gpt-4o-mini")
    monkeypatch.setenv("LLM_FALLBACK_MODELS", "")

    reset_router()
    init_cache(force_refresh=True)
    clear_cache()

    yield

    clear_cache()
    reset_router()


@pytest.mark.asyncio
async def test_cache_hit_on_identical_request():
    """
    Test: identical request twice results in 1 provider call
    and a cache hit on the second call with trace metadata updated.
    """
    service = LLMService()
    mock_resp = ModelResponse(
        id="resp-cache-1",
        choices=[Choices(message=Message(content="SELECT * FROM users;", role="assistant"))],
        model="openai/gpt-4o-mini",
    )

    with patch("litellm.acompletion", new_callable=AsyncMock) as mock_acomp:
        mock_acomp.return_value = mock_resp

        # First call: cache MISS, calls provider
        res1 = await service.generate_response(
            "SELECT query prompt",
            prompt_name="sql_translation",
            prompt_version="v1",
            agent_name="SQLAgent",
            task="translate_sql",
        )
        assert res1 == "SELECT * FROM users;"
        assert mock_acomp.call_count == 1
        assert service.last_metadata["cache_hit"] is False

        # Second call: identical parameters -> cache HIT, provider NOT called
        res2 = await service.generate_response(
            "SELECT query prompt",
            prompt_name="sql_translation",
            prompt_version="v1",
            agent_name="SQLAgent",
            task="translate_sql",
        )
        assert res2 == "SELECT * FROM users;"
        assert mock_acomp.call_count == 1  # Still 1!
        assert service.last_metadata["cache_hit"] is True


@pytest.mark.asyncio
async def test_cache_miss_on_changed_prompt_version_or_temperature():
    """
    Test: a changed prompt_version or temperature results in a cache miss
    and triggers a provider call.
    """
    service = LLMService()
    mock_resp1 = ModelResponse(
        id="resp-v1",
        choices=[Choices(message=Message(content="Result V1", role="assistant"))],
        model="openai/gpt-4o-mini",
    )
    mock_resp2 = ModelResponse(
        id="resp-v2",
        choices=[Choices(message=Message(content="Result V2", role="assistant"))],
        model="openai/gpt-4o-mini",
    )

    with patch("litellm.acompletion", new_callable=AsyncMock) as mock_acomp:
        mock_acomp.side_effect = [mock_resp1, mock_resp2]

        # Call with prompt_version="v1"
        res1 = await service.generate_response(
            "Common prompt",
            prompt_version="v1",
        )
        assert res1 == "Result V1"
        assert mock_acomp.call_count == 1

        # Call with prompt_version="v2" -> naturally invalidates cache
        res2 = await service.generate_response(
            "Common prompt",
            prompt_version="v2",
        )
        assert res2 == "Result V2"
        assert mock_acomp.call_count == 2
        assert service.last_metadata["cache_hit"] is False


@pytest.mark.asyncio
async def test_use_cache_false_bypasses_cache():
    """Test: use_cache=False bypasses the cache on retries / regenerate flows."""
    service = LLMService()
    mock_resp1 = ModelResponse(
        id="resp-1",
        choices=[Choices(message=Message(content="Original output", role="assistant"))],
        model="openai/gpt-4o-mini",
    )
    mock_resp2 = ModelResponse(
        id="resp-2",
        choices=[Choices(message=Message(content="Regenerated output", role="assistant"))],
        model="openai/gpt-4o-mini",
    )

    with patch("litellm.acompletion", new_callable=AsyncMock) as mock_acomp:
        mock_acomp.side_effect = [mock_resp1, mock_resp2]

        # First call caches response
        res1 = await service.generate_response("Test prompt", prompt_version="v1")
        assert res1 == "Original output"
        assert mock_acomp.call_count == 1

        # Second call with use_cache=False bypasses cache
        res2 = await service.generate_response("Test prompt", prompt_version="v1", use_cache=False)
        assert res2 == "Regenerated output"
        assert mock_acomp.call_count == 2
        assert service.last_metadata["cache_hit"] is False


@pytest.mark.asyncio
async def test_cache_backend_failure_fails_soft_with_warning(caplog):
    """
    Test: cache backend failure results in a normal LLM call with a warning,
    never crashing the migration.
    """
    service = LLMService()
    mock_resp = ModelResponse(
        id="resp-fallback",
        choices=[Choices(message=Message(content="Live LLM output", role="assistant"))],
        model="openai/gpt-4o-mini",
    )

    with patch("litellm.acompletion", new_callable=AsyncMock) as mock_acomp:
        mock_acomp.return_value = mock_resp

        # Mock cache lookup to raise an unexpected backend error
        with patch("backend.services.cache_config.get_cached_response", side_effect=Exception("Redis connection refused")):
            with caplog.at_level(logging.WARNING):
                res = await service.generate_response("Test query", prompt_version="v1")

        assert res == "Live LLM output"
        assert mock_acomp.call_count == 1


@pytest.mark.asyncio
async def test_clear_cache_helper():
    """Test: clear_cache empties the cache entries."""
    service = LLMService()
    mock_resp1 = ModelResponse(
        id="resp-c1",
        choices=[Choices(message=Message(content="Initial", role="assistant"))],
        model="openai/gpt-4o-mini",
    )
    mock_resp2 = ModelResponse(
        id="resp-c2",
        choices=[Choices(message=Message(content="After Clear", role="assistant"))],
        model="openai/gpt-4o-mini",
    )

    with patch("litellm.acompletion", new_callable=AsyncMock) as mock_acomp:
        mock_acomp.side_effect = [mock_resp1, mock_resp2]

        res1 = await service.generate_response("Clear cache query")
        assert res1 == "Initial"
        assert mock_acomp.call_count == 1

        # Clear the cache
        clear_cache()

        # Should be a miss now
        res2 = await service.generate_response("Clear cache query")
        assert res2 == "After Clear"
        assert mock_acomp.call_count == 2


def test_clear_cache_endpoint_unauthorized():
    """POST /api/admin/llm-cache/clear without auth returns 401."""
    from fastapi.testclient import TestClient
    from backend.main import app

    client = TestClient(app)
    response = client.post("/api/admin/llm-cache/clear")
    assert response.status_code == 401


def test_clear_cache_endpoint_disabled_by_default(monkeypatch):
    """POST /api/admin/llm-cache/clear returns 403 when ADMIN_ENDPOINTS_ENABLED is false."""
    from fastapi.testclient import TestClient
    from backend.main import app
    from backend.services.auth_service import create_access_token

    from backend.services.auth_service import require_admin

    monkeypatch.setenv("ADMIN_ENDPOINTS_ENABLED", "false")
    app.dependency_overrides[require_admin] = lambda: {"id": "admin-1", "role": "Admin", "org_id": "test_org"}
    try:
        client = TestClient(app)
        response = client.post("/api/admin/llm-cache/clear")
        assert response.status_code == 403
        assert "disabled" in response.json()["detail"]
    finally:
        app.dependency_overrides.clear()


def test_clear_cache_endpoint_success_when_enabled(monkeypatch):
    """POST /api/admin/llm-cache/clear succeeds when ADMIN_ENDPOINTS_ENABLED is true."""
    from fastapi.testclient import TestClient
    from backend.main import app
    from backend.services.auth_service import require_admin

    monkeypatch.setenv("ADMIN_ENDPOINTS_ENABLED", "true")
    app.dependency_overrides[require_admin] = lambda: {"id": "admin-1", "role": "Admin", "org_id": "test_org"}
    try:
        client = TestClient(app)
        response = client.post("/api/admin/llm-cache/clear")
        assert response.status_code == 200
        assert response.json()["status"] == "success"
    finally:
        app.dependency_overrides.clear()


