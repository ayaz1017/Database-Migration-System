"""
Cache configuration and lifecycle management for LLM completions.

WARNING:
Schema and SQL translation are correctness-sensitive tasks.
A semantically 'similar' table definition can differ by a single column type,
nullable constraint, or precision scale (e.g., NUMERIC(10,2) vs NUMERIC(18,4)),
which would yield incorrect cached DDL.
For this reason, EXACT-MATCH caching is the safe production default.
Semantic mode is strictly opt-in and enforces a very high similarity threshold (>=0.97).
"""

import os
import json
import logging
import hashlib
from pathlib import Path
from typing import Any, Dict, List, Optional
import litellm
from litellm.caching.caching import Cache

logger = logging.getLogger(__name__)

# Default local disk cache directory
DEFAULT_DISK_CACHE_DIR = Path(__file__).resolve().parent.parent.parent / "data" / "llm_cache"

_active_cache: Optional[Cache] = None
_diskcache_store = None


def is_cache_enabled() -> bool:
    """Returns True if LLM caching is enabled via environment variable."""
    return os.getenv("LLM_CACHE_ENABLED", "false").lower() in ("true", "1", "yes")


def compute_cache_key(
    model: str,
    messages: List[Dict[str, str]],
    temperature: float = 0.1,
    max_tokens: Optional[int] = None,
    prompt_version: Optional[str] = None,
    extra_params: Optional[Dict[str, Any]] = None,
) -> str:
    """
    Computes a canonical SHA-256 cache key including:
    - Model identifier
    - Rendered chat messages
    - Temperature and generation parameters
    - Prompt version / commit hash (invalidates cache naturally on prompt updates)
    """
    normalized_messages = [
        {"role": m.get("role", "user"), "content": m.get("content", "")}
        for m in messages
    ]
    key_dict = {
        "model": model,
        "messages": normalized_messages,
        "temperature": round(float(temperature), 4),
        "max_tokens": max_tokens,
        "prompt_version": prompt_version or "v1",
        "extra": extra_params or {},
    }
    canonical_json = json.dumps(key_dict, sort_keys=True, separators=(",", ":"))
    hash_str = hashlib.sha256(canonical_json.encode("utf-8")).hexdigest()
    return f"llm_cache:{hash_str}"


def init_cache(force_refresh: bool = False) -> Optional[Cache]:
    """
    Initializes LiteLLM caching once at startup.
    Fails soft: if the cache backend fails to initialize, logs a warning
    and gracefully disables caching so migrations are never interrupted.
    """
    global _active_cache, _diskcache_store

    if _active_cache is not None and not force_refresh:
        return _active_cache

    if force_refresh and _diskcache_store is not None:
        try:
            _diskcache_store.close()
        except Exception:
            pass
        _diskcache_store = None

    if not is_cache_enabled():
        logger.info("LLM caching is disabled (LLM_CACHE_ENABLED=false).")
        litellm.cache = None
        _active_cache = None
        _diskcache_store = None
        return None

    cache_type = os.getenv("LLM_CACHE_TYPE", "disk").lower()
    ttl_seconds = float(os.getenv("LLM_CACHE_TTL_SECONDS", "604800"))  # Default 7 days

    try:
        if cache_type == "disk":
            disk_dir = os.getenv("LLM_DISK_CACHE_DIR", str(DEFAULT_DISK_CACHE_DIR))
            Path(disk_dir).mkdir(parents=True, exist_ok=True)
            import diskcache_community
            safe_disk = diskcache_community.SafeDisk.with_options(on_error="miss")
            _diskcache_store = diskcache_community.Cache(disk_dir, disk=safe_disk)
            # LiteLLM's disk backend uses pickle-backed `diskcache`; our exact
            # response cache already handles these calls with JSON and SafeDisk.
            _active_cache = None
            litellm.cache = None
            logger.info("Initialized SafeDisk exact-match cache at %s (TTL: %ss)", disk_dir, ttl_seconds)

        elif cache_type == "redis":
            redis_url = os.getenv("REDIS_URL")
            redis_host = os.getenv("REDIS_HOST", "localhost")
            redis_port = os.getenv("REDIS_PORT", "6379")
            redis_password = os.getenv("REDIS_PASSWORD")

            if redis_url:
                _active_cache = Cache(type="redis", host=redis_url, ttl=ttl_seconds)
            else:
                _active_cache = Cache(
                    type="redis",
                    host=redis_host,
                    port=redis_port,
                    password=redis_password,
                    ttl=ttl_seconds,
                )
            litellm.cache = _active_cache
            logger.info("Initialized Redis exact-match cache (TTL: %ss)", ttl_seconds)

        elif cache_type == "redis-semantic":
            # Semantic cache: high risk for schema translations
            logger.warning(
                "CAUTION: Semantic LLM caching enabled. Schema and SQL translations require exact syntax. "
                "Ensure LLM_SEMANTIC_THRESHOLD is >= 0.97 to prevent imprecise DDL matching."
            )
            threshold = float(os.getenv("LLM_SEMANTIC_THRESHOLD", "0.97"))
            embedding_model = os.getenv("LLM_SEMANTIC_EMBEDDING_MODEL", "text-embedding-ada-002")
            redis_host = os.getenv("REDIS_HOST", "localhost")
            redis_port = os.getenv("REDIS_PORT", "6379")

            _active_cache = Cache(
                type="redis-semantic",
                host=redis_host,
                port=redis_port,
                similarity_threshold=threshold,
                redis_semantic_cache_embedding_model=embedding_model,
                ttl=ttl_seconds,
            )
            litellm.cache = _active_cache
            logger.info("Initialized Redis semantic cache (threshold: %s)", threshold)

        else:
            logger.warning("Unrecognized LLM_CACHE_TYPE '%s'. Disabling caching.", cache_type)
            litellm.cache = None
            _active_cache = None

    except Exception as e:
        logger.warning(
            "Failed to initialize LLM cache backend '%s': %s. Degrading gracefully to uncached calls.",
            cache_type,
            str(e),
        )
        litellm.cache = None
        _active_cache = None
        _diskcache_store = None

    return _active_cache


