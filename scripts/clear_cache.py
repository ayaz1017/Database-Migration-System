"""
Admin helper script to flush and clear the LLM completion cache.

Usage:
    python scripts/clear_cache.py
"""

import sys
import logging
from pathlib import Path

# Add project root to sys.path
root_dir = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(root_dir))

from dotenv import load_dotenv
load_dotenv()

from backend.services.cache_config import init_cache, clear_cache

logging.basicConfig(level=logging.INFO, format="%(levelname)s: %(message)s")
logger = logging.getLogger(__name__)

if __name__ == "__main__":
    init_cache()
    logger.info("Clearing LLM cache...")
    clear_cache()
    logger.info("LLM cache cleared successfully.")
