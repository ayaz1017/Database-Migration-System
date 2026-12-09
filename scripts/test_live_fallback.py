"""
Live fallback verification script:
Configures an intentionally bad primary model and valid local Ollama fallback,
executes a translation request, and inspects the router fallback warning and trace metadata.
"""

import os
import asyncio
import logging

logging.basicConfig(level=logging.INFO, format="%(levelname)s: %(message)s")
logger = logging.getLogger(__name__)

# Configure bad primary model and Ollama fallback
os.environ["LLM_PRIMARY_MODEL"] = "openai/non-existent-primary-model"
os.environ["LLM_FALLBACK_MODELS"] = "ollama/llama3.1:8b"
os.environ["OPENAI_API_KEY"] = "sk-invalid-key"
os.environ["LLM_NUM_RETRIES"] = "0"
os.environ["LLM_CACHE_ENABLED"] = "false"

import sys
from pathlib import Path
root_dir = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(root_dir))

from backend.services.llm_service import reset_router, LLMService


async def main():
    reset_router()
    service = LLMService()

    logger.info("Triggering LLM call with bad primary '%s'...", service.primary_model)
    logger.info("Configured fallback chain: %s", service.fallback_models)

    response = await service.generate_response(
        "Translate MySQL to Postgres: CREATE TABLE test_table (id INT PRIMARY KEY, name VARCHAR(50));",
        agent_name="LiveFallbackAgent",
        task="table_ddl",
        source_dialect="mysql",
        target_dialect="postgres",
        prompt_name="object_translation",
        prompt_version="v1.0",
    )

    print("\n" + "=" * 70)
    print("LIVE FALLBACK VERIFICATION REPORT")
    print("=" * 70)
    print(f"Response Received:  {repr(response[:80])}...")
    print(f"Primary Model:      openai/non-existent-primary-model")
    print(f"Model Actually Used:{service.last_model_used}")
    print(f"Fallback Triggered: {service.last_fallback_used}")
    print(f"LangSmith Metadata: {service.last_metadata}")
    print("=" * 70)


if __name__ == "__main__":
    asyncio.run(main())
