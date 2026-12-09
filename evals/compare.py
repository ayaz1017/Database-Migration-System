"""
Evaluation comparison tool for Database Migration Agent.
Compares two evaluation experiment runs (baseline vs candidate) and flags regressions.

CLI Usage:
    python -m evals.compare --baseline evals/eval_run_baseline.json --candidate evals/eval_run_candidate.json
"""

import os
import sys
import json
import logging
import argparse
from pathlib import Path
from typing import Any, Dict, List, Optional, Tuple

logging.basicConfig(level=logging.INFO, format="%(levelname)s: %(message)s")
logger = logging.getLogger(__name__)


def load_run_data(target: str) -> Dict[str, Any]:
    """
    Loads evaluation run data from a local JSON file path or attempts to fetch
    experiment results from LangSmith.
    """
    path = Path(target)
    if path.exists() and path.is_file():
        with open(path, "r", encoding="utf-8") as f:
            return json.load(f)

    # Attempt fetching from LangSmith if API key is configured
    if os.getenv("LANGSMITH_API_KEY") or os.getenv("LANGCHAIN_API_KEY"):
        try:
            from langsmith import Client
            client = Client()
            # If target is an experiment/project name
            runs = list(client.list_runs(project_name=target))
            if runs:
                logger.info("Found %d runs in LangSmith project '%s'", len(runs), target)
                # Parse LangSmith run format if needed
                return {"project_name": target, "runs_count": len(runs)}
        except Exception as e:
            logger.warning("Could not fetch experiment '%s' from LangSmith: %s", target, e)

    raise FileNotFoundError(f"Evaluation run data not found at '{target}'")


