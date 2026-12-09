import pytest
import json
from unittest.mock import AsyncMock, patch
from litellm import ModelResponse, Choices, Message

from backend.services.llm_service import extract_json_from_llm, LLMService, reset_router

def test_extract_json_perfect():
    raw = '{"key": "value"}'
    assert extract_json_from_llm(raw) == {"key": "value"}

def test_extract_json_markdown():
    raw = "```json\n{\"key\": \"value\"}\n```"
    assert extract_json_from_llm(raw) == {"key": "value"}
    
    raw2 = "```\n{\"key\": \"value\"}\n```"
    assert extract_json_from_llm(raw2) == {"key": "value"}

def test_extract_json_padding():
    raw = "Here is your output:\n{\"key\": \"value\"}\nHope that helps!"
    assert extract_json_from_llm(raw) == {"key": "value"}

def test_extract_json_failure():
    raw = "I'm sorry, I cannot do that."
    with pytest.raises(ValueError, match="Failed to parse valid JSON from LLM"):
        extract_json_from_llm(raw)

@pytest.mark.asyncio
async def test_generate_response():
    reset_router()
    service = LLMService()
    mock_resp = ModelResponse(
        id="resp-1",
        choices=[Choices(message=Message(content='{"status": "success"}', role="assistant"))],
        model="openai/gpt-4o-mini",
    )
    
    with patch("litellm.acompletion", new_callable=AsyncMock) as mock_acomp:
        mock_acomp.return_value = mock_resp
        response_json = await service.generate_response("test prompt")
        assert json.loads(response_json) == {"status": "success"}
        mock_acomp.assert_called_once()
        kwargs = mock_acomp.call_args.kwargs
        assert kwargs["messages"][0]["content"] == "test prompt"

@pytest.mark.asyncio
async def test_retry_on_timeout():
    reset_router()
    service = LLMService()
    mock_resp = ModelResponse(
        id="resp-retry",
        choices=[Choices(message=Message(content='{"retry": "success"}', role="assistant"))],
        model="openai/gpt-4o-mini",
    )
    
    with patch("litellm.acompletion", new_callable=AsyncMock) as mock_acomp:
        mock_acomp.side_effect = [
            TimeoutError("Timeout 1"),
            mock_resp,
        ]
        
        response_json = await service.generate_response("retry test")
        assert json.loads(response_json) == {"retry": "success"}
        assert mock_acomp.call_count == 2
