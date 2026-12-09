"""
Evaluator implementations for database migration evaluations.

Includes 5 evaluators:
1. syntax_valid: Target dialect SQL syntax verification using sqlglot
2. normalized_match: Canonical AST/SQL comparison (ignoring whitespace & casing)
3. no_markdown_or_chatter: Output purity check (zero markdown fences, zero prose)
4. identifier_preservation: Table/column identifier retention check
5. llm_judge: Rubric-based semantic equivalence evaluation by an independent model
"""

import re
import logging
from typing import Any, Dict, List, Optional, Set, Tuple
import sqlglot
from sqlglot import exp, errors

logger = logging.getLogger(__name__)

DIALECT_MAP = {
    "postgres": "postgres",
    "postgresql": "postgres",
    "mysql": "mysql",
    "mssql": "tsql",
    "sqlserver": "tsql",
    "sql server": "tsql",
    "oracle": "oracle",
    "sqlite": "sqlite",
}


def _normalize_dialect_name(dialect: str) -> str:
    """Maps project dialect names to sqlglot dialect identifiers."""
    d = (dialect or "postgres").lower().strip()
    return DIALECT_MAP.get(d, "postgres")


def _clean_sql(sql_str: str) -> str:
    """Helper to remove surrounding whitespace, code fence remnants, and delimiter tags."""
    if not sql_str:
        return ""
    cleaned = re.sub(r"^```(?:sql)?\s*", "", sql_str.strip(), flags=re.IGNORECASE)
    cleaned = re.sub(r"\s*```$", "", cleaned.strip())
    # Remove MySQL DELIMITER commands that sqlglot doesn't parse directly
    cleaned = re.sub(r"DELIMITER\s+[\$\;\/]+", "", cleaned, flags=re.IGNORECASE)
    return cleaned.strip()


def check_syntax_valid(sql_text: str, dialect: str) -> Tuple[bool, str]:
    """
    Parses the SQL output with sqlglot in the target dialect.
    Returns (is_valid, error_message).
    """
    if not sql_text or not sql_text.strip():
        return False, "Output is empty"

    cleaned = _clean_sql(sql_text)
    target_dialect = _normalize_dialect_name(dialect)

    try:
        # Check if sql parses
        parsed = sqlglot.parse(cleaned, read=target_dialect)
        if not parsed or all(p is None for p in parsed):
            return False, "Failed to parse valid SQL AST"
        return True, "Syntax is valid"
    except (errors.ParseError, errors.SqlglotError, Exception) as e:
        return False, f"Syntax Error in {target_dialect}: {str(e)}"


def check_normalized_match(actual_sql: str, expected_sql: str, dialect: str) -> Tuple[bool, str]:
    """
    Compares sqlglot-normalized ASTs / transpiled SQL (ignores whitespace and casing).
    Returns (is_match, comment).
    """
    cleaned_act = _clean_sql(actual_sql)
    cleaned_exp = _clean_sql(expected_output := expected_sql)
    target_dialect = _normalize_dialect_name(dialect)

    try:
        norm_actual = sqlglot.transpile(cleaned_act, read=target_dialect, write=target_dialect, pretty=False)
        norm_expected = sqlglot.transpile(cleaned_exp, read=target_dialect, write=target_dialect, pretty=False)

        norm_act_str = "; ".join(s.strip().upper() for s in norm_actual if s.strip())
        norm_exp_str = "; ".join(s.strip().upper() for s in norm_expected if s.strip())

        if norm_act_str == norm_exp_str:
            return True, "Normalized AST matches expected output"

        # Check token-level equivalence if transpiler slightly diverged
        t1 = re.sub(r"\s+", " ", norm_act_str).replace('"', "").replace("`", "")
        t2 = re.sub(r"\s+", " ", norm_exp_str).replace('"', "").replace("`", "")
        if t1 == t2:
            return True, "Normalized tokens match expected output"

        return False, "Normalized AST does not match expected output"
    except Exception as e:
        # Fallback to normalized regex comparison if complex block
        n1 = re.sub(r"\s+", " ", cleaned_act).strip().upper()
        n2 = re.sub(r"\s+", " ", cleaned_exp).strip().upper()
        if n1 == n2:
            return True, "Normalized text matches expected"
        return False, f"Normalized comparison failed: {str(e)}"


