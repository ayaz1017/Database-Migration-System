"""
Automated evaluation runner and regression gate for database migration.

CLI Usage:
    python -m evals.run_eval --model ollama/llama3.1:8b --prompt-tag local --threshold 0.9
"""

import os
import sys
import json
import asyncio
import logging
import argparse
import subprocess
from pathlib import Path
from typing import Any, Callable, Dict, List, Optional, Tuple

from dotenv import load_dotenv
load_dotenv()

# Add project root to sys.path
root_dir = Path(__file__).resolve().parent.parent
if str(root_dir) not in sys.path:
    sys.path.insert(0, str(root_dir))

from evals.evaluators import (
    check_syntax_valid,
    check_normalized_match,
    check_no_markdown_or_chatter,
    check_identifier_preservation,
    check_llm_judge,
    syntax_valid_evaluator,
    normalized_match_evaluator,
    no_markdown_evaluator,
    identifier_preservation_evaluator,
)

logging.basicConfig(level=logging.INFO, format="%(levelname)s: %(message)s")
logger = logging.getLogger(__name__)

GOLDEN_DATASET_PATH = root_dir / "evals" / "golden" / "golden_dataset.jsonl"


def get_git_sha() -> str:
    """Retrieves short git commit SHA or returns 'local-sha'."""
    try:
        out = subprocess.check_output(["git", "rev-parse", "--short", "HEAD"], stderr=subprocess.DEVNULL)
        return out.decode("utf-8").strip()
    except Exception:
        return "local-sha"


def load_golden_dataset(path: Optional[Path] = None) -> List[Dict[str, Any]]:
    """Loads all test cases from the golden JSONL dataset."""
    target_path = path or GOLDEN_DATASET_PATH
    if not target_path.exists():
        raise FileNotFoundError(f"Golden dataset not found at {target_path}")

    cases = []
    with open(target_path, "r", encoding="utf-8") as f:
        for line in f:
            line = line.strip()
            if line:
                cases.append(json.loads(line))
    return cases


def sync_langsmith_dataset(cases: List[Dict[str, Any]], dataset_name: str = "database-migration-golden") -> Optional[Any]:
    """
    Uploads or syncs the golden dataset to LangSmith (idempotent).
    Returns the LangSmith dataset object if client available, else None.
    """
    if not os.getenv("LANGSMITH_API_KEY") and not os.getenv("LANGCHAIN_API_KEY"):
        logger.info("LangSmith API key not configured; skipping remote dataset sync.")
        return None

    try:
        from langsmith import Client
        client = Client()

        # Check if dataset already exists
        datasets = list(client.list_datasets(dataset_name=dataset_name))
        if datasets:
            logger.info("LangSmith dataset '%s' already exists (%s).", dataset_name, datasets[0].id)
            return datasets[0]

        # Create dataset
        logger.info("Creating new LangSmith dataset '%s'...", dataset_name)
        dataset = client.create_dataset(
            dataset_name=dataset_name,
            description="Golden evaluation dataset for Database Migration Agent SQL translation",
        )

        for case in cases:
            client.create_example(
                dataset_id=dataset.id,
                inputs={
                    "input": case["input"],
                    "source_dialect": case["source_dialect"],
                    "target_dialect": case["target_dialect"],
                    "category": case["category"],
                    "id": case["id"],
                },
                outputs={"expected_output": case["expected_output"]},
                metadata={"notes": case.get("notes", ""), "needs_review": case.get("needs_review", False)},
            )
        logger.info("Uploaded %d golden cases to LangSmith dataset '%s'.", len(cases), dataset_name)
        return dataset
    except Exception as e:
        logger.warning("Could not sync dataset to LangSmith (%s). Running evals locally.", e)
        return None


async def default_target_pipeline(example_input: Dict[str, Any], model: str, prompt_tag: str) -> str:
    """
    Default target function executing the real pipeline:
    Prompt Service + LiteLLM Service with CACHING STRICTLY DISABLED.
    """
    from backend.services.prompt_service import get_prompt
    from backend.services.llm_service import LLMService

    source_dialect = example_input.get("source_dialect", "mysql")
    target_dialect = example_input.get("target_dialect", "postgres")
    input_sql = example_input.get("input", "")

    # Select prompt based on dialect
    if source_dialect.lower() == "oracle" and target_dialect.lower() == "mysql":
        rendered = get_prompt(
            "oracle_to_mysql_translation",
            tag=prompt_tag,
            variables={
                "object_type": "table_or_procedure",
                "object_name": "migration_object",
                "source_definition": input_sql,
            },
        )
    else:
        rendered = get_prompt(
            "object_translation",
            tag=prompt_tag,
            variables={
                "source_dialect": source_dialect,
                "target_dialect": target_dialect,
                "object_type": "table_or_procedure",
                "object_name": "migration_object",
                "source_definition": input_sql,
            },
        )

    # Invoke LLMService with caching strictly disabled during evaluations
    service = LLMService()
    # Temporarily set service primary model to requested eval model
    service.primary_model = model

    output = await service.generate_response(
        rendered.text,
        use_cache=False,  # CRITICAL: evals never read or pollute cache
        agent_name="EvalRunner",
        task="evaluation",
        source_dialect=source_dialect,
        target_dialect=target_dialect,
        prompt_name=rendered.name,
        prompt_version=rendered.version,
        max_tokens=256,
    )
    return output


