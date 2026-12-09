import logging
import time
import pytest
from unittest.mock import Mock, patch

from backend.services.prompt_service import (
    get_prompt,
    clear_prompt_cache,
    RenderedPrompt,
)


@pytest.fixture(autouse=True)
def clean_cache():
    """Ensure empty prompt cache for each test."""
    clear_prompt_cache()
    yield
    clear_prompt_cache()


def test_schema_analysis_snapshot():
    """Snapshot test: verify byte-identical output for schema_analysis."""
    ddl_sample = "CREATE TABLE users (id INT PRIMARY KEY, name VARCHAR(100));"
    expected = (
        "Analyze this DDL for a database migration. Return ONLY valid JSON with keys: "
        "warnings (list[str]), recommendations (list[str]), unsupported_object_explanations (list[str]).\n"
        f"DDL:\n{ddl_sample}"
    )

    rendered = get_prompt("schema_analysis", variables={"ddl_text": ddl_sample})
    assert rendered.text == expected
    assert rendered.source == "local"
    assert rendered.name == "schema_analysis"


def test_sql_translation_snapshot():
    """Snapshot test: verify byte-identical output for sql_translation."""
    expected = """
You are an expert SQL Developer. 
Translate the following SQL code (stored procedure, view, function, or trigger) from mssql to postgres.
Use best practices and optimal functions for postgres.

For example, if translating MSSQL to PostgreSQL:
- ISNULL() becomes COALESCE()
- GETDATE() becomes CURRENT_TIMESTAMP or NOW()
- TOP N becomes LIMIT N

Source SQL:
SELECT TOP 10 * FROM orders;

Output ONLY the raw SQL for the target database. Do not include markdown formatting or explanations.
"""
    rendered = get_prompt(
        "sql_translation",
        variables={
            "source_db": "mssql",
            "target_db": "postgres",
            "source_sql": "SELECT TOP 10 * FROM orders;",
        },
    )
    assert rendered.text == expected


def test_object_translation_snapshot():
    """Snapshot test: verify byte-identical output for object_translation."""
    expected = """
You are an expert database migration engineer. Your task is to translate a database object (view, procedure, function, or trigger) from mssql to postgres.

Object Type: trigger
Object Name: trg_audit

Source Definition:
CREATE TRIGGER trg_audit ON orders FOR INSERT AS BEGIN SELECT 1 END;

CRITICAL INSTRUCTIONS:
1. Preserve the original logic exactly. Do NOT optimize, simplify, or shorten the code.
2. Translate all syntax and control-flow constructs (e.g. loops, cursors, exception handling, dynamic SQL) to their closest equivalent in the target dialect.
3. If the target is PostgreSQL and the object is a TRIGGER, you must generate TWO distinct statements:
   - First, the trigger function: `CREATE OR REPLACE FUNCTION [func_name]() RETURNS trigger AS $$ ... $$ LANGUAGE plpgsql;`
   - Second, the trigger itself: `CREATE TRIGGER [trigger_name] BEFORE/AFTER [event] ON [table] FOR EACH ROW EXECUTE FUNCTION [func_name]();`
4. If you are uncertain about the exact equivalent of any construct (e.g. specific system functions, cursor behaviors, or complex exception handlers), you MUST insert a comment line starting with exactly "-- TRANSLATION_UNCERTAIN: [brief explanation of uncertainty]" on the line immediately preceding the code in question.
5. If the target is MySQL and the source uses scrollable cursors (e.g. FETCH PRIOR, FETCH FIRST, FETCH LAST), note that MySQL only supports forward-only cursors. Insert a "-- TRANSLATION_UNCERTAIN: MySQL only supports forward-only cursors" comment and approximate as needed.
6. If the source is Oracle:
   - Convert DUAL table references to equivalent target syntax (or remove them if target doesn't need them).
   - Convert DBMS_OUTPUT.PUT_LINE to equivalent logging (e.g. RAISE NOTICE in Postgres, PRINT in MSSQL).
   - Convert ROWNUM logic to LIMIT / TOP / FETCH FIRST syntax.
   - Decompose PACKAGE / PACKAGE BODY into individual functions/procedures prefixed with the package name.
   - Translate Oracle EXCEPTION syntax to equivalent TRY/CATCH blocks or Postgres EXCEPTION blocks.
   - Insert "-- TRANSLATION_UNCERTAIN: DUAL/DBMS_OUTPUT/EXCEPTION" comments if the translation is approximate.
7. If the source is Oracle and the object is an INSTEAD OF trigger, insert a "-- TRANSLATION_UNCERTAIN: INSTEAD OF triggers require manual review on target" comment.
8. If the source is PostgreSQL and the target is MySQL:
   - Remove `AS $$`, `$$ LANGUAGE plpgsql;`, and `RETURNS trigger/void` clauses.
   - Convert `:=` assignments to `SET var = value;`.
   - Convert `::type` casts to `CAST(expr AS type)`.
   - Move DECLARE variables inside the BEGIN block.
   - Replace `RAISE NOTICE` with a comment or remove.
   - Convert `EXCEPTION WHEN OTHERS THEN` to `DECLARE ... HANDLER FOR SQLEXCEPTION`.
   - Replace `ELSIF` with `ELSEIF`.
   - For triggers: merge the trigger function body into an inline `CREATE TRIGGER ... BEGIN ... END` block.
   - Convert `TO_CHAR(date, 'YYYY-MM-DD')` to `DATE_FORMAT(date, '%Y-%m-%d')`.
   - Convert `ILIKE` to `LIKE`.
   - Convert `||` string concatenation to `CONCAT(...)`.
9. Output ONLY the translated SQL/DDL statement(s). Do not include markdown blocks like ```sql or ``` or any explanations outside the code.
"""
    rendered = get_prompt(
        "object_translation",
        variables={
            "source_dialect": "mssql",
            "target_dialect": "postgres",
            "object_type": "trigger",
            "object_name": "trg_audit",
            "source_definition": "CREATE TRIGGER trg_audit ON orders FOR INSERT AS BEGIN SELECT 1 END;",
        },
    )
    assert rendered.text == expected