def check_no_markdown_or_chatter(text: str) -> Tuple[bool, str]:
    """
    Ensures output is raw SQL only:
    - No code fences (```sql or ```)
    - No conversational intro or commentary
    Returns (is_clean, comment).
    """
    if not text:
        return False, "Empty output"

    # 1. Check for code fences
    if "```" in text:
        return False, "Output contains markdown code block fences (```)"

    # 2. Check for common conversational intros
    lower = text.strip().lower()
    chatter_intros = [
        "here is", "sure", "certainly", "below is", "i have translated",
        "here's the", "the translated sql", "as requested", "to translate this"
    ]
    for intro in chatter_intros:
        if lower.startswith(intro):
            return False, f"Output starts with conversational chatter: '{intro}'"

    # 3. Check for closing conversational notes
    chatter_outros = [
        "explanation:", "note that", "hope this helps", "let me know", "in summary"
    ]
    for outro in chatter_outros:
        if outro in lower[-150:]:
            return False, f"Output ends with conversational commentary: '{outro}'"

    return True, "Clean output without markdown or conversational chatter"


def extract_identifiers(sql_text: str, dialect: str = "postgres") -> Set[str]:
    """Extracts table and column identifiers from SQL statements."""
    identifiers: Set[str] = set()
    cleaned = _clean_sql(sql_text)
    target_dialect = _normalize_dialect_name(dialect)

    try:
        parsed = sqlglot.parse(cleaned, read=target_dialect)
        for tree in parsed:
            if tree is None:
                continue
            for node in tree.find_all(exp.Table):
                if node.name:
                    identifiers.add(node.name.lower().strip('"\'`[]'))
            for node in tree.find_all(exp.Column):
                if node.name:
                    identifiers.add(node.name.lower().strip('"\'`[]'))
            for node in tree.find_all(exp.ColumnDef):
                if node.name:
                    identifiers.add(node.name.lower().strip('"\'`[]'))
    except Exception:
        pass

    # Regex fallback if AST didn't extract identifiers
    if not identifiers:
        # Match words after TABLE, VIEW, TRIGGER, ON, REFERENCES, or column definitions
        matches = re.findall(
            r'(?:TABLE|VIEW|TRIGGER|ON|REFERENCES)\s+[`"\[]?([a-zA-Z0-9_]+)[`"\]]?',
            sql_text,
            flags=re.IGNORECASE,
        )
        identifiers.update(m.lower() for m in matches if m)

    # Filter out common SQL keywords that regex might pick up
    sql_keywords = {
        "int", "integer", "varchar", "char", "text", "decimal", "numeric", "boolean",
        "date", "timestamp", "primary", "key", "not", "null", "check", "default", "table"
    }
    return identifiers - sql_keywords


def check_identifier_preservation(input_sql: str, output_sql: str, source_dialect: str = "postgres") -> Tuple[float, str]:
    """
    Checks that all table and column names from the input appear in the output.
    Returns (score between 0.0 and 1.0, comment).
    """
    expected_identifiers = extract_identifiers(input_sql, source_dialect)
    if not expected_identifiers:
        return 1.0, "No identifiers to verify"

    output_lower = output_sql.lower()
    found = {ident for ident in expected_identifiers if re.search(rf'\b{re.escape(ident)}\b', output_lower)}

    ratio = len(found) / len(expected_identifiers)
    missing = expected_identifiers - found
    if missing:
        return ratio, f"Preserved {len(found)}/{len(expected_identifiers)} identifiers. Missing: {sorted(list(missing))}"
    return 1.0, f"All {len(expected_identifiers)} identifiers preserved"


