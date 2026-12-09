# Database Migration Agent — Evaluation & Regression Benchmark Suite

This directory contains the automated evaluation framework, golden dataset, evaluators, and regression gating tools for the Database Migration Agent.

---

## 1. Quickstart

### Run Evaluations Locally
To run evaluations against a model with strict offline/local fallbacks and prompt templates:
```bash
python -m evals.run_eval --model ollama/llama3.1:8b --prompt-tag local --threshold 0.85
```

Or run via the project `Makefile`:
```bash
make eval-local
```

### Run via LangSmith Hub Prompts
When ready to evaluate against production LangSmith Prompt Hub versions:
```bash
python -m evals.run_eval --model openai/gpt-4o-mini --prompt-tag prod --threshold 0.90 --syntax-threshold 0.95
```

---

## 2. Evaluation Metrics

Each test case is evaluated across 4 core automated evaluators (plus an optional secondary LLM judge):

| Evaluator | Method | Passing Criteria | Weight |
| :--- | :--- | :--- | :--- |
| **`syntax_valid`** | Target dialect parsing with `sqlglot` | Hard syntax check; 1.0 if SQL parses without syntax error, 0.0 otherwise | **35%** |
| **`normalized_match`** | AST canonicalization with `sqlglot` | AST comparison ignoring whitespace, indentation, and casing differences | **30%** |
| **`identifier_preservation`** | Identifier extraction (regex / AST) | Checks that table and column names from input are preserved in output | **20%** |
| **`no_markdown_or_chatter`** | Purity check | Verifies output contains only raw SQL (no markdown fences ` ``` `, no conversational prose) | **15%** |
| **`llm_judge`** *(optional)* | `openai/gpt-4o-mini` evaluation | Binary (1.0 or 0.0) semantic correctness and constraint verification | Optional |

### Regression Gate Thresholds
- **Overall Composite Score:** Default threshold `0.90` (or `0.85` in CI).
- **Strict Syntax Validity:** Strict threshold `0.95` (95% valid syntax).
- **Exit Codes:**
  - `0`: All thresholds met. Safe to merge / deploy.
  - `1`: Regression detected below threshold. Blocks CI build.

---

## 3. Comparing Two Runs (A/B Testing & Regression Detection)

When evaluating a new model, prompt variation, or system change, compare the candidate run against a baseline:

```bash
python -m evals.compare \
  --baseline evals/eval_run_baseline.json \
  --candidate evals/eval_run_candidate.json \
  --regression-threshold 0.05
```

The comparison tool:
1. Prints a side-by-side terminal report of per-category composite and syntax scores.
2. Flags any category where performance dropped by more than 5% (`--regression-threshold 0.05`).
3. Highlights all individual test cases that **flipped from pass to fail**.
4. Exits with code `1` if any regression is detected.

---

## 4. Golden Dataset (`evals/golden/golden_dataset.jsonl`)

The dataset contains 35+ curated migration test cases covering 10 key SQL categories across major dialect pairs (MySQL, PostgreSQL, Oracle, SQLite, SQL Server):

1. `tables_constraints` (NOT NULL, UNIQUE, CHECK, FOREIGN KEY with CASCADE)
2. `composite_keys` (Composite PRIMARY KEY and multi-column foreign keys)
3. `indexes` (UNIQUE, composite, and partial / filtered indexes)
4. `views` (Complex view definitions and CTE transformations)
5. `triggers` (Row-level triggers, NEW/OLD record references)
6. `stored_procedures` (Procedure routines, control flow, loops)
7. `data_types` (BLOB/BYTEA, CLOB/TEXT, ENUM, JSON/JSONB, TIMESTAMP)
8. `sequences_autoincrement` (AUTO_INCREMENT to SERIAL/IDENTITY, Oracle SEQUENCE)
9. `default_values` (NOW(), CURRENT_TIMESTAMP, string literals, sequence NEXTVAL)
10. `edge_cases` (Reserved keywords in quotes, unicode identifiers, comments)

### Adding a New Golden Case
Append a new JSON line to `evals/golden/golden_dataset.jsonl`:
```json
{
  "id": "mysql_pg_table_005",
  "category": "tables_constraints",
  "source_dialect": "mysql",
  "target_dialect": "postgres",
  "input": "CREATE TABLE orders (id INT AUTO_INCREMENT PRIMARY KEY, total DECIMAL(10,2) NOT NULL);",
  "expected_output": "CREATE TABLE orders (id SERIAL PRIMARY KEY, total NUMERIC(10, 2) NOT NULL);",
  "notes": "MySQL AUTO_INCREMENT and DECIMAL to PostgreSQL SERIAL and NUMERIC",
  "needs_review": false
}
```

> **Note:** If you are unsure of the exact target SQL translation, mark `"needs_review": true`. Do not guess.

### Cases Flagged for Review (`"needs_review": true`)
The following golden cases have dialect subtleties or multiple valid target representations and have been explicitly flagged with `"needs_review": true`:

| Case ID | Category | Dialect Pair | Reason for Review |
| :--- | :--- | :--- | :--- |
| **`TC-TRG-001`** | `triggers` | MySQL → Postgres | Trigger syntax variation (`EXECUTE FUNCTION` vs legacy `EXECUTE PROCEDURE`, function separation). |
| **`TC-TRG-002`** | `triggers` | MSSQL → Postgres | MSSQL statement-level `inserted` table translated into PostgreSQL row-level `NEW` record. |
| **`TC-TRG-003`** | `triggers` | Postgres → MySQL | Inlining a detached PL/pgSQL trigger function into a MySQL `BEGIN...END` block. |
| **`TC-PROC-002`** | `stored_procedure_snippets` | MSSQL → Postgres | MSSQL `@ OUTPUT` parameter mapped to Postgres `INOUT` with `SELECT INTO` syntax. |
| **`TC-PROC-003`** | `stored_procedure_snippets` | MySQL → Postgres | Procedural control flow (IF/ELSE) and transaction block syntax differences. |
| **`TC-AI-001`** | `auto_increment_sequence` | MySQL → Postgres | Target can be either SQL-standard `GENERATED ALWAYS AS IDENTITY` or PostgreSQL `SERIAL`. |
| **`TC-AI-003`** | `auto_increment_sequence` | Oracle → MySQL | Oracle `NUMBER(10) PRIMARY KEY` without explicit sequence inferred as `INT AUTO_INCREMENT`. |
| **`TC-DEF-003`** | `default_values` | Oracle → Postgres | Oracle `DATE` holds time components; mapping to `TIMESTAMP` vs `DATE` depends on column semantics. |
| **`TC-EDGE-003`** | `tricky_edge_cases` | Oracle → MySQL | Dual table removal (`FROM dual`) vs keeping `FROM DUAL` which MySQL supports. |

---

## 5. LangSmith Integration

When `LANGSMITH_API_KEY` (or `LANGCHAIN_API_KEY`) is configured:
1. `evals/run_eval.py` automatically checks for and syncs the dataset to LangSmith as `database-migration-golden`.
2. Evaluator wrappers (`syntax_valid_evaluator`, `normalized_match_evaluator`, etc.) log directly to LangSmith experiment runs with metadata:
   - `model`: e.g. `openai/gpt-4o-mini`
   - `prompt_tag` / `prompt_version`: commit hash or tag
   - `git_sha`: current commit hash
3. In offline or local development environments, all evaluations run locally without requiring any LangSmith connectivity.