def test_oracle_to_mysql_snapshot():
    """Snapshot test: verify byte-identical output for oracle_to_mysql_translation."""
    expected = """
You are a SQL expert translating Oracle PL/SQL to MySQL. Follow these rules exactly:

Object Type: procedure
Object Name: sp_sync

Source Definition:
PROCEDURE sp_sync IS BEGIN NULL; END;

SYNTAX DIFFERENCES:
- Oracle CREATE OR REPLACE PROCEDURE → MySQL DROP PROCEDURE IF EXISTS + CREATE PROCEDURE
- Oracle IS/AS → MySQL BEGIN
- Oracle END procedure_name → MySQL END
- Oracle := → MySQL SET var =
- Oracle DBMS_OUTPUT.PUT_LINE → MySQL SELECT (or remove if logging only)
- Oracle EXCEPTION WHEN → MySQL DECLARE ... HANDLER
- Oracle SYSDATE → MySQL NOW()
- Oracle NVL(x,y) → MySQL IFNULL(x,y)
- Oracle DECODE → MySQL CASE WHEN
- Oracle ROWNUM → MySQL LIMIT
- Oracle || (concat) → MySQL CONCAT()
- Oracle TO_DATE → MySQL STR_TO_DATE
- Oracle TO_CHAR → MySQL DATE_FORMAT or CAST(x AS CHAR)
- Oracle DUAL table → MySQL FROM DUAL (MySQL supports DUAL) or remove FROM clause
- Oracle sequences → MySQL AUTO_INCREMENT (remove sequence references)
- Oracle PRAGMA → Remove (no MySQL equivalent)
- Oracle %TYPE, %ROWTYPE → Replace with actual data types

Return ONLY valid MySQL SQL. No explanations.
Add DELIMITER $$ before and $$ DELIMITER after for procedures/triggers/functions.
"""
    rendered = get_prompt(
        "oracle_to_mysql_translation",
        variables={
            "object_type": "procedure",
            "object_name": "sp_sync",
            "source_definition": "PROCEDURE sp_sync IS BEGIN NULL; END;",
        },
    )
    assert rendered.text == expected


def test_missing_input_variables_raises_clear_error():
    """Validate that omitting declared input variables raises a clear ValueError."""
    with pytest.raises(ValueError) as exc_info:
        get_prompt("schema_analysis", variables={})

    assert "Missing required input variables for prompt 'schema_analysis'" in str(exc_info.value)
    assert "ddl_text" in str(exc_info.value)


def test_hub_mocked_to_fail_falls_back_to_local_with_warning(monkeypatch, caplog):
    """
    Test that when PROMPT_SOURCE=hub and the Hub is unreachable/fails,
    it falls back to the local YAML prompt with a warning logged.
    """
    monkeypatch.setenv("PROMPT_SOURCE", "hub")
    monkeypatch.setenv("PROMPT_TAG", "prod")

    mock_client = Mock()
    mock_client.pull_prompt.side_effect = ConnectionError("Could not connect to LangSmith Prompt Hub")

    with patch("langsmith.Client", return_value=mock_client):
        with caplog.at_level(logging.WARNING):
            rendered = get_prompt("test_trigger_translation")

        assert rendered.source == "local"
        assert "CREATE TRIGGER before_insert_order_items" in rendered.text
        assert any(
            "Failed to pull prompt 'test_trigger_translation:prod' from LangSmith Hub" in record.message
            for record in caplog.records
        )


def test_ttl_cache_avoids_repeated_hub_or_disk_reads(monkeypatch):
    """Test that subsequent calls within TTL return from in-memory cache."""
    monkeypatch.setenv("PROMPT_SOURCE", "local")
    monkeypatch.setenv("PROMPT_CACHE_TTL_SECONDS", "300")

    # First call loads from local file
    p1 = get_prompt("test_trigger_translation")
    assert p1.source == "local"

    # Second call should be served from memory cache
    p2 = get_prompt("test_trigger_translation")
    assert p2.source == "cache"
    assert p2.text == p1.text
    assert p2.version == p1.version


def test_ttl_cache_expiration(monkeypatch):
    """Test that cache expires after TTL seconds."""
    monkeypatch.setenv("PROMPT_CACHE_TTL_SECONDS", "0.05")

    p1 = get_prompt("test_trigger_translation")
    assert p1.source == "local"

    # Wait for TTL expiration
    time.sleep(0.06)

    p2 = get_prompt("test_trigger_translation")
    assert p2.source == "local"
