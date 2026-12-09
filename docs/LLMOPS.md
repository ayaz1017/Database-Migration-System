# Database Migration Agent — Production LLMOps Architecture & Runbook

This document describes the production LLMOps infrastructure implemented for the **Database Migration Agent**, including reliability routing with automatic fallbacks, prompt management with LangSmith Prompt Hub and local versioned fallbacks, deterministic caching, and automated regression evaluation gates.

---

## 1. System Architecture

```mermaid
flowchart TD
    subgraph Client ["Agent / Service Callers"]
        SchemaAgent["SchemaAgent"]
        DataAgent["DataAgent / ObjectTranslation"]
        SQLAgent["SQLAgent"]
    end

    subgraph PromptLayer ["Phase 2: Prompt Management"]
        PromptService["PromptService (get_prompt)"]
        TTLMemory["In-Memory TTL Cache (300s)"]
        LangSmithHub["LangSmith Prompt Hub (prod/staging)"]
        LocalYAML["Local YAML Fallback (backend/prompts/*.yaml)"]
    end

    subgraph CacheLayer ["Phase 3: Deterministic Caching"]
        CacheConfig["LLMCache (cache_config.py)"]
        CacheKey["SHA-256 Key: (Model, Messages, Temp, PromptVersion)"]
        DiskCache["DiskCache / Redis Cache"]
    end

    subgraph ReliabilityLayer ["Phase 1: Reliability Routing"]
        Router["ReliabilityRouter (litellm.Router singleton)"]
        PrimaryModel["Primary Model (e.g., openai/gpt-4o-mini)"]
        FallbackModel["Fallback Model(s) (e.g., ollama/llama3.1:8b)"]
        RetryCooldown["Retries (2) & Cooldown Tracking"]
    end

    subgraph Observability ["LangSmith Observability"]
        LangSmithTrace["LangSmith Tracing (Callbacks)"]
        Metadata["Metadata: agent, task, dialects, prompt_version, model_used, fallback_used, cache_hit"]
    end

    subgraph EvalFramework ["Phase 4: Continuous Evaluation"]
        EvalRunner["Eval Runner (evals/run_eval.py)"]
        GoldenDB["Golden Dataset (35 cases, 10 categories)"]
        Evaluators["Evaluators: Syntax, AST Match, Purity, Identifiers, LLM Judge"]
        RegressionGate["Regression Gate (CI Exit Code 0/1)"]
    end

    %% Flow connections
    Client -->|1. Request Prompt| PromptService
    PromptService -->|Check TTL| TTLMemory
    TTLMemory -.->|Miss| LangSmithHub
    LangSmithHub -.->|Unreachable / Offline| LocalYAML

    Client -->|2. Invoke LLM with Rendered Prompt| Router
    Router -->|3. Check Cache (temp <= 0.2)| CacheConfig
    CacheConfig --> CacheKey --> DiskCache
    DiskCache -.->|Hit| Router

    DiskCache -.->|Miss / use_cache=False| PrimaryModel
    PrimaryModel -.->|Timeout / 429 / 5xx| RetryCooldown
    RetryCooldown -->|Cooldown Failover| FallbackModel

    Router -->|Record Response & Metadata| LangSmithTrace
    LangSmithTrace --> Metadata

    EvalRunner -->|Test against Pipeline (use_cache=False)| Router
    EvalRunner --> GoldenDB
    EvalRunner --> Evaluators
    Evaluators --> RegressionGate
```

---

## 2. Configuration Reference

All settings are driven via environment variables with safe, backward-compatible defaults.

| Variable | Type | Default | Description | Production Recommendation |
| :--- | :--- | :--- | :--- | :--- |
| **`LLM_PRIMARY_MODEL`** | `str` | `ollama/llama3.1:8b` | Primary LiteLLM model identifier | `openai/gpt-4o-mini` or `anthropic/claude-3-5-sonnet` |
| **`LLM_FALLBACK_MODELS`** | `str` | `""` | Comma-separated list of fallback models | `azure/gpt-4o-mini,ollama/llama3.1:8b` |
| **`LLM_NUM_RETRIES`** | `int` | `2` | Automatic retries on transient errors (429, timeouts, 5xx) | `2` or `3` |
| **`LLM_TIMEOUT_SECONDS`** | `int` | `60` | Per-call HTTP timeout before triggering retry/fallback | `45` to `60` |
| **`LLM_COOLDOWN_SECONDS`** | `int` | `300` | Cooldown period after model consecutive failures | `300` (5 minutes) |
| **`LLM_ALLOWED_FAILS`** | `int` | `2` | Consecutive failures before tripping model cooldown | `2` |
| **`OLLAMA_API_BASE`** | `str` | `http://localhost:11434` | Endpoint for local self-hosted models | Set to internal Ollama cluster URL |
| **`PROMPT_SOURCE`** | `str` | `local` | Source of truth (`hub` or `local`) | `hub` in staging/prod; `local` in dev |
| **`PROMPT_TAG`** | `str` | `prod` | LangSmith Prompt Hub tag to pull | `prod` for releases; `staging` for pre-release |
| **`PROMPT_CACHE_TTL_SECONDS`**| `int` | `300` | In-memory TTL for prompt templates | `300` (5 minutes) |
| **`LLM_CACHE_ENABLED`** | `bool` | `false` | Enable deterministic LLM response caching | `true` in production |
| **`LLM_CACHE_TYPE`** | `str` | `disk` | Cache store (`disk`, `redis`, `redis-semantic`) | `redis` in clustered prod; `disk` in single-node/dev |
| **`LLM_CACHE_TTL_SECONDS`** | `int` | `604800` | Cache time-to-live in seconds | `604800` (7 days) |
| **`REDIS_URL`** | `str` | `redis://localhost:6379/0`| Connection URL when `LLM_CACHE_TYPE=redis` | Managed Redis cluster connection string |
| **`LLM_SEMANTIC_THRESHOLD`**| `float` | `0.97` | Similarity threshold for semantic caching | **WARNING:** Keep high (0.97+) to prevent wrong DDL |
| **`LANGSMITH_API_KEY`** | `str` | `""` | Observability API key | Store in secret manager; required for hub/traces |
| **`LANGCHAIN_TRACING_V2`** | `str` | `true` | Enables LiteLLM trace streaming to LangSmith | `true` |
| **`LANGCHAIN_PROJECT`** | `str` | `database-migration-agent`| LangSmith project collection name | `database-migration-agent` |

