import os
import shutil
import tempfile

_ROOT_TEST_DB_DIR = None


def pytest_configure(config):
    """Isolate root tests from the persistent dev/prod SQLite file."""
    global _ROOT_TEST_DB_DIR
    if not os.environ.get("DB_PATH"):
        _ROOT_TEST_DB_DIR = tempfile.mkdtemp(prefix="fluxline_pytest_root_")
        os.environ["DB_PATH"] = os.path.join(_ROOT_TEST_DB_DIR, "test_fluxline.db")


def pytest_unconfigure(config):
    global _ROOT_TEST_DB_DIR
    if _ROOT_TEST_DB_DIR and os.path.isdir(_ROOT_TEST_DB_DIR):
        shutil.rmtree(_ROOT_TEST_DB_DIR, ignore_errors=True)
        _ROOT_TEST_DB_DIR = None