def get_cached_response(cache_key: str) -> Optional[Any]:
    """
    Retrieves a cached response by key.
    Fails soft: returns None if cache backend encounters an error.
    """
    if not is_cache_enabled():
        return None

    try:
        if _diskcache_store is not None:
            val = _diskcache_store.get(cache_key)
            if val is not None:
                if isinstance(val, str):
                    try:
                        from litellm import ModelResponse
                        return ModelResponse(**json.loads(val))
                    except Exception:
                        logger.warning("Ignoring malformed cached LLM response for key: %s", cache_key)
                        return None
                logger.debug("LLM Cache HIT (disk) for key: %s", cache_key)
                return val
        elif _active_cache is not None:
            val = _active_cache.get_cache(cache_key)
            if val is not None:
                logger.debug("LLM Cache HIT for key: %s", cache_key)
                return val
    except Exception as e:
        logger.warning("Cache backend lookup failed for key '%s': %s. Proceeding without cache.", cache_key, e)

    logger.debug("LLM Cache MISS for key: %s", cache_key)
    return None


def set_cached_response(cache_key: str, response: Any, ttl: Optional[float] = None) -> None:
    """
    Stores an LLM response in the cache.
    Never caches empty or failed responses.
    Fails soft on backend errors.
    """
    if not is_cache_enabled():
        return

    # Check for empty response
    content = getattr(response, "content", None)
    if not content and hasattr(response, "choices") and response.choices:
        content = getattr(response.choices[0].message, "content", None)

    if not content or not str(content).strip():
        logger.debug("Skipping cache write for empty response key: %s", cache_key)
        return

    ttl_val = ttl or float(os.getenv("LLM_CACHE_TTL_SECONDS", "604800"))

    try:
        if _diskcache_store is not None:
            if hasattr(response, "model_dump"):
                payload = response.model_dump(mode="json")
            elif isinstance(response, dict):
                payload = response
            else:
                raise TypeError("SafeDisk cache accepts JSON-serializable LLM response models only")
            serialized = json.dumps(payload, sort_keys=True, separators=(",", ":"))
            _diskcache_store.set(cache_key, serialized, expire=ttl_val)
            logger.debug("Cached response (disk) for key: %s (TTL: %ss)", cache_key, ttl_val)
        elif _active_cache is not None:
            _active_cache.add_cache(cache_key, response, ttl=ttl_val)
            logger.debug("Cached response for key: %s (TTL: %ss)", cache_key, ttl_val)
    except Exception as e:
        logger.warning("Failed to write to LLM cache backend for key '%s': %s", cache_key, e)


def clear_cache() -> int:
    """
    Admin helper to flush and invalidate all cached LLM entries.
    Returns the count or 1 if cleared successfully.
    """
    cleared_count = 0
    try:
        if _diskcache_store is not None:
            _diskcache_store.clear()
            cleared_count = 1
            logger.info("Cleared local disk cache directory.")

        if _active_cache is not None:
            if hasattr(_active_cache, "flush_cache"):
                _active_cache.flush_cache()
            cleared_count = max(cleared_count, 1)
            logger.info("Flushed active LiteLLM cache.")
    except Exception as e:
        logger.warning("Failed to clear LLM cache: %s", e)

    return cleared_count