---

## 3. Operational Runbooks

### Runbook A: Zero-Downtime Primary Model Migration

To update the primary model (e.g., migrating from `gpt-4o-mini` to `claude-3-5-sonnet`):

1. **Verify Fallback Chain First:** Ensure `LLM_FALLBACK_MODELS` has the current primary model listed as the first fallback.
   ```env
   LLM_PRIMARY_MODEL=anthropic/claude-3-5-sonnet-20241022
   LLM_FALLBACK_MODELS=openai/gpt-4o-mini,ollama/llama3.1:8b
   ```
2. **Execute Regression Gate:** Run evaluations against the new model target:
   ```bash
   python -m evals.run_eval --model anthropic/claude-3-5-sonnet-20241022 --threshold 0.90
   ```
3. **Deploy Configuration:**
   - In Kubernetes/Docker: Perform a rolling update of the environment variables.
   - The LiteLLM Router singleton rebuilds on process start without interrupting other replica pods.
4. **Monitor Observability:** Check LangSmith traces for `model_used` and `fallback_used == false`.

---

### Runbook B: Simulating and Verifying Fallback Scenarios

To test reliability routing under provider failure:

1. **Point Primary to Invalid Endpoint or Revoked Key:**
   Temporarily set an invalid key or an unreachable model name:
   ```env
   LLM_PRIMARY_MODEL=openai/non-existent-model
   LLM_FALLBACK_MODELS=ollama/llama3.1:8b
   ```
2. **Execute a Migration Request:**
   ```bash
   python backend/test_llm.py
   ```
3. **Expected Behavior:**
   - Standard output / server logs show:
     ```
     WARNING: LLM primary model 'openai/non-existent-model' failed (NotFoundError). Falling back to 'ollama/llama3.1:8b'.
     ```
   - Request succeeds and returns valid SQL translation.
   - LangSmith trace records metadata: `fallback_used: true`, `model_used: "ollama/llama3.1:8b"`.

---

### Runbook C: Prompt Versioning and LangSmith Hub Deployment

All prompts originate in `backend/prompts/*.yaml` (source of truth).

1. **Modify Local Prompt:**
   Edit the template in `backend/prompts/<prompt_name>.yaml`. Update `version` and message content.
2. **Validate Syntax and Snapshots:**
   ```bash
   pytest backend/tests/test_prompt_service.py
   ```
3. **Dry-Run Push to LangSmith Hub:**
   ```bash
   python scripts/push_prompts.py --dry-run
   ```
4. **Publish to Hub:**
   ```bash
   python scripts/push_prompts.py --tag staging
   ```
5. **Promote to Production:** Once verified in staging, push with the `prod` tag:
   ```bash
   python scripts/push_prompts.py --tag prod
   ```
   > **Note:** If LangSmith Prompt Hub is ever unreachable or down, the system immediately fails soft to `backend/prompts/<name>.yaml` with zero downtime.

---

### Runbook D: Cache Management and Invalidation

The cache uses canonical SHA-256 keys derived from `(model, messages, temperature, max_tokens, prompt_version)`.

- **Automatic Invalidation:** Changing the `version` field in any prompt YAML file immediately and naturally invalidates previous cached entries without flushing the database.
- **Manual Invalidation (CLI Script):**
  To flush all disk and Redis caches:
  ```bash
  python scripts/clear_cache.py
  # Output: Disk cache cleared. Redis cache flushed (0 keys).
  ```
- **Admin HTTP Endpoint:**
  Authorized services can invalidate cache via HTTP POST:
  ```bash
  curl -X POST http://localhost:8000/api/admin/llm-cache/clear
  ```
- **Bypassing Cache per Call:**
  Pass `use_cache=False` to `LLMService.generate_response()` during regenerate operations or automated evaluation runs.

---

### Runbook E: Continuous Evaluation and CI Regression Gate

The evaluation suite prevents regressions across SQL dialects before merging code.

1. **Run Locally:**
   ```bash
   make eval-local
   ```
2. **Run against Staging Model with Hub Prompts:**
   ```bash
   python -m evals.run_eval --model openai/gpt-4o-mini --prompt-tag staging --threshold 0.85
   ```
3. **Compare Pull Request vs Main:**
   Generate run outputs for baseline and candidate, then compare:
   ```bash
   python -m evals.compare --baseline evals/eval_run_baseline.json --candidate evals/eval_run_pr.json
   ```
   If any category drops by > 5% or syntax validity decreases, the command exits with `1`, failing the PR check.
4. **CI Workflow:**
   GitHub Actions automatically runs `.github/workflows/eval.yml` on any PR modifying prompts, agents, evaluators, or routing services.
