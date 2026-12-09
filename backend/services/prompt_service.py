import os
import time
import logging
import hashlib
from dataclasses import dataclass
from pathlib import Path
from typing import Any, Dict, List, Optional
import yaml

logger = logging.getLogger(__name__)

# Base directory for local prompt YAML definitions
PROMPTS_DIR = Path(__file__).resolve().parent.parent / "prompts"


@dataclass
class RenderedPrompt:
    """Carries formatted prompt messages, version metadata, and provenance source."""

    name: str
    messages: List[Dict[str, str]]
    version: str
    source: str  # "hub" | "cache" | "local"
    default_model_params: Optional[Dict[str, Any]] = None

    @property
    def text(self) -> str:
        """Returns the primary string content for single-prompt interfaces."""
        if not self.messages:
            return ""
        # If user message present, return it; otherwise return first message
        user_msg = next((m["content"] for m in self.messages if m.get("role") == "user"), None)
        return user_msg if user_msg is not None else self.messages[0]["content"]

    def __str__(self) -> str:
        return self.text


@dataclass
class _CachedPromptTemplate:
    """Internal cache entry storing parsed template, declaration, and TTL."""

    name: str
    description: str
    input_variables: List[str]
    messages: List[Dict[str, str]]
    default_model_params: Dict[str, Any]
    version: str
    source: str
    expires_at: float


# In-memory TTL cache for prompt templates
_prompt_cache: Dict[str, _CachedPromptTemplate] = {}


def clear_prompt_cache() -> None:
    """Clears the in-memory prompt TTL cache (useful in tests)."""
    _prompt_cache.clear()


def _compute_local_version(file_path: Path) -> str:
    """Computes a short sha256 checksum of the local YAML prompt file."""
    try:
        content = file_path.read_bytes()
        return hashlib.sha256(content).hexdigest()[:10]
    except Exception:
        return "local-v1"


def _render_template_text(template_text: str, variables: Dict[str, Any]) -> str:
    """
    Renders variables into a template string using exact key substitution.
    Preserves curly braces for SQL patterns (e.g. JSON, functions) by doing
    targeted variable replacement rather than open str.format().
    """
    rendered = template_text
    for key, val in variables.items():
        placeholder = f"{{{key}}}"
        rendered = rendered.replace(placeholder, str(val))
    return rendered


def _load_local_prompt(name: str) -> Dict[str, Any]:
    """Loads and parses a local YAML prompt definition."""
    yaml_path = PROMPTS_DIR / f"{name}.yaml"
    if not yaml_path.exists():
        raise FileNotFoundError(f"Local prompt YAML not found for '{name}' at {yaml_path}")

    with open(yaml_path, "r", encoding="utf-8") as f:
        data = yaml.safe_load(f)

    if not isinstance(data, dict):
        raise ValueError(f"Invalid YAML structure in prompt '{name}'")

    data["version"] = _compute_local_version(yaml_path)
    return data


def _pull_from_langsmith_hub(name: str, tag: str) -> Optional[Dict[str, Any]]:
    """Attempts to pull a prompt template from LangSmith Prompt Hub."""
    try:
        from langsmith import Client
        client = Client()
        full_name = f"{name}:{tag}" if tag and tag != "local" else name
        try:
            hub_prompt = client.pull_prompt(full_name)
        except Exception:
            hub_prompt = client.pull_prompt(name)

        # Extract messages from hub prompt object
        messages = []
        if hasattr(hub_prompt, "messages"):
            for m in hub_prompt.messages:
                role = "user"
                type_name = type(m).__name__.lower()
                if "system" in type_name:
                    role = "system"
                elif "ai" in type_name or "assistant" in type_name:
                    role = "assistant"
                elif "human" in type_name or "user" in type_name:
                    role = "user"

                content = ""
                if hasattr(m, "prompt") and hasattr(m.prompt, "template"):
                    content = m.prompt.template
                elif hasattr(m, "content"):
                    content = m.content
                messages.append({"role": role, "content": content})
        elif hasattr(hub_prompt, "template"):
            messages.append({"role": "user", "content": hub_prompt.template})

        input_variables = getattr(hub_prompt, "input_variables", [])
        commit_hash = (
            getattr(hub_prompt, "commit_hash", None)
            or getattr(hub_prompt, "metadata", {}).get("lc_hub_commit_hash")
            or tag
        )

        return {
            "name": name,
            "description": getattr(hub_prompt, "description", ""),
            "input_variables": list(input_variables),
            "messages": messages,
            "default_model_params": {},
            "version": str(commit_hash)[:10],
            "source": "hub",
        }
    except Exception as e:
        logger.warning(
            "Failed to pull prompt '%s:%s' from LangSmith Hub (%s: %s). "
            "Gracefully degrading to local fallback file.",
            name,
            tag,
            type(e).__name__,
            str(e),
        )
        return None


