from __future__ import annotations

from collections import deque
import threading
import time
from typing import Callable


class SlidingWindowRateLimiter:
    def __init__(self, clock: Callable[[], float] = time.monotonic) -> None:
        self._clock = clock
        self._events: dict[str, deque[float]] = {}
        self._lock = threading.Lock()
        self._checks = 0

    def hit(self, key: str, *, limit: int, window_seconds: float) -> tuple[bool, float]:
        if limit <= 0:
            return True, 0.0
        now = self._clock()
        cutoff = now - window_seconds
        with self._lock:
            bucket = self._events.get(key)
            if bucket is None:
                bucket = deque()
                self._events[key] = bucket
            while bucket and bucket[0] <= cutoff:
                bucket.popleft()
            if len(bucket) >= limit:
                retry_after = max(0.0, bucket[0] + window_seconds - now)
                return False, retry_after
            bucket.append(now)
            self._checks += 1
            if self._checks % 256 == 0 or len(self._events) > 4096:
                self._prune_locked(now)
            return True, 0.0

    def reset(self) -> None:
        with self._lock:
            self._events.clear()
            self._checks = 0

    def _prune_locked(self, now: float) -> None:
        stale = [
            key
            for key, bucket in self._events.items()
            if not bucket or bucket[-1] <= now - 3600.0
        ]
        for key in stale:
            self._events.pop(key, None)


LOGIN_RATE_LIMITER = SlidingWindowRateLimiter()
AI_RATE_LIMITER = SlidingWindowRateLimiter()