def run_evaluations(
    model: str,
    prompt_tag: str = "prod",
    dataset_name: str = "database-migration-golden",
    threshold: float = 0.90,
    syntax_threshold: float = 0.95,
    experiment_prefix: str = "eval",
    target_func: Optional[Callable] = None,
    dataset_path: Optional[Path] = None,
    enable_llm_judge: bool = False,
    max_cases: Optional[int] = None,
    output_path: Optional[Path] = None,
) -> Tuple[int, Dict[str, Any]]:
    """
    Executes evaluations over the golden dataset, calculates metric scores,
    prints summary table, and enforces regression gate thresholds.

    Returns:
        (exit_code: int, summary: dict)
        exit_code is 0 if all thresholds pass, 1 if below threshold.
    """
    git_sha = get_git_sha()
    cases = load_golden_dataset(dataset_path)
    if max_cases is not None and max_cases > 0:
        cases = cases[:max_cases]
    logger.info("Loaded %d golden cases. Running evals against model: '%s', git SHA: '%s'", len(cases), model, git_sha)

    if target_func is None:
        os.environ["LLM_PRIMARY_MODEL"] = model
        from backend.services.llm_service import reset_router
        reset_router()

    # 1. Sync dataset to LangSmith if API key present
    sync_langsmith_dataset(cases, dataset_name)

    results_by_category: Dict[str, List[Dict[str, float]]] = {}
    detailed_results: List[Dict[str, Any]] = []

    # 2. Run cases
    async def _execute_all():
        for i, case in enumerate(cases):
            cat = case["category"]
            if cat not in results_by_category:
                results_by_category[cat] = []

            # Generate or execute output
            if target_func:
                if asyncio.iscoroutinefunction(target_func):
                    actual_sql = await target_func(case)
                else:
                    actual_sql = target_func(case)
            else:
                actual_sql = await default_target_pipeline(case, model, prompt_tag)

            # Evaluate with the 4 core evaluators
            syntax_ok, syntax_err = check_syntax_valid(actual_sql, case["target_dialect"])
            syntax_score = 1.0 if syntax_ok else 0.0

            norm_ok, norm_comm = check_normalized_match(actual_sql, case["expected_output"], case["target_dialect"])
            norm_score = 1.0 if norm_ok else 0.0

            clean_ok, clean_comm = check_no_markdown_or_chatter(actual_sql)
            clean_score = 1.0 if clean_ok else 0.0

            ident_score, ident_comm = check_identifier_preservation(case["input"], actual_sql, case["source_dialect"])

            case_scores = {
                "syntax_valid": syntax_score,
                "normalized_match": norm_score,
                "no_markdown": clean_score,
                "identifier_preservation": ident_score,
            }

            if enable_llm_judge:
                judge_score, judge_reason = await check_llm_judge(
                    case["input"], actual_sql, case["expected_output"],
                    case["source_dialect"], case["target_dialect"],
                )
                case_scores["llm_judge"] = judge_score

            # Composite score per case
            composite = (syntax_score * 0.35) + (norm_score * 0.30) + (clean_score * 0.15) + (ident_score * 0.20)
            case_scores["composite"] = composite

            results_by_category[cat].append(case_scores)
            detailed_results.append({
                "id": case["id"],
                "category": cat,
                "scores": case_scores,
                "actual_sql": actual_sql,
            })

    asyncio.run(_execute_all())

    # 3. Compute Per-Category and Overall Aggregate Scores
    category_summary: Dict[str, Dict[str, float]] = {}
    all_syntax = []
    all_norm = []
    all_clean = []
    all_ident = []
    all_composite = []

    for cat, score_list in results_by_category.items():
        n = len(score_list)
        avg_syntax = sum(s["syntax_valid"] for s in score_list) / n
        avg_norm = sum(s["normalized_match"] for s in score_list) / n
        avg_clean = sum(s["no_markdown"] for s in score_list) / n
        avg_ident = sum(s["identifier_preservation"] for s in score_list) / n
        avg_comp = sum(s["composite"] for s in score_list) / n

        category_summary[cat] = {
            "count": n,
            "syntax_valid": round(avg_syntax, 4),
            "normalized_match": round(avg_norm, 4),
            "no_markdown": round(avg_clean, 4),
            "identifier_preservation": round(avg_ident, 4),
            "composite": round(avg_comp, 4),
        }

        all_syntax.extend(s["syntax_valid"] for s in score_list)
        all_norm.extend(s["normalized_match"] for s in score_list)
        all_clean.extend(s["no_markdown"] for s in score_list)
        all_ident.extend(s["identifier_preservation"] for s in score_list)
        all_composite.extend(s["composite"] for s in score_list)

    total_n = len(all_composite)
    overall_syntax = sum(all_syntax) / max(total_n, 1)
    overall_norm = sum(all_norm) / max(total_n, 1)
    overall_clean = sum(all_clean) / max(total_n, 1)
    overall_ident = sum(all_ident) / max(total_n, 1)
    overall_composite = sum(all_composite) / max(total_n, 1)

    # 4. Print Markdown Summary Table
    print("\n" + "=" * 90)
    print(f"DATABASE MIGRATION EVALUATION REPORT  |  Model: {model}  |  SHA: {git_sha}")
    print("=" * 90)
    header = f"{'Category':<28} | {'Count':<5} | {'Syntax':<7} | {'Normalized':<10} | {'No Chatter':<10} | {'Ident':<6} | {'Overall':<7}"
    print(header)
    print("-" * len(header))

    for cat, stats in sorted(category_summary.items()):
        print(
            f"{cat:<28} | {stats['count']:<5} | "
            f"{stats['syntax_valid']*100:>5.1f}% | "
            f"{stats['normalized_match']*100:>8.1f}% | "
            f"{stats['no_markdown']*100:>8.1f}% | "
            f"{stats['identifier_preservation']*100:>5.1f}% | "
            f"{stats['composite']*100:>6.1f}%"
        )
    print("-" * len(header))
    print(
        f"{'TOTAL / OVERALL':<28} | {total_n:<5} | "
        f"{overall_syntax*100:>5.1f}% | "
        f"{overall_norm*100:>8.1f}% | "
        f"{overall_clean*100:>8.1f}% | "
        f"{overall_ident*100:>5.1f}% | "
        f"{overall_composite*100:>6.1f}%"
    )
    print("=" * 90)

    # 5. Enforce Regression Gate Thresholds
    exit_code = 0
    failure_reasons = []

    if overall_composite < threshold:
        exit_code = 1
        failure_reasons.append(f"Overall composite score {overall_composite:.3f} is below threshold {threshold:.3f}")

    if overall_syntax < syntax_threshold:
        exit_code = 1
        failure_reasons.append(f"Syntax validity score {overall_syntax:.3f} is below strict threshold {syntax_threshold:.3f}")

    if exit_code != 0:
        logger.error("REGRESSION GATE FAILED:")
        for r in failure_reasons:
            logger.error("  - %s", r)
    else:
        logger.info("REGRESSION GATE PASSED! (Composite: %.1f%%, Syntax: %.1f%%)", overall_composite * 100, overall_syntax * 100)

    summary_data = {
        "model": model,
        "git_sha": git_sha,
        "prompt_tag": prompt_tag,
        "threshold": threshold,
        "syntax_threshold": syntax_threshold,
        "overall_composite": overall_composite,
        "overall_syntax": overall_syntax,
        "category_summary": category_summary,
        "passed": exit_code == 0,
        "detailed_results": detailed_results,
    }

    # Save run artifact
    run_output_path = output_path or (root_dir / "evals" / f"eval_run_{git_sha}.json")
    if not model.startswith("mock/") or output_path is not None:
        try:
            with open(run_output_path, "w", encoding="utf-8") as f:
                json.dump(summary_data, f, indent=2)
            logger.info("Saved evaluation summary to %s", run_output_path)
        except Exception as e:
            logger.warning("Could not write run artifact: %s", e)

    return exit_code, summary_data


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description="Run Database Migration Agent Evaluations")
    parser.add_argument("--model", default="ollama/llama3.1:8b", help="LiteLLM model string to evaluate")
    parser.add_argument("--prompt-tag", default="prod", help="Prompt version tag or 'local'")
    parser.add_argument("--dataset", default="database-migration-golden", help="Dataset name")
    parser.add_argument("--threshold", type=float, default=0.90, help="Overall score threshold to pass gate")
    parser.add_argument("--syntax-threshold", type=float, default=0.95, help="Strict syntax threshold")
    parser.add_argument("--experiment-prefix", default="eval", help="Prefix for experiment run name")
    parser.add_argument("--enable-llm-judge", action="store_true", help="Run secondary LLM judge evaluation")
    parser.add_argument("--max-cases", type=int, default=None, help="Limit number of evaluation cases to run")
    parser.add_argument("--self-test", action="store_true", help="Self-test evaluators by feeding expected_output as prediction")
    args = parser.parse_args()

    d_path = None
    if args.dataset:
        candidate_path = Path(args.dataset)
        if candidate_path.exists() and candidate_path.is_file():
            d_path = candidate_path
        elif args.dataset.lower() in ("golden", "database-migration-golden"):
            d_path = GOLDEN_DATASET_PATH

    target_fn = (lambda case: case["expected_output"]) if args.self_test else None
    eval_model = "self-test/ground-truth" if args.self_test else args.model

    code, _ = run_evaluations(
        model=eval_model,
        prompt_tag=args.prompt_tag,
        dataset_name=args.dataset,
        dataset_path=d_path,
        threshold=args.threshold,
        syntax_threshold=args.syntax_threshold,
        experiment_prefix=args.experiment_prefix,
        enable_llm_judge=args.enable_llm_judge,
        max_cases=args.max_cases,
        target_func=target_fn,
    )
    sys.exit(code)
