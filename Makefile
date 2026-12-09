# Database Migration Agent - LLMOps Automation Makefile
SHELL := /bin/bash
PYTHON := backend/venv/Scripts/python.exe
ifeq ($(OS),Windows_NT)
    PYTHON_CMD := python
else
    PYTHON_CMD := python3
endif

.PHONY: help test eval eval-local eval-compare push-prompts clear-cache

help:
	@echo "Database Migration Agent - Available LLMOps Targets:"
	@echo "  make test          - Run all LLMOps unit tests"
	@echo "  make eval          - Run full evaluation benchmark and regression gate"
	@echo "  make eval-local    - Run eval using local prompt YAML files"
	@echo "  make eval-compare  - Compare two evaluation runs (BASE=<file> CAND=<file>)"
	@echo "  make push-prompts  - Push local YAML prompts to LangSmith Prompt Hub"
	@echo "  make clear-cache   - Clear disk and redis LLM caches"

test:
	$(PYTHON) -m pytest backend/tests/test_llm_router.py backend/tests/test_llm.py backend/tests/test_prompt_service.py backend/tests/test_caching.py backend/tests/test_evaluators.py backend/tests/test_eval_runner.py -v

eval:
	$(PYTHON) -m evals.run_eval --model ollama/llama3.1:8b --prompt-tag prod --threshold 0.90 --syntax-threshold 0.95

eval-local:
	$(PYTHON) -m evals.run_eval --model ollama/llama3.1:8b --prompt-tag local --threshold 0.85

eval-compare:
	@if [ -z "$(BASE)" ] || [ -z "$(CAND)" ]; then \
		echo "Usage: make eval-compare BASE=evals/eval_run_sha1.json CAND=evals/eval_run_sha2.json"; \
		exit 1; \
	fi
	$(PYTHON) -m evals.compare --baseline $(BASE) --candidate $(CAND) --regression-threshold 0.05

push-prompts:
	$(PYTHON) scripts/push_prompts.py

clear-cache:
	$(PYTHON) scripts/clear_cache.py