def get_prompt(
    name: str,
    *,
    tag: Optional[str] = None,
    variables: Optional[Dict[str, Any]] = None,
) -> RenderedPrompt:
    """
    Retrieves and renders a prompt template.

    Lookup hierarchy:
    1. In-memory TTL cache
    2. LangSmith Prompt Hub (if PROMPT_SOURCE == 'hub')
    3. Local YAML file in backend/prompts/<name>.yaml (source of truth and fallback)
    """
    prompt_tag = tag or os.getenv("PROMPT_TAG", "prod")
    cache_key = f"{name}:{prompt_tag}"
    ttl_seconds = float(os.getenv("PROMPT_CACHE_TTL_SECONDS", "300"))
    now = time.time()

    template: Optional[_CachedPromptTemplate] = None
    served_from_cache = False

    # 1. Check TTL Cache
    cached = _prompt_cache.get(cache_key)
    if cached and cached.expires_at > now:
        template = cached
        served_from_cache = True

    # 2. Try LangSmith Prompt Hub if configured and not cached
    if template is None and os.getenv("PROMPT_SOURCE", "local").lower() == "hub":
        hub_data = _pull_from_langsmith_hub(name, prompt_tag)
        if hub_data:
            template = _CachedPromptTemplate(
                name=name,
                description=hub_data.get("description", ""),
                input_variables=hub_data.get("input_variables", []),
                messages=hub_data.get("messages", []),
                default_model_params=hub_data.get("default_model_params", {}),
                version=hub_data.get("version", prompt_tag),
                source="hub",
                expires_at=now + ttl_seconds,
            )
            _prompt_cache[cache_key] = template

    # 3. Fallback to Local YAML
    if template is None:
        local_data = _load_local_prompt(name)
        template = _CachedPromptTemplate(
            name=name,
            description=local_data.get("description", ""),
            input_variables=local_data.get("input_variables", []),
            messages=local_data.get("messages", []),
            default_model_params=local_data.get("default_model_params", {}),
            version=local_data.get("version", "local-v1"),
            source="local",
            expires_at=now + ttl_seconds,
        )
        _prompt_cache[cache_key] = template

    # Validate input variables
    supplied_vars = variables or {}
    declared_vars = set(template.input_variables)
    missing_vars = declared_vars - set(supplied_vars.keys())
    if missing_vars:
        raise ValueError(
            f"Missing required input variables for prompt '{name}': {sorted(list(missing_vars))}. "
            f"Supplied variables: {list(supplied_vars.keys())}"
        )

    # Render variables into messages
    rendered_messages: List[Dict[str, str]] = []
    for msg in template.messages:
        content = msg.get("content", "")
        if supplied_vars:
            content = _render_template_text(content, supplied_vars)
        rendered_messages.append({"role": msg.get("role", "user"), "content": content})

    provenance = "cache" if served_from_cache else template.source

    return RenderedPrompt(
        name=template.name,
        messages=rendered_messages,
        version=template.version,
        source=provenance,
        default_model_params=template.default_model_params,
    )
