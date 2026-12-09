import asyncio
import logging
import os
import pytest
from unittest.mock import AsyncMock, patch
from litellm import ModelResponse, Choices, Message

from backend.services.llm_service import (
    LLMService,
    LLMUnavailableError,
    get_router,
    reset_router,
    extract_json_from_llm,
)


@pytest.fixture(autouse=True)
def clean_environment(monkeypatch):
    """Ensure clean test environment for LLM configuration."""
    monkeypatch.setenv("LLM_PRIMARY_MODEL", "openai/gpt-4o-mini")
    monkeypatch.setenv("LLM_FALLBACK_MODELS", "ollama/llama3.1:8b")
    monkeypatch.setenv("LLM_NUM_RETRIES", "1")
    monkeypatch.setenv("LLM_TIMEOUT_SECONDS", "10")
    monkeypatch.setenv("LLM_COOLDOWN_SECONDS", "30")
    monkeypatch.setenv("LLM_ALLOWED_FAILS", "2")
    reset_router()
    yield
    reset_router()


@pytest.mark.asyncio
async def test_fallback_success_after_timeout_and_rate_limit(caplog):
    """
    Unit test: primary mocked to raise a timeout and a rate-limit error,
    and the fallback model's response is returned with a warning logged.
    """
    service = LLMService()
    fallback_response = ModelResponse(
        id="resp-fallback-1",
        choices=[Choices(message=Message(content="SELECT 1;", role="assistant"))],
        model="ollama/llama3.1:8b",
    )

    with patch("litellm.acompletion", new_callable=AsyncMock) as mock_acomp:
        # 1st call: primary timeout
        # 2nd call: primary retry rate-limit (429)
        # 3rd call: fallback model succeeds
        mock_acomp.side_effect = [
            asyncio.TimeoutError("Primary provider timed out"),
            Exception("Rate limit 429: Too Many Requests"),
            fallback_response,
        ]

        with caplog.at_level(logging.WARNING):
            result = await service.generate_response(
                "Translate this trigger",
                agent_name="SchemaAgent",
                task="trigger_translation",
                source_dialect="mssql",
                target_dialect="postgres",
            )

        assert result == "SELECT 1;"
        assert service.last_model_used == "ollama/llama3.1:8b"
        assert service.last_fallback_used is True

        # Check LangSmith trace metadata recorded
        assert service.last_metadata["model_used"] == "ollama/llama3.1:8b"
        assert service.last_metadata["fallback_used"] is True
        assert service.last_metadata["agent"] == "SchemaAgent"
        assert service.last_metadata["task"] == "trigger_translation"

        # Verify WARNING log was emitted
        assert any(
            "LLM fallback triggered" in record.message and "ollama/llama3.1:8b" in record.message
            for record in caplog.records
        )


@pytest.mark.asyncio
async def test_all_models_fail_raises_llm_unavailable_error():
    """
    Unit test: all models fail, and LLMUnavailableError is raised
    with the list of attempted models and errors.
    """
    service = LLMService()

    with patch("litellm.acompletion", new_callable=AsyncMock) as mock_acomp:
        mock_acomp.side_effect = [
            asyncio.TimeoutError("Primary timed out"),
            Exception("Primary rate limit error"),
            Exception("Ollama connection refused at localhost:11434"),
        ]

        with pytest.raises(LLMUnavailableError) as exc_info:
            await service.generate_response("Test prompt")

        err = exc_info.value
        assert "openai/gpt-4o-mini" in err.attempted_models
        assert "ollama/llama3.1:8b" in err.attempted_models
        assert len(err.errors) > 0


@pytest.mark.asyncio
async def test_no_fallbacks_configured_behavior_unchanged(monkeypatch):
    """
    Unit test: no fallbacks configured, and behavior is unchanged (single model).
    """
    monkeypatch.setenv("LLM_FALLBACK_MODELS", "")
    reset_router()

    service = LLMService()
    assert service.fallback_models == []

    primary_response = ModelResponse(
        id="resp-primary-1",
        choices=[Choices(message=Message(content="Primary response ok", role="assistant"))],
        model="openai/gpt-4o-mini",
    )

    with patch("litellm.acompletion", new_callable=AsyncMock) as mock_acomp:
        mock_acomp.return_value = primary_response
        result = await service.generate_response("Hello")

        assert result == "Primary response ok"
        assert service.last_model_used == "openai/gpt-4o-mini"
        assert service.last_fallback_used is False
        assert mock_acomp.call_count == 1


@pytest.mark.asyncio
async def test_generate_chat_response():
    """Test multi-turn chat response with metadata."""
    service = LLMService()
    chat_response = ModelResponse(
        id="resp-chat-1",
        choices=[Choices(message=Message(content="Chat reply here", role="assistant"))],
        model="openai/gpt-4o-mini",
    )

    with patch("litellm.acompletion", new_callable=AsyncMock) as mock_acomp:
        mock_acomp.return_value = chat_response
        reply = await service.generate_chat_response(
            messages=[{"role": "user", "content": "How do I migrate?"}],
            agent_name="AssistantService",
            task="chat",
        )

        assert reply == "Chat reply here"
        assert service.last_model_used == "openai/gpt-4o-mini"
        assert service.last_fallback_used is False


