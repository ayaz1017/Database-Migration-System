"""
Lightweight in-memory TTL cache for API response caching.
Pure Python — no external dependencies (no Redis, no memcached).
"""

import hashlib
import json
import time
from threading import Lock


class TTLCache:
    """Thread-safe in-memory cache with per-key TTL and O(1)/O(K) tag-based invalidation."""

    def __init__(self, max_entries: int = 1000) -> None:
        self._store: dict[str, dict] = {}  # key -> {"value": ..., "expires": float, "tags": set}
        self._tag_index: dict[str, set[str]] = {}  # tag -> set of keys
        self._lock = Lock()
        self.max_entries = max_entries

    def _delete_key_locked(self, key: str) -> None:
        entry = self._store.pop(key, None)
        if entry is None:
            return
        for tag in entry["tags"]:
            keys = self._tag_index.get(tag)
            if keys is not None:
                keys.discard(key)
                if not keys:
                    del self._tag_index[tag]

    def get(self, key: str):
        """Return cached value if key exists and hasn't expired, else None."""
        with self._lock:
            entry = self._store.get(key)
            if entry is None:
                return None
            if time.time() > entry["expires"]:
                self._delete_key_locked(key)
                return None
            return entry["value"]

    def _purge_expired_locked(self, now: float) -> None:
        """Helper to remove expired entries under lock."""
        expired = [k for k, v in self._store.items() if now > v["expires"]]
        for k in expired:
            self._delete_key_locked(k)

    def set(self, key: str, value, ttl_seconds: float, tags: list[str] | None = None):
        """Store a value with a TTL. Optionally attach tags for bulk invalidation."""
        now = time.time()
        tag_set = set(tags) if tags else set()
        with self._lock:
            if key in self._store:
                self._delete_key_locked(key)

            # Passive cleanup if store size is growing
            if len(self._store) >= self.max_entries // 2:
                self._purge_expired_locked(now)

            # Evict oldest entry if still exceeding max entries
            if len(self._store) >= self.max_entries:
                oldest_key = min(self._store.keys(), key=lambda k: self._store[k]["expires"])
                self._delete_key_locked(oldest_key)

            self._store[key] = {
                "value": value,
                "expires": now + ttl_seconds,
                "tags": tag_set,
            }
            for tag in tag_set:
                self._tag_index.setdefault(tag, set()).add(key)

    def invalidate(self, key: str) -> None:
        """Remove a single key."""
        with self._lock:
            self._delete_key_locked(key)

    def invalidate_tag(self, tag: str) -> None:
        """Remove all entries that carry the given tag in O(K) time."""
        with self._lock:
            keys = self._tag_index.pop(tag, None)
            if not keys:
                return
            for k in list(keys):
                entry = self._store.pop(k, None)
                if entry is not None:
                    for other_tag in entry["tags"]:
                        if other_tag != tag:
                            other_keys = self._tag_index.get(other_tag)
                            if other_keys is not None:
                                other_keys.discard(k)
                                if not other_keys:
                                    del self._tag_index[other_tag]

    def clear(self) -> None:
        """Flush the entire cache."""
        with self._lock:
            self._store.clear()
            self._tag_index.clear()

    @staticmethod
    def make_key(*parts) -> str:
        """Build a deterministic cache key from arbitrary parts."""
        raw = json.dumps(parts, sort_keys=True, default=str)
        return hashlib.sha256(raw.encode()).hexdigest()[:16]



cache = TTLCache()
