# Proposed Prompt Engineering Improvements

This document lists structural and semantic improvements evaluated during the prompt extraction phase. Per the LLMOps engineering standards, local YAML prompt files preserve 100% byte-identical outputs to the original hardcoded templates so existing snapshot tests pass without disruption. The following recommended enhancements are documented here for future evaluation and opt-in rollout.

---

## 1. Explicit Dialect Placeholders `{source_dialect}` and `{target_dialect}`
- **Current State**:
  - `oracle_to_mysql_translation` and `test_trigger_translation` have hardcoded dialects embedded in the prose.
  - `sql_translation` uses `{source_db}` and `{target_db}` rather than standard dialect nomenclature.
- **Proposed Enhancement**:
  - Standardize all prompts across agents to accept `{source_dialect}` and `{target_dialect}`.
  - Example: Replace static Oracle-to-MySQL text with generalized dialect-pair templates where engine-specific instructions are injected dynamically via modular prompt mixins.

---

## 2. Strict Output Contract ("No Markdown Fences, No Commentary")
- **Current State**:
  - Some prompts include variants like:
    `"Output ONLY the translated SQL/DDL statement(s). Do not include markdown blocks like \`\`\`sql or \`\`\` or any explanations outside the code."`
  - In response parsing (`object_translation_agent.py` and `sql_agent.py`), defensive `.replace("\`\`\`sql", "").replace("\`\`\`", "").strip()` is performed in Python.
- **Proposed Enhancement**:
  - Standardize a system-level output contract on all translation prompts:
    ```text
    CRITICAL OUTPUT FORMAT:
    - Output strictly valid executable SQL.
    - NEVER enclose responses in markdown code fences (e.g. ```sql or ```).
    - NEVER output conversational text, explanations, or commentary.
    - Any non-SQL explanation will cause automated execution to fail.
    ```
  - This eliminates downstream parsing failures and edge cases where regex parsers trip on nested markdown.

---

## 3. Preservation of Identifiers, Constraints, Defaults, and Index Semantics
- **Current State**:
  - The general object translation prompt requests: *"Preserve the original logic exactly. Do NOT optimize, simplify, or shorten the code."*
  - It does not explicitly mention constraint naming conventions, default value preservation, or index semantics.
- **Proposed Enhancement**:
  - Add explicit preservation directives to `object_translation`:
    ```text
    PRESERVATION DIRECTIVES:
    - Retain all column identifiers, casing conventions, and table names verbatim.
    - Preserve explicit DEFAULT values and NULL / NOT NULL constraints.
    - Preserve indexing semantics (UNIQUE, composite indexes) matching target database equivalents.
    ```

---

## 4. Standardized Warning Comments for Unsafe Constructs
- **Current State**:
  - `object_translation` instructs inserting `-- TRANSLATION_UNCERTAIN: [brief explanation]`.
- **Proposed Enhancement**:
  - Elevate this to emit standardized machine-parsable warnings:
    ```text
    - Where a source construct has no 1:1 safe equivalent in {target_dialect}, emit a comment:
      -- WARNING: [EXPLANATION OF INCOMPATIBILITY AND RECOMMENDED MANUAL INTERVENTION]
    - Do NOT invent or guess behavior. Fail gracefully with an explicit comment.
    ```
  - This allows the migration pipeline's AST validator to detect `-- WARNING:` lines automatically and flag them for human review in the UI dashboard.

---

## 5. Low Temperature for Deterministic Translation
- **Current State**:
  - `llm_service.generate_response` sets `temperature=0.1`.
- **Proposed Enhancement**:
  - Set `temperature: 0.0` for all schema, trigger, and DDL translation prompts in `backend/prompts/*.yaml`.
  - Deterministic tasks (code translation, DDL generation) should use zero temperature to prevent divergence between migration runs of identical schemas.
