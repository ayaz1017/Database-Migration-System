import os
import json
import re
import asyncio
import logging
from contextvars import ContextVar
from typing import Any, AsyncGenerator, Dict, List, Optional
import litellm
from litellm import Router

from backend.database.config import ensure_dotenv_loaded

ensure_dotenv_loaded()
logger = logging.getLogger(__name__)

# Configure LiteLLM for LangSmith Observability
if os.getenv("LANGCHAIN_API_KEY") and not os.getenv("LANGSMITH_API_KEY"):
    os.environ["LANGSMITH_API_KEY"] = os.getenv("LANGCHAIN_API_KEY")
if os.getenv("LANGCHAIN_PROJECT") and not os.getenv("LANGSMITH_PROJECT"):
    os.environ["LANGSMITH_PROJECT"] = os.getenv("LANGCHAIN_PROJECT")

if os.getenv("LANGSMITH_API_KEY") or os.getenv("LANGCHAIN_API_KEY"):
    litellm.success_callback = ["langsmith"]
    litellm.failure_callback = ["langsmith"]


class LLMUnavailableError(Exception):
    """Raised when all configured LLM models (primary and all fallbacks) fail."""

    def __init__(
        self,
        message: str,
        attempted_models: Optional[List[str]] = None,
        errors: Optional[List[Any]] = None,
    ):
        super().__init__(message)
        self.attempted_models = attempted_models or []
        self.errors = errors or []


# ContextVar to track per-request attempt logs across concurrent async calls
_current_call_attempts: ContextVar[Optional[List[Dict[str, Any]]]] = ContextVar(
    "current_call_attempts", default=None
)


class ReliabilityRouter(Router):
    """
    Subclass of litellm.Router that intercepts individual deployment calls
    to track attempted models, errors, and fallback activations.
    """

    async def _acompletion(self, model: str, messages: list, **kwargs) -> Any:
        deployment_model = kwargs.get("litellm_params", {}).get("model", model)
        attempts = _current_call_attempts.get()
        try:
            res = await super()._acompletion(model, messages, **kwargs)
            if attempts is not None:
                attempts.append({
                    "status": "success",
                    "model": deployment_model,
                    "error": None,
                })
            return res
        except Exception as e:
            if attempts is not None:
                attempts.append({
                    "status": "error",
                    "model": deployment_model,
                    "error": e,
                })
            raise


def extract_json_from_llm(response_text: str) -> dict:
    """Extract valid JSON from raw LLM output, stripping markdown formatting if needed."""
    try:
        return json.loads(response_text)
    except json.JSONDecodeError:
        pass
    cleaned_text = re.sub(r'```(?:json)?\n?(.*?)\n?```', r'\1', response_text, flags=re.DOTALL)
    match = re.search(r'(\{.*\})', cleaned_text, re.DOTALL)
    if match:
        try:
            return json.loads(match.group(1))
        except json.JSONDecodeError:
            pass
    raise ValueError(f"Failed to parse valid JSON from LLM. Raw output: {response_text}")


def _build_deployment_params(model_name: str) -> Dict[str, Any]:
    """Helper to construct litellm_params for a given model string."""
    params: Dict[str, Any] = {"model": model_name}
    
    ollama_base = os.getenv("OLLAMA_API_BASE") or os.getenv("OLLAMA_BASE_URL", "http://localhost:11434")
    openai_key = os.getenv("OPENAI_API_KEY")
    openai_base = os.getenv("OPENAI_API_BASE")

    if model_name.startswith("ollama/") or "ollama" in model_name.lower():
        params["api_base"] = ollama_base
    elif model_name.startswith("openai/") or model_name.startswith("gpt-"):
        if openai_key:
            params["api_key"] = openai_key
        if openai_base:
            params["api_base"] = openai_base
            
    return params


_router_instance: Optional[ReliabilityRouter] = None
_router_lock = asyncio.Lock() if hasattr(asyncio, "Lock") else None


