"""
Unit tests for the evaluation runner and compare scripts.
Mocks model outputs and target functions so tests run offline deterministically.
"""

import pytest
import json
from pathlib import Path
from typing import Dict, Any

from evals.run_eval import run_evaluations
from evals.compare import compare_runs


@pytest.fixture
def sample_golden_jsonl(tmp_path) -> Path:
    """Creates a small mock golden dataset file."""
    data = [
        {
            "id": "mock_001",
            "category": "tables_constraints",
            "source_dialect": "mysql",
            "target_dialect": "postgres",
            "input": "CREATE TABLE users (id INT PRIMARY KEY, name VARCHAR(50));",
            "expected_output": "CREATE TABLE users (id INT PRIMARY KEY, name VARCHAR(50));",
            "notes": "Simple table",
        },
        {
            "id": "mock_002",
            "category": "data_types",
            "source_dialect": "mysql",
            "target_dialect": "postgres",
            "input": "CREATE TABLE logs (msg LONGTEXT);",
            "expected_output": "CREATE TABLE logs (msg TEXT);",
            "notes": "LONGTEXT mapping",
        },
    ]
    file_path = tmp_path / "test_golden.jsonl"
    with open(file_path, "w", encoding="utf-8") as f:
        for item in data:
            f.write(json.dumps(item) + "\n")
    return file_path


def test_run_evaluations_passing_gate(sample_golden_jsonl):
    """
    When the target function produces exact/valid SQL matching expected output,
    the regression gate should pass with exit_code 0.
    """
    def perfect_target(case: Dict[str, Any]) -> str:
        return case["expected_output"]

    exit_code, summary = run_evaluations(
        model="mock/perfect-model",
        dataset_path=sample_golden_jsonl,
        target_func=perfect_target,
        threshold=0.90,
        syntax_threshold=0.95,
    )

    assert exit_code == 0
    assert summary["passed"] is True
    assert summary["overall_syntax"] == 1.0
    assert summary["overall_composite"] >= 0.90
    assert "tables_constraints" in summary["category_summary"]
    assert "data_types" in summary["category_summary"]


def test_run_evaluations_failing_gate(sample_golden_jsonl):
    """
    When the target function outputs broken syntax or markdown chatter,
    scores drop and the regression gate should exit with code 1.
    """
    def broken_target(case: Dict[str, Any]) -> str:
        # Invalid SQL with conversational chatter and markdown fences
        return f"Here is your translation:\n```sql\nINVALID SQL GARBAGE ??? {case['source_dialect']}\n```"

    exit_code, summary = run_evaluations(
        model="mock/broken-model",
        dataset_path=sample_golden_jsonl,
        target_func=broken_target,
        threshold=0.90,
        syntax_threshold=0.95,
    )

    assert exit_code == 1
    assert summary["passed"] is False
    assert summary["overall_syntax"] == 0.0  # Fails syntax validity check


def test_compare_runs_no_regression():
    """
    Tests comparing two runs where performance stayed the same or improved.
    """
    baseline_run = {
        "model": "model-v1",
        "git_sha": "sha001",
        "overall_composite": 0.92,
        "overall_syntax": 0.98,
        "category_summary": {
            "tables": {"composite": 0.90, "syntax_valid": 1.0},
            "triggers": {"composite": 0.85, "syntax_valid": 0.90},
        },
        "detailed_results": [
            {"id": "c1", "category": "tables", "scores": {"composite": 0.95, "syntax_valid": 1.0}},
            {"id": "c2", "category": "triggers", "scores": {"composite": 0.85, "syntax_valid": 0.90}},
        ],
    }

    candidate_run = {
        "model": "model-v2",
        "git_sha": "sha002",
        "overall_composite": 0.94,
        "overall_syntax": 1.0,
        "category_summary": {
            "tables": {"composite": 0.95, "syntax_valid": 1.0},
            "triggers": {"composite": 0.88, "syntax_valid": 1.0},
        },
        "detailed_results": [
            {"id": "c1", "category": "tables", "scores": {"composite": 0.98, "syntax_valid": 1.0}},
            {"id": "c2", "category": "triggers", "scores": {"composite": 0.90, "syntax_valid": 1.0}},
        ],
    }

    exit_code, report = compare_runs(baseline_run, candidate_run, regression_threshold=0.05)

    assert exit_code == 0
    assert report["passed"] is True
    assert len(report["regressed_categories"]) == 0
    assert len(report["flipped_cases"]) == 0
    assert report["overall_diff_composite"] > 0


def test_compare_runs_detects_regression():
    """
    Tests comparing two runs where a category drops by > 5% and a case flips from pass to fail.
    """
    baseline_run = {
        "model": "model-v1",
        "git_sha": "sha001",
        "overall_composite": 0.92,
        "overall_syntax": 1.0,
        "category_summary": {
            "tables": {"composite": 0.95, "syntax_valid": 1.0},
            "triggers": {"composite": 0.90, "syntax_valid": 1.0},
        },
        "detailed_results": [
            {"id": "c1", "category": "tables", "scores": {"composite": 0.95, "syntax_valid": 1.0}},
            {"id": "c2", "category": "triggers", "scores": {"composite": 0.90, "syntax_valid": 1.0}},
        ],
    }

    candidate_run = {
        "model": "model-v2",
        "git_sha": "sha002",
        "overall_composite": 0.80,
        "overall_syntax": 0.85,
        "category_summary": {
            "tables": {"composite": 0.95, "syntax_valid": 1.0},
            "triggers": {"composite": 0.70, "syntax_valid": 0.60},  # Dropped from 0.90 to 0.70 (> 5% drop!)
        },
        "detailed_results": [
            {"id": "c1", "category": "tables", "scores": {"composite": 0.95, "syntax_valid": 1.0}},
            {"id": "c2", "category": "triggers", "scores": {"composite": 0.50, "syntax_valid": 0.0}},  # Flipped to fail
        ],
    }

    exit_code, report = compare_runs(baseline_run, candidate_run, regression_threshold=0.05)

    assert exit_code == 1
    assert report["passed"] is False
    assert "triggers" in report["regressed_categories"]
    assert len(report["flipped_cases"]) == 1
    assert report["flipped_cases"][0]["id"] == "c2"