def compare_runs(
    baseline_data: Dict[str, Any],
    candidate_data: Dict[str, Any],
    regression_threshold: float = 0.05,
) -> Tuple[int, Dict[str, Any]]:
    """
    Compares baseline and candidate evaluation runs.

    Args:
        baseline_data: JSON summary of baseline run
        candidate_data: JSON summary of candidate run
        regression_threshold: Maximum allowable score drop before flagging regression (default: 0.05 = 5%)

    Returns:
        (exit_code: int, comparison_report: dict)
        exit_code is 0 if no regression, 1 if any category or overall dropped > threshold.
    """
    base_cat = baseline_data.get("category_summary", {})
    cand_cat = candidate_data.get("category_summary", {})

    all_categories = sorted(set(list(base_cat.keys()) + list(cand_cat.keys())))

    category_diffs = []
    regressed_categories = []

    for cat in all_categories:
        b_info = base_cat.get(cat, {})
        c_info = cand_cat.get(cat, {})

        b_comp = b_info.get("composite", 0.0)
        c_comp = c_info.get("composite", 0.0)
        diff_comp = c_comp - b_comp

        b_syntax = b_info.get("syntax_valid", 0.0)
        c_syntax = c_info.get("syntax_valid", 0.0)
        diff_syntax = c_syntax - b_syntax

        is_regressed = diff_comp < (-regression_threshold) or diff_syntax < (-regression_threshold)
        if is_regressed:
            regressed_categories.append(cat)

        category_diffs.append({
            "category": cat,
            "baseline_composite": b_comp,
            "candidate_composite": c_comp,
            "diff_composite": round(diff_comp, 4),
            "baseline_syntax": b_syntax,
            "candidate_syntax": c_syntax,
            "diff_syntax": round(diff_syntax, 4),
            "regressed": is_regressed,
        })

    # Overall metrics
    b_overall_comp = baseline_data.get("overall_composite", 0.0)
    c_overall_comp = candidate_data.get("overall_composite", 0.0)
    diff_overall_comp = c_overall_comp - b_overall_comp

    b_overall_syntax = baseline_data.get("overall_syntax", 0.0)
    c_overall_syntax = candidate_data.get("overall_syntax", 0.0)
    diff_overall_syntax = c_overall_syntax - b_overall_syntax

    overall_regressed = diff_overall_comp < (-regression_threshold) or diff_overall_syntax < (-regression_threshold)

    # Detailed item regressions (cases that flipped from pass to fail)
    base_items = {item["id"]: item for item in baseline_data.get("detailed_results", []) if "id" in item}
    cand_items = {item["id"]: item for item in candidate_data.get("detailed_results", []) if "id" in item}

    flipped_cases = []
    all_case_diffs = []

    for case_id, b_item in base_items.items():
        if case_id in cand_items:
            c_item = cand_items[case_id]
            b_score = b_item.get("scores", {}).get("composite", 0.0)
            c_score = c_item.get("scores", {}).get("composite", 0.0)
            b_syntax = b_item.get("scores", {}).get("syntax_valid", 0.0)
            c_syntax = c_item.get("scores", {}).get("syntax_valid", 0.0)

            score_diff = c_score - b_score
            case_info = {
                "id": case_id,
                "category": b_item.get("category", "unknown"),
                "baseline_score": b_score,
                "candidate_score": c_score,
                "diff": round(score_diff, 4),
                "baseline_syntax": b_syntax,
                "candidate_syntax": c_syntax,
            }
            all_case_diffs.append(case_info)

            # Check if case flipped from pass to fail (baseline syntax ok but candidate syntax failed, or >= 0.8 -> < 0.8)
            if (b_syntax == 1.0 and c_syntax == 0.0) or (b_score >= 0.8 and c_score < 0.8):
                flipped_cases.append(case_info)

    # Sort flipped cases by biggest drop
    flipped_cases.sort(key=lambda x: x["diff"])

    # Output Terminal Summary Table
    print("\n" + "=" * 90)
    print("DATABASE MIGRATION EVALUATION RUN COMPARISON")
    print(f"Baseline:  SHA {baseline_data.get('git_sha', 'unknown')} (Model: {baseline_data.get('model', 'unknown')})")
    print(f"Candidate: SHA {candidate_data.get('git_sha', 'unknown')} (Model: {candidate_data.get('model', 'unknown')})")
    print(f"Regression Threshold: -{regression_threshold * 100:.1f}% drop")
    print("=" * 90)

    header = f"{'Category':<28} | {'Base Comp':<9} | {'Cand Comp':<9} | {'Delta':<7} | {'Syntax Delta':<12} | {'Status':<10}"
    print(header)
    print("-" * len(header))

    for c in category_diffs:
        status_str = "REGRESSION" if c["regressed"] else "OK"
        delta_str = f"{c['diff_composite']*100:+.1f}%"
        syntax_delta_str = f"{c['diff_syntax']*100:+.1f}%"
        print(
            f"{c['category']:<28} | "
            f"{c['baseline_composite']*100:>7.1f}% | "
            f"{c['candidate_composite']*100:>7.1f}% | "
            f"{delta_str:>7} | "
            f"{syntax_delta_str:>12} | "
            f"{status_str:<10}"
        )

    print("-" * len(header))
    total_status = "REGRESSION" if overall_regressed else "OK"
    total_delta = f"{diff_overall_comp*100:+.1f}%"
    total_syntax_delta = f"{diff_overall_syntax*100:+.1f}%"
    print(
        f"{'TOTAL / OVERALL':<28} | "
        f"{b_overall_comp*100:>7.1f}% | "
        f"{c_overall_comp*100:>7.1f}% | "
        f"{total_delta:>7} | "
        f"{total_syntax_delta:>12} | "
        f"{total_status:<10}"
    )
    print("=" * 90)

    if flipped_cases:
        print(f"\n[!] WORST REGRESSIONS (Cases flipped from PASS to FAIL): {len(flipped_cases)} case(s)")
        print(f"{'Case ID':<35} | {'Category':<20} | {'Base':<6} | {'Cand':<6} | {'Drop':<7}")
        print("-" * 80)
        for fc in flipped_cases[:10]:  # Top 10 worst
            print(
                f"{fc['id']:<35} | "
                f"{fc['category']:<20} | "
                f"{fc['baseline_score']*100:>5.1f}% | "
                f"{fc['candidate_score']*100:>5.1f}% | "
                f"{fc['diff']*100:>+6.1f}%"
            )
        print("=" * 80)

    exit_code = 1 if (regressed_categories or overall_regressed) else 0

    if exit_code != 0:
        logger.error(
            "REGRESSION DETECTED: %d category(ies) dropped by > %.1f%%!",
            len(regressed_categories),
            regression_threshold * 100,
        )
    else:
        logger.info("NO REGRESSIONS DETECTED. All categories within acceptable performance limits.")

    report = {
        "baseline_sha": baseline_data.get("git_sha"),
        "candidate_sha": candidate_data.get("git_sha"),
        "regression_threshold": regression_threshold,
        "overall_diff_composite": round(diff_overall_comp, 4),
        "overall_diff_syntax": round(diff_overall_syntax, 4),
        "overall_regressed": overall_regressed,
        "regressed_categories": regressed_categories,
        "category_diffs": category_diffs,
        "flipped_cases": flipped_cases,
        "passed": exit_code == 0,
    }

    return exit_code, report


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description="Compare two Database Migration Agent evaluation runs.")
    parser.add_argument("--baseline", required=True, help="Path to baseline evaluation JSON run file")
    parser.add_argument("--candidate", required=True, help="Path to candidate evaluation JSON run file")
    parser.add_argument(
        "--regression-threshold",
        type=float,
        default=0.05,
        help="Max allowable drop before flagging regression (default: 0.05 for 5%%)",
    )
    args = parser.parse_args()

    base_json = load_run_data(args.baseline)
    cand_json = load_run_data(args.candidate)

    code, _ = compare_runs(base_json, cand_json, regression_threshold=args.regression_threshold)
    sys.exit(code)
