"""
Script to seed and push all local YAML prompt definitions to LangSmith Prompt Hub.
Local YAML files in backend/prompts/ remain the version-controlled source of truth.

Usage:
    python scripts/push_prompts.py [--tag prod] [--dry-run]
"""

import os
import sys
import argparse
import logging
from pathlib import Path
import yaml
from dotenv import load_dotenv

# Ensure root is in path
root_dir = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(root_dir))

load_dotenv()
load_dotenv(root_dir / "backend" / ".env")

logging.basicConfig(level=logging.INFO, format="%(levelname)s: %(message)s")
logger = logging.getLogger(__name__)

PROMPTS_DIR = root_dir / "backend" / "prompts"


def push_prompts(tag: str = "prod", dry_run: bool = False):
    if not os.getenv("LANGSMITH_API_KEY") and not os.getenv("LANGCHAIN_API_KEY"):
        logger.warning(
            "LANGSMITH_API_KEY is not set in environment. "
            "Please set your key before pushing to LangSmith Prompt Hub."
        )
        if not dry_run:
            sys.exit(1)

    try:
        from langsmith import Client
        client = Client() if not dry_run else None
    except ImportError:
        logger.error("LangSmith SDK not installed. Install with `pip install langsmith`.")
        sys.exit(1)

    yaml_files = list(PROMPTS_DIR.glob("*.yaml"))
    if not yaml_files:
        logger.error(f"No prompt YAML files found in {PROMPTS_DIR}")
        sys.exit(1)

    logger.info(f"Found {len(yaml_files)} prompt definition(s) in {PROMPTS_DIR}")

    success_count = 0
    for y_file in yaml_files:
        with open(y_file, "r", encoding="utf-8") as f:
            data = yaml.safe_load(f)

        name = data.get("name", y_file.stem)
        description = data.get("description", "")
        messages = data.get("messages", [])

        # Format prompt object for LangSmith push
        # ChatPrompt / messages structure
        prompt_identifier = f"{name}:{tag}"
        logger.info(f"Processing '{name}' -> {prompt_identifier}...")

        if dry_run:
            logger.info(f"  [DRY-RUN] Would push '{prompt_identifier}' with {len(messages)} message(s)")
            success_count += 1
            continue

        try:
            from langchain_core.prompts import ChatPromptTemplate

            msg_tuples = []
            for m in messages:
                role = m.get("role", "user")
                if role == "assistant":
                    role = "ai"
                elif role == "user":
                    role = "human"
                msg_tuples.append((role, m.get("content", "")))

            prompt_obj = ChatPromptTemplate.from_messages(msg_tuples)

            # In LangSmith SDK, push_prompt takes prompt_name, object=ChatPromptTemplate
            client.push_prompt(
                name,
                object=prompt_obj,
                description=description,
                tags=[tag, "database-migration"],
            )
            logger.info(f"  Successfully pushed '{name}' (tag: {tag}) to Prompt Hub")
            success_count += 1
        except Exception as e:
            if "Nothing to commit" in str(e) or "not changed since latest commit" in str(e):
                logger.info(f"  '{name}' is already up-to-date in Prompt Hub (nothing to commit)")
                success_count += 1
            else:
                logger.error(f"  Failed to push '{name}': {e}")

    logger.info(f"Push completed: {success_count}/{len(yaml_files)} prompts pushed or up-to-date.")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description="Push local YAML prompts to LangSmith Prompt Hub")
    parser.add_argument("--tag", default="prod", help="Tag to associate with the prompts (default: prod)")
    parser.add_argument("--dry-run", action="store_true", help="Validate YAML without network call")
    args = parser.parse_args()

    push_prompts(tag=args.tag, dry_run=args.dry_run)
