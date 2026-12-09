import pytest
from unittest.mock import AsyncMock, patch
from litellm import ModelResponse, Choices, Message

from evals.evaluators import (
    check_syntax_valid,
    check_normalized_match,
    check_no_markdown_or_chatter,
    check_identifier_preservation,
    check_llm_judge,
)


def test_syntax_valid_passing():
    """Verify check_syntax_valid passes for valid Postgres, MySQL, and TSQL."""
    # Postgres
    ok, _ = check_syntax_valid(
        "CREATE TABLE users (id SERIAL PRIMARY KEY, name VARCHAR(100));",
        "postgres",
    )
    assert ok is True

    # MySQL
    ok_mysql, _ = check_syntax_valid(
        "CREATE TABLE orders (id INT AUTO_INCREMENT PRIMARY KEY, total DECIMAL(10,2));",
        "mysql",
    )
    assert ok_mysql is True

    # T-SQL / MSSQL
    ok_tsql, _ = check_syntax_valid(
        "SELECT TOP 10 id, name FROM customers;",
        "mssql",
    )
    assert ok_tsql is True


def test_syntax_valid_failing():
    """Verify check_syntax_valid fails on invalid syntax or empty input."""
    # Syntax error: unclosed parenthesis
    ok, err = check_syntax_valid(
        "CREATE TABLE users (id INT PRIMARY KEY, name VARCHAR(100);",
        "postgres",
    )
    assert ok is False
    assert "Syntax Error" in err

    # Empty input
    ok_empty, _ = check_syntax_valid("", "postgres")
    assert ok_empty is False


def test_normalized_match_passing():
    """Verify check_normalized_match ignores whitespace and casing differences."""
    sql1 = "CREATE TABLE products ( id INTEGER PRIMARY KEY , price NUMERIC(10, 2) );"
    sql2 = "create table products (id integer primary key, price numeric(10,2));"

    ok, msg = check_normalized_match(sql1, sql2, "postgres")
    assert ok is True
    assert "matches" in msg.lower()


def test_normalized_match_failing():
    """Verify check_normalized_match fails when column names or definitions differ."""
    sql1 = "CREATE TABLE products (id INT PRIMARY KEY, price DECIMAL(10, 2));"
    sql2 = "CREATE TABLE products (id INT PRIMARY KEY, discount DECIMAL(10, 2));"

    ok, _ = check_normalized_match(sql1, sql2, "postgres")
    assert ok is False


def test_no_markdown_or_chatter_passing():
    """Verify check_no_markdown_or_chatter passes on pure SQL output."""
    clean_sql = "CREATE TABLE customers (id INT PRIMARY KEY, email VARCHAR(255));"
    ok, _ = check_no_markdown_or_chatter(clean_sql)
    assert ok is True


def test_no_markdown_or_chatter_failing():
    """Verify check_no_markdown_or_chatter detects code blocks and conversational chatter."""
    # Fails with markdown fence
    fenced = "```sql\nCREATE TABLE test (id INT);\n```"
    ok_fence, err_fence = check_no_markdown_or_chatter(fenced)
    assert ok_fence is False
    assert "markdown code block" in err_fence

    # Fails with conversational intro
    intro = "Here is the translated SQL code:\nCREATE TABLE test (id INT);"
    ok_intro, err_intro = check_no_markdown_or_chatter(intro)
    assert ok_intro is False
    assert "conversational chatter" in err_intro

    # Fails with conversational outro
    outro = "CREATE TABLE test (id INT);\nNote that I converted the types."
    ok_outro, err_outro = check_no_markdown_or_chatter(outro)
    assert ok_outro is False
    assert "conversational commentary" in err_outro


def test_identifier_preservation_passing():
    """Verify check_identifier_preservation scores 1.0 when all identifiers appear."""
    source_sql = "CREATE TABLE customers (customer_id INT, customer_email VARCHAR(100));"
    target_sql = "CREATE TABLE customers (customer_id INTEGER, customer_email TEXT);"

    score, msg = check_identifier_preservation(source_sql, target_sql, "postgres")
    assert score == 1.0
    assert "preserved" in msg.lower()


def test_identifier_preservation_failing():
    """Verify check_identifier_preservation drops score when identifiers are missing/altered."""
    source_sql = "CREATE TABLE order_items (order_id INT, product_sku VARCHAR(50), item_price DECIMAL);"
    # target renamed product_sku to item_code and omitted item_price
    target_sql = "CREATE TABLE order_items (order_id INT, item_code VARCHAR(50));"

    score, msg = check_identifier_preservation(source_sql, target_sql, "postgres")
    assert score < 1.0
    assert "Missing" in msg


@pytest.mark.asyncio
async def test_llm_judge():
    """Verify LLM judge parses score and commentary from model."""
    mock_judge_response = ModelResponse(
        id="resp-judge",
        choices=[Choices(message=Message(
            content='{"score": 0.95, "reasoning": "Semantics perfectly preserved with idiomatic types."}',
            role="assistant",
        ))],
        model="openai/gpt-4o-mini",
    )

    with patch("litellm.acompletion", new_callable=AsyncMock) as mock_acomp:
        mock_acomp.return_value = mock_judge_response
        score, reason = await check_llm_judge(
            input_sql="CREATE TABLE t (id INT);",
            actual_output="CREATE TABLE t (id INTEGER);",
            expected_output="CREATE TABLE t (id INTEGER);",
            source_dialect="mysql",
            target_dialect="postgres",
        )

        assert score == 0.95
        assert "Semantics perfectly preserved" in reason
