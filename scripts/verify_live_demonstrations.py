"""
Verification Script for Live Demonstrations:
1. Live fallback: bad primary key + Ollama fallback, run one migration, check WARNING log & trace metadata.
2. Prompt Hub round trip: set PROMPT_SOURCE=hub, run one migration, confirm source=hub in trace metadata.
"""

import os
import sys
import asyncio
import logging
from pathlib import Path
from dotenv import load_dotenv

root_dir = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(root_dir))
load_dotenv(root_dir / "backend" / ".env")

logging.basicConfig(level=logging.INFO, format="%(levelname)s: %(message)s")
logger = logging.getLogger("LiveVerification")


async def run_live_fallback_demo():
    print("\n" + "=" * 80)
    print("STEP 1: LIVE FALLBACK DEMONSTRATION")
    print("=" * 80)
    print("Configuring intentionally bad primary key/model and local Ollama fallback...")

    os.environ["LLM_PRIMARY_MODEL"] = "openai/non-existent-primary-model"
    os.environ["OPENAI_API_KEY"] = "sk-bad-key-invalid-primary"
    os.environ["LLM_FALLBACK_MODELS"] = "ollama/llama3.1:8b"
    os.environ["LLM_NUM_RETRIES"] = "0"
    os.environ["LLM_CACHE_ENABLED"] = "false"
    os.environ["PROMPT_SOURCE"] = "local"

    from backend.services.llm_service import reset_router, LLMService
    from backend.agents.object_translation_agent import ObjectTranslationAgent
    from backend.models import MigratableObject

    reset_router()
    llm_service = LLMService()
    agent = ObjectTranslationAgent(llm_service=llm_service)

    view_obj = MigratableObject(
        name="v_monthly_sales",
        object_type="view",
        source_definition="CREATE VIEW v_monthly_sales AS SELECT date_format(order_date, '%Y-%m') AS sale_month, SUM(amount) AS total_revenue FROM orders GROUP BY date_format(order_date, '%Y-%m');"
    )

    print(f"\nExecuting migration via ObjectTranslationAgent on '{view_obj.name}' (MySQL -> PostgreSQL)...")
    result = await agent.translate_view(
        view_obj,
        source_dialect="mysql",
        target_dialect="postgres"
    )

    print("\n[MIGRATION RESULT]")
    print(f"Object: {result.object_name} ({result.object_type})")
    print(f"Method: {result.translation_method}")
    print(f"Translated SQL preview: {result.translated_definition[:100]}...")

    print("\n[TRACE METADATA VERIFICATION]")
    metadata = llm_service.last_metadata or {}
    print(f"Primary Configured:  {llm_service.primary_model}")
    print(f"Model Actually Used: {llm_service.last_model_used}")
    print(f"Fallback Used Flag:  {llm_service.last_fallback_used}")
    print(f"LangSmith Trace Dict:{metadata}")

    assert llm_service.last_fallback_used is True, "Expected fallback_used to be True"
    assert "ollama" in str(llm_service.last_model_used).lower(), "Expected ollama model to be used"
    print("\n>>> LIVE FALLBACK VERIFICATION: SUCCESS <<<")


async def run_prompt_hub_demo():
    print("\n" + "=" * 80)
    print("STEP 2: PROMPT HUB ROUND TRIP DEMONSTRATION")
    print("=" * 80)
    print("Setting PROMPT_SOURCE=hub, pulling prompt from LangSmith Prompt Hub...")

    # Use Ollama as primary for local execution
    os.environ["LLM_PRIMARY_MODEL"] = "ollama/llama3.1:8b"
    os.environ["LLM_FALLBACK_MODELS"] = ""
    os.environ["PROMPT_SOURCE"] = "hub"
    os.environ["PROMPT_TAG"] = "prod"
    os.environ["LLM_CACHE_ENABLED"] = "false"

    from backend.services.prompt_service import clear_prompt_cache, get_prompt
    from backend.services.llm_service import reset_router, LLMService
    from backend.agents.sql_agent import SQLAgent

    clear_prompt_cache()
    reset_router()

    # Execute migration via SQLAgent with cold cache -> pulls directly from LangSmith Prompt Hub
    sql_agent = SQLAgent()
    print("\nExecuting migration via SQLAgent (MySQL -> PostgreSQL) with PROMPT_SOURCE=hub...")
    migrated_sql = await sql_agent.translate_sql(
        source_db="mysql",
        target_db="postgres",
        source_sql="SELECT DATE_ADD(created_at, INTERVAL 7 DAY) AS expiry FROM subscriptions;"
    )

    print("\n[MIGRATION RESULT]")
    print(f"Migrated SQL: {migrated_sql[:120]}...")

    print("\n[TRACE METADATA VERIFICATION - FIRST CALL (PULLED FROM HUB)]")
    metadata = sql_agent.llm.last_metadata or {}
    print(f"Prompt Name in Trace:   {metadata.get('prompt_name')}")
    print(f"Prompt Version in Trace:{metadata.get('prompt_version')}")
    print(f"Prompt Source in Trace: {metadata.get('prompt_source')} (source: {metadata.get('source')})")
    print(f"Model Used in Trace:    {metadata.get('model_used')}")
    print(f"LangSmith Trace Dict:   {metadata}")

    assert metadata.get("prompt_source") == "hub" and metadata.get("source") == "hub", "Expected source to be 'hub'"
    print(">>> First call successfully retrieved prompt from LangSmith Prompt Hub (source='hub')")

    # Second call within TTL -> served from in-memory prompt cache
    print("\nExecuting second migration call within TTL...")
    await sql_agent.translate_sql(
        source_db="mysql",
        target_db="postgres",
        source_sql="SELECT CURRENT_TIMESTAMP;"
    )
    cached_metadata = sql_agent.llm.last_metadata or {}
    print(f"Prompt Source on 2nd Call: {cached_metadata.get('prompt_source')} (provenance: in-memory TTL cache)")
    assert cached_metadata.get("prompt_source") == "cache"

    print("\n>>> PROMPT HUB ROUND TRIP VERIFICATION: SUCCESS <<<")


async def main():
    await run_live_fallback_demo()
    await run_prompt_hub_demo()


if __name__ == "__main__":
    asyncio.run(main())
