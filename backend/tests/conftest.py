import os
import shutil
import tempfile
import pytest
from unittest.mock import AsyncMock, patch, Mock

_TEST_DB_DIR = None


def pytest_configure(config):
    """Isolate all backend tests onto a dedicated temporary SQLite file."""
    global _TEST_DB_DIR
    _TEST_DB_DIR = tempfile.mkdtemp(prefix="fluxline_pytest_")
    os.environ["DB_PATH"] = os.path.join(_TEST_DB_DIR, "test_fluxline.db")


def pytest_unconfigure(config):
    """Remove the temporary test SQLite directory when pytest exits."""
    global _TEST_DB_DIR
    if _TEST_DB_DIR and os.path.isdir(_TEST_DB_DIR):
        shutil.rmtree(_TEST_DB_DIR, ignore_errors=True)
        _TEST_DB_DIR = None


@pytest.fixture(autouse=True)
def preserve_test_db_env(monkeypatch):
    """Prevent individual tests from leaving DB_PATH pointing at stale or live paths."""
    current = os.environ.get("DB_PATH")
    yield
    if current is not None:
        os.environ["DB_PATH"] = current

@pytest.fixture
def mock_httpx_post():
    with patch("httpx.AsyncClient.post", new_callable=AsyncMock) as mock_post:
        mock_response = Mock()
        mock_response.raise_for_status = Mock()
        
        mock_response.json.return_value = {
            "model": "llama3",
            "created_at": "2023-10-01T12:00:00Z",
            "message": {
                "role": "assistant",
                "content": "{\"status\": \"success\"}"
            },
            "done": True
        }
        
        mock_post.return_value = mock_response
        yield mock_post