def get_router(force_refresh: bool = False) -> ReliabilityRouter:
    """
    Singleton factory for ReliabilityRouter.
    Reads environment configuration and sets up primary and fallback models.
    """
    global _router_instance
    ensure_dotenv_loaded()
    if _router_instance is not None and not force_refresh:
        return _router_instance

    # 1. Resolve Primary Model
    openai_key = os.getenv("OPENAI_API_KEY")
    default_ollama_model = os.getenv("OLLAMA_MODEL", "llama3.1:8b")
    default_primary = (
        os.getenv("OPENAI_MODEL", "gpt-4o-mini")
        if openai_key
        else f"ollama/{default_ollama_model}"
    )
    primary_model = os.getenv("LLM_PRIMARY_MODEL", default_primary).strip()

    # 2. Resolve Fallback Models
    fallback_raw = os.getenv("LLM_FALLBACK_MODELS", "").strip()
    fallback_models: List[str] = [
        m.strip() for m in fallback_raw.split(",") if m.strip() and m.strip() != primary_model
    ]

    # 3. Router Parameters from env
    num_retries = int(os.getenv("LLM_NUM_RETRIES", "2"))
    timeout_sec = float(os.getenv("LLM_TIMEOUT_SECONDS", "60"))
    cooldown_sec = float(os.getenv("LLM_COOLDOWN_SECONDS", "60"))
    allowed_fails = int(os.getenv("LLM_ALLOWED_FAILS", "2"))

    # 4. Construct model_list deployments
    model_list: List[Dict[str, Any]] = [
        {
            "model_name": primary_model,
            "litellm_params": _build_deployment_params(primary_model),
        }
    ]

    for fb_model in fallback_models:
        model_list.append({
            "model_name": fb_model,
            "litellm_params": _build_deployment_params(fb_model),
        })

    # 5. Fallback mappings
    fallbacks_config: Optional[List[Dict[str, List[str]]]] = None
    context_window_fallbacks: Optional[List[Dict[str, List[str]]]] = None
    if fallback_models:
        fallbacks_config = [{primary_model: fallback_models}]
        context_window_fallbacks = [{primary_model: fallback_models}]

    _router_instance = ReliabilityRouter(
        model_list=model_list,
        fallbacks=fallbacks_config or [],
        context_window_fallbacks=context_window_fallbacks or [],
        num_retries=num_retries,
        timeout=timeout_sec,
        cooldown_time=cooldown_sec,
        allowed_fails=allowed_fails,
    )
    return _router_instance


def reset_router() -> None:
    """Reset router singleton (useful for testing configuration changes)."""
    global _router_instance
    _router_instance = None