@pytest.mark.asyncio
async def test_stream_chat():
    """Test streaming chat with router."""
    service = LLMService()

    class MockChunk:
        def __init__(self, content):
            self.choices = [type("Choice", (), {"delta": type("Delta", (), {"content": content})()})()]

    async def mock_generator():
        yield MockChunk("chunk 1 ")
        yield MockChunk("chunk 2")

    with patch("litellm.acompletion", new_callable=AsyncMock) as mock_acomp:
        mock_acomp.return_value = mock_generator()
        chunks = []
        async for chunk in service.stream_chat([{"role": "user", "content": "stream test"}]):
            chunks.append(chunk)

        assert chunks == ["chunk 1 ", "chunk 2"]


def test_extract_json_utilities():
    """Test JSON extraction helper."""
    assert extract_json_from_llm('{"status": "ok"}') == {"status": "ok"}
    assert extract_json_from_llm('```json\n{"status": "ok"}\n```') == {"status": "ok"}
    assert extract_json_from_llm('Text before {"status": "ok"} text after') == {"status": "ok"}
    with pytest.raises(ValueError):
        extract_json_from_llm("No json in this text")


@pytest.mark.asyncio
async def test_versioned_primary_model_response_not_marked_as_fallback():
    """
    Test that when the primary provider returns a versioned model string
    (e.g. 'gpt-4o-mini-2024-07-18' for 'openai/gpt-4o-mini'), fallback_used is False.
    """
    service = LLMService()
    versioned_response = ModelResponse(
        id="resp-versioned-1",
        choices=[Choices(message=Message(content="CREATE TABLE t (id INT);", role="assistant"))],
        model="gpt-4o-mini-2024-07-18",  # Versioned model returned by OpenAI
    )

    with patch("litellm.acompletion", new_callable=AsyncMock) as mock_acomp:
        mock_acomp.return_value = versioned_response

        res = await service.generate_response(
            "Translate table",
            agent_name="SchemaAgent",
            task="table_ddl",
            source_dialect="mysql",
            target_dialect="postgres",
        )

        assert res == "CREATE TABLE t (id INT);"
        # Must NOT be marked as fallback because it succeeded on the primary deployment
        assert service.last_fallback_used is False
        assert service.last_metadata["fallback_used"] is False
        assert service.last_model_used == "openai/gpt-4o-mini"


def test_litellm_router_acompletion_signature_integrity():
    """
    Guarantees that LiteLLM's Router._acompletion method signature remains
    compatible with ReliabilityRouter's interceptor.
    """
    import inspect
    from litellm import Router

    sig = inspect.signature(Router._acompletion)
    params = list(sig.parameters.keys())

    # ReliabilityRouter._acompletion depends on self, model, messages, and **kwargs
    assert "model" in params, f"Router._acompletion signature changed: 'model' not in {params}"
    assert "messages" in params, f"Router._acompletion signature changed: 'messages' not in {params}"
    assert any(
        p.kind == inspect.Parameter.VAR_KEYWORD for p in sig.parameters.values()
    ), f"Router._acompletion must accept **kwargs. Found params: {sig.parameters}"
    assert inspect.iscoroutinefunction(Router._acompletion), (
        "Router._acompletion must be an async coroutine function"
    )


@pytest.mark.asyncio
async def test_health_llm_reports_active_primary_model(monkeypatch):
    from fastapi.testclient import TestClient
    from backend.main import app, cache

    cache.invalidate_tag("llm_health")
    monkeypatch.setenv("LLM_PRIMARY_MODEL", "ollama/llama3.1:8b")
    monkeypatch.setenv("OPENAI_MODEL", "gpt-4o-mini")

    with patch("backend.services.llm_service.LLMService.generate_response", new_callable=AsyncMock, side_effect=RuntimeError("Ollama down")):
        client = TestClient(app)
        res = client.get("/api/health/llm")
        assert res.status_code == 200
        body = res.json()
        assert body["llm_available"] is False
        assert body["model"] == "ollama/llama3.1:8b"

    cache.invalidate_tag("llm_health")


def test_health_handles_wsl_timeout_cleanly():
    import subprocess
    from fastapi.testclient import TestClient
    from backend.main import app

    with patch("platform.system", return_value="Windows"), patch(
        "subprocess.run", side_effect=subprocess.TimeoutExpired(cmd=["wsl", "which", "pgloader"], timeout=3)
    ) as mock_run:
        client = TestClient(app)
        res = client.get("/health")
        assert res.status_code == 200
        body = res.json()
        assert body["status"] == "ok"
        assert body["pgloader_available"] is False
        assert body["pgloader_mode"] == "timeout"
        assert mock_run.call_args.kwargs.get("timeout") == 3