async def check_llm_judge(
    input_sql: str,
    actual_output: str,
    expected_output: str,
    source_dialect: str,
    target_dialect: str,
    judge_model: str = "openai/gpt-4o-mini",
) -> Tuple[float, str]:
    """
    Rubric-based semantic equivalence evaluation by an independent LLM judge.
    Returns (score [0.0-1.0], reasoning).
    """
    from litellm import acompletion

    judge_prompt = f"""You are an expert SQL verification judge. Evaluate whether the candidate SQL translation is semantically and logically equivalent to the reference expected SQL for the target dialect ({target_dialect}).

Source ({source_dialect}):
{input_sql}

Candidate Output:
{actual_output}

Expected Reference:
{expected_output}

Rubric:
- 1.0: Perfect semantic equivalence, constraints and types properly mapped, valid target syntax.
- 0.8: Logically correct with minor stylistic or naming variations that do not affect execution.
- 0.5: Partial translation; some constraints or types missed, but core structure remains.
- 0.0: Broken syntax, wrong target dialect, missing columns, or altered data semantics.

Respond ONLY with valid JSON:
{{"score": <float between 0.0 and 1.0>, "reasoning": "<short explanation>"}}
"""
    try:
        response = await acompletion(
            model=judge_model,
            messages=[{"role": "user", "content": judge_prompt}],
            temperature=0.0,
        )
        content = response.choices[0].message.content or "{}"
        from backend.services.llm_service import extract_json_from_llm
        parsed = extract_json_from_llm(content)
        score = float(parsed.get("score", 0.0))
        reasoning = parsed.get("reasoning", "LLM Judge evaluation completed")
        return max(0.0, min(1.0, score)), reasoning
    except Exception as e:
        logger.warning("LLM Judge evaluation skipped or failed: %s", e)
        return 0.5, f"LLM Judge error: {str(e)}"


# ------------------------------------------------------------------------------
# LangSmith Evaluator Adapters
# Compatible with langsmith.evaluate(..., evaluators=[...])
# ------------------------------------------------------------------------------

def syntax_valid_evaluator(run: Any, example: Any) -> Dict[str, Any]:
    """LangSmith evaluator for target dialect syntax validation."""
    output = getattr(run, "outputs", {}).get("output", "")
    target_dialect = getattr(example, "inputs", {}).get("target_dialect", "postgres")
    is_valid, comment = check_syntax_valid(output, target_dialect)
    return {"key": "syntax_valid", "score": 1.0 if is_valid else 0.0, "comment": comment}


def normalized_match_evaluator(run: Any, example: Any) -> Dict[str, Any]:
    """LangSmith evaluator for normalized AST comparison."""
    output = getattr(run, "outputs", {}).get("output", "")
    expected = getattr(example, "outputs", {}).get("expected_output", "")
    target_dialect = getattr(example, "inputs", {}).get("target_dialect", "postgres")
    is_match, comment = check_normalized_match(output, expected, target_dialect)
    return {"key": "normalized_match", "score": 1.0 if is_match else 0.0, "comment": comment}


def no_markdown_evaluator(run: Any, example: Any) -> Dict[str, Any]:
    """LangSmith evaluator for markdown and conversational chatter absence."""
    output = getattr(run, "outputs", {}).get("output", "")
    is_clean, comment = check_no_markdown_or_chatter(output)
    return {"key": "no_markdown_or_chatter", "score": 1.0 if is_clean else 0.0, "comment": comment}


def identifier_preservation_evaluator(run: Any, example: Any) -> Dict[str, Any]:
    """LangSmith evaluator for table and column identifier preservation."""
    output = getattr(run, "outputs", {}).get("output", "")
    input_sql = getattr(example, "inputs", {}).get("input", "")
    source_dialect = getattr(example, "inputs", {}).get("source_dialect", "postgres")
    score, comment = check_identifier_preservation(input_sql, output, source_dialect)
    return {"key": "identifier_preservation", "score": score, "comment": comment}