class LLMService:
    """
    Unified LLM Service utilizing LiteLLM Router for reliable routing,
    automatic retries, fallbacks, and LangSmith observability tracing.
    """

    def __init__(self):
        ensure_dotenv_loaded()
        openai_key = os.getenv("OPENAI_API_KEY")
        self.use_openai = bool(openai_key)
        default_ollama_model = os.getenv("OLLAMA_MODEL", "llama3.1:8b")
        default_primary = (
            os.getenv("OPENAI_MODEL", "gpt-4o-mini")
            if openai_key
            else f"ollama/{default_ollama_model}"
        )
        self.primary_model = os.getenv("LLM_PRIMARY_MODEL", default_primary).strip()
        
        fallback_raw = os.getenv("LLM_FALLBACK_MODELS", "").strip()
        self.fallback_models = [
            m.strip() for m in fallback_raw.split(",") if m.strip() and m.strip() != self.primary_model
        ]
        
        self.api_base = (
            os.getenv("OLLAMA_API_BASE")
            or os.getenv("OLLAMA_BASE_URL", "http://localhost:11434")
            if not self.use_openai
            else os.getenv("OPENAI_API_BASE")
        )

        self.last_model_used: Optional[str] = None
        self.last_fallback_used: bool = False
        self.last_metadata: Dict[str, Any] = {}

    @property
    def model(self) -> str:
        """Returns the primary model or last served model for backward compatibility."""
        return self.last_model_used or self.primary_model

    @model.setter
    def model(self, value: str):
        self.primary_model = value

    def _build_trace_metadata(
        self,
        *,
        metadata: Optional[Dict[str, Any]] = None,
        agent_name: Optional[str] = None,
        task: Optional[str] = None,
        source_dialect: Optional[str] = None,
        target_dialect: Optional[str] = None,
        prompt_name: Optional[str] = None,
        prompt_version: Optional[str] = None,
        prompt_source: Optional[str] = None,
        cache_hit: bool = False,
        model_used: Optional[str] = None,
        fallback_used: bool = False,
    ) -> Dict[str, Any]:
        """Construct the standard LangSmith trace metadata dictionary."""
        resolved_prompt_source = prompt_source or os.getenv("PROMPT_SOURCE", "local")
        trace_meta: Dict[str, Any] = {
            "agent": agent_name or "LLMService",
            "task": task or "generic",
            "source_dialect": source_dialect or "",
            "target_dialect": target_dialect or "",
            "prompt_name": prompt_name or "",
            "prompt_version": prompt_version or "",
            "source": resolved_prompt_source,
            "prompt_source": resolved_prompt_source,
            "cache_hit": cache_hit,
            "model_used": model_used or self.primary_model,
            "fallback_used": fallback_used,
        }
        if metadata:
            trace_meta.update(metadata)
        return trace_meta

    async def _acompletion_with_timeout(
        self,
        messages: List[Dict[str, str]],
        timeout: Optional[float] = None,
        *,
        metadata: Optional[Dict[str, Any]] = None,
        agent_name: Optional[str] = None,
        task: Optional[str] = None,
        source_dialect: Optional[str] = None,
        target_dialect: Optional[str] = None,
        prompt_name: Optional[str] = None,
        prompt_version: Optional[str] = None,
        prompt_source: Optional[str] = None,
        use_cache: bool = True,
        **kwargs,
    ) -> Any:
        router = get_router()
        attempts: List[Dict[str, Any]] = []
        token = _current_call_attempts.set(attempts)

        # Build initial trace metadata
        call_metadata = self._build_trace_metadata(
            metadata=metadata,
            agent_name=agent_name,
            task=task,
            source_dialect=source_dialect,
            target_dialect=target_dialect,
            prompt_name=prompt_name,
            prompt_version=prompt_version,
            prompt_source=prompt_source,
            cache_hit=False,
            model_used=self.primary_model,
            fallback_used=False,
        )

        # Check cache eligibility
        from backend.services.cache_config import (
            is_cache_enabled,
            compute_cache_key,
            get_cached_response,
            set_cached_response,
        )

        temperature = kwargs.get("temperature", 0.1)
        eligible_for_cache = (
            use_cache
            and is_cache_enabled()
            and temperature <= 0.2
        )

        cache_key = None
        if eligible_for_cache:
            cache_key = compute_cache_key(
                model=self.primary_model,
                messages=messages,
                temperature=temperature,
                max_tokens=kwargs.get("max_tokens"),
                prompt_version=prompt_version,
            )
            try:
                cached_res = get_cached_response(cache_key)
            except Exception as e:
                logger.warning("Cache lookup failed: %s. Proceeding with live LLM call.", e)
                cached_res = None

            if cached_res is not None:
                model_used = getattr(cached_res, "model", self.primary_model)
                self.last_model_used = model_used
                self.last_fallback_used = False
                call_metadata["cache_hit"] = True
                call_metadata["model_used"] = model_used
                self.last_metadata = call_metadata
                return cached_res

        try:
            call_timeout = timeout or float(os.getenv("LLM_TIMEOUT_SECONDS", "60"))
            response = await asyncio.wait_for(
                router.acompletion(
                    model=self.primary_model,
                    messages=messages,
                    metadata=call_metadata,
                    **kwargs,
                ),
                timeout=call_timeout,
            )

            # Store in cache if eligible
            if eligible_for_cache and cache_key:
                try:
                    set_cached_response(cache_key, response)
                except Exception as e:
                    logger.warning("Cache write failed: %s. Continuing.", e)

            # Determine actual model used and fallback status from recorded attempts
            # (any failed attempt followed by a success on a different deployment)
            success_attempt = next(
                (a for a in reversed(attempts) if a.get("status") == "success"), None
            )
            if success_attempt:
                model_used = success_attempt.get("model") or self.primary_model
                fallback_used = any(
                    a.get("status") == "error" and a.get("model") != model_used
                    for a in attempts
                )
            else:
                model_used = getattr(response, "model", None) or self.primary_model
                fallback_used = False

            self.last_model_used = model_used
            self.last_fallback_used = fallback_used

            # If fallback occurred, log WARNING with original error details
            if fallback_used:
                first_err_record = next(
                    (a for a in attempts if a.get("status") == "error"), None
                )
                first_err = first_err_record.get("error") if first_err_record else None
                first_err_type = type(first_err).__name__ if first_err else "Error"
                first_err_msg = str(first_err) if first_err else "Unknown error"
                
                logger.warning(
                    "LLM fallback triggered: Primary model '%s' failed with %s (%s). "
                    "Request was successfully served by fallback model '%s'.",
                    self.primary_model,
                    first_err_type,
                    first_err_msg,
                    model_used,
                )

            # Update trace metadata with actual model and fallback status
            call_metadata["model_used"] = model_used
            call_metadata["fallback_used"] = fallback_used
            self.last_metadata = call_metadata

            return response

        except asyncio.TimeoutError:
            err_msg = f"LLM request timed out after {timeout}s"
            logger.error(err_msg)
            raise TimeoutError(err_msg)
        except Exception as e:
            # All models failed or unrecoverable error
            failed_models = [a["model"] for a in attempts if a.get("status") == "error"]
            failed_errors = [a["error"] for a in attempts if a.get("status") == "error"]

            unique_models = list(dict.fromkeys(failed_models)) if failed_models else [self.primary_model] + self.fallback_models
            errors = failed_errors if failed_errors else [e]

            err_summary = [f"{type(err).__name__}: {str(err)}" for err in errors]
            logger.error(
                "All configured LLM models failed. Attempted models: %s. Errors: %s",
                unique_models,
                err_summary,
            )
            raise LLMUnavailableError(
                f"All configured LLM models failed. Attempted models: {unique_models}. Errors: {err_summary}",
                attempted_models=unique_models,
                errors=errors,
            ) from e
        finally:
            _current_call_attempts.reset(token)

    async def generate_response(
        self,
        prompt: str,
        *,
        metadata: Optional[Dict[str, Any]] = None,
        agent_name: Optional[str] = None,
        task: Optional[str] = None,
        source_dialect: Optional[str] = None,
        target_dialect: Optional[str] = None,
        prompt_name: Optional[str] = None,
        prompt_version: Optional[str] = None,
        prompt_source: Optional[str] = None,
        use_cache: bool = True,
        timeout: Optional[float] = 120.0,
        max_tokens: int = 2048,
    ) -> str:
        """Single response — used for schema analysis and SQL translation."""
        logger.debug(
            "Sending prompt to LLM (primary: %s, fallback_count: %d): %.200s...",
            self.primary_model,
            len(self.fallback_models),
            prompt,
        )

        response = await self._acompletion_with_timeout(
            messages=[{"role": "user", "content": prompt}],
            timeout=timeout,
            temperature=0.1,
            max_tokens=max_tokens,
            metadata=metadata,
            agent_name=agent_name,
            task=task,
            source_dialect=source_dialect,
            target_dialect=target_dialect,
            prompt_name=prompt_name,
            prompt_version=prompt_version,
            prompt_source=prompt_source,
            use_cache=use_cache,
        )

        content = response.choices[0].message.content or ""
        logger.debug("LLM Response Content: %.200s", content)

        try:
            parsed_json = extract_json_from_llm(content)
            return json.dumps(parsed_json)
        except ValueError:
            return content

    async def generate_chat_response(
        self,
        messages: List[Dict[str, str]],
        *,
        metadata: Optional[Dict[str, Any]] = None,
        agent_name: Optional[str] = None,
        task: Optional[str] = None,
        source_dialect: Optional[str] = None,
        target_dialect: Optional[str] = None,
        prompt_name: Optional[str] = None,
        prompt_version: Optional[str] = None,
        use_cache: bool = True,
        timeout: Optional[float] = 60.0,
    ) -> str:
        """Multi-turn chat — used by Flux AI assistant."""
        response = await self._acompletion_with_timeout(
            messages=messages,
            timeout=timeout,
            temperature=0.7,
            metadata=metadata,
            agent_name=agent_name,
            task=task,
            source_dialect=source_dialect,
            target_dialect=target_dialect,
            prompt_name=prompt_name,
            prompt_version=prompt_version,
            use_cache=use_cache,
        )
        return response.choices[0].message.content or ""

    async def stream_chat(
        self,
        messages: List[Dict[str, str]],
        *,
        metadata: Optional[Dict[str, Any]] = None,
        agent_name: Optional[str] = None,
        task: Optional[str] = None,
    ) -> AsyncGenerator[str, None]:
        """Streaming chat — used by Flux assistant SSE endpoint."""
        router = get_router()
        call_metadata = self._build_trace_metadata(
            metadata=metadata,
            agent_name=agent_name or "AssistantService",
            task=task or "stream_chat",
            model_used=self.primary_model,
        )

        stream = await router.acompletion(
            model=self.primary_model,
            messages=messages,
            stream=True,
            temperature=0.7,
            metadata=call_metadata,
        )

        first_logged = False
        async for chunk in stream:
            content = chunk.choices[0].delta.content or ""
            if not content:
                continue
            if not first_logged:
                logger.info(
                    "[Flux stream] first chunk from %s: %s",
                    self.primary_model,
                    repr(content[:100]),
                )
                first_logged = True
            yield content
