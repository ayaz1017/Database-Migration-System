from backend.services.llm_service import LLMService
from structlog import get_logger

logger = get_logger()

from backend.services.prompt_service import get_prompt

# Retained for backward compatibility
SQL_PROMPT_TEMPLATE = get_prompt("sql_translation", variables={"source_db": "{source_db}", "target_db": "{target_db}", "source_sql": "{source_sql}"}).text


class SQLAgent:
    def __init__(self) -> None:
        self.llm = LLMService()

    async def translate_sql(self, source_db: str, target_db: str, source_sql: str) -> str:
        logger.info(f"SQLAgent translating SQL from {source_db} to {target_db}")
        rendered = get_prompt(
            "sql_translation",
            variables={
                "source_db": source_db,
                "target_db": target_db,
                "source_sql": source_sql,
            },
        )
        result = await self.llm.generate_response(
            rendered.text,
            agent_name="SQLAgent",
            task="translate_sql",
            source_dialect=source_db,
            target_dialect=target_db,
            prompt_name=rendered.name,
            prompt_version=rendered.version,
            prompt_source=rendered.source,
        )
        return result.replace("```sql", "").replace("```", "").strip()


sql_agent = SQLAgent()
