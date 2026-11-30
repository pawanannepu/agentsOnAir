"""Redis session revocation and auth rate limiting store with in-memory fallback."""

from __future__ import annotations

import logging
import time
import uuid

from app.core.config import settings
from app.domain.exceptions import RateLimitError

logger = logging.getLogger(__name__)


class RedisAuthStore:
    """Stores revoked session markers and sliding-window auth rate limit counters."""

    def __init__(self, redis_url: str | None = None) -> None:
        self._redis_url = redis_url
        self._redis_client = None
        self._redis_disabled = False
        # In-memory fallback maps: key -> (value, expires_at_monotonic)
        self._mem_revoked: dict[str, float] = {}
        self._mem_counters: dict[str, tuple[int, float]] = {}

    async def _get_client(self):
        if not self._redis_url or self._redis_disabled:
            return None
        if self._redis_client is not None:
            return self._redis_client
        try:
            import redis.asyncio as aioredis

            client = aioredis.from_url(
                self._redis_url,
                decode_responses=True,
                socket_connect_timeout=0.3,
                socket_timeout=2.0,
            )
            await client.ping()
            self._redis_client = client
        except Exception as exc:
            logger.info(
                "Redis unavailable for auth store at %s (%s), using in-memory fallback",
                self._redis_url,
                exc,
            )
            self._redis_disabled = True
            self._redis_client = None
        return self._redis_client

    def _prune_memory(self) -> None:
        now = time.monotonic()
        expired_revoked = [k for k, exp in self._mem_revoked.items() if exp <= now]
        for k in expired_revoked:
            del self._mem_revoked[k]
        expired_counters = [
            k for k, (_, exp) in self._mem_counters.items() if exp <= now
        ]
        for k in expired_counters:
            del self._mem_counters[k]

    async def revoke_session(
        self, session_id: uuid.UUID | str, ttl_seconds: int = 900
    ) -> None:
        """Mark a session ID as revoked in Redis for the max access JWT lifetime."""
        key = f"revoked_session:{session_id}"
        client = await self._get_client()
        if client is not None:
            try:
                await client.set(key, "1", ex=ttl_seconds)
                return
            except Exception as exc:
                logger.warning("Redis revoke_session failed (%s), falling back", exc)

        self._prune_memory()
        self._mem_revoked[key] = time.monotonic() + ttl_seconds

    async def is_session_revoked(self, session_id: uuid.UUID | str) -> bool:
        """Check whether a session ID has been explicitly revoked."""
        key = f"revoked_session:{session_id}"
        client = await self._get_client()
        if client is not None:
            try:
                return bool(await client.exists(key))
            except Exception as exc:
                logger.warning(
                    "Redis is_session_revoked failed (%s), falling back", exc
                )

        self._prune_memory()
        exp = self._mem_revoked.get(key)
        return exp is not None and exp > time.monotonic()

    async def _get_counter(self, key: str) -> tuple[int, int]:
        client = await self._get_client()
        if client is not None:
            try:
                raw = await client.get(key)
                if raw is None:
                    return 0, 0
                ttl = await client.ttl(key)
                return int(raw), max(1, int(ttl)) if ttl and ttl > 0 else 900
            except Exception as exc:
                logger.warning("Redis get counter failed (%s), falling back", exc)

        self._prune_memory()
        entry = self._mem_counters.get(key)
        if not entry:
            return 0, 0
        count, exp = entry
        remaining = max(1, int(exp - time.monotonic()))
        return count, remaining

    async def _incr_counter(self, key: str, window_seconds: int) -> int:
        client = await self._get_client()
        if client is not None:
            try:
                count = await client.incr(key)
                if count == 1:
                    await client.expire(key, window_seconds)
                return int(count)
            except Exception as exc:
                logger.warning("Redis incr counter failed (%s), falling back", exc)

        self._prune_memory()
        now = time.monotonic()
        entry = self._mem_counters.get(key)
        if not entry or entry[1] <= now:
            self._mem_counters[key] = (1, now + window_seconds)
            return 1
        new_count = entry[0] + 1
        self._mem_counters[key] = (new_count, entry[1])
        return new_count

    async def _delete_counter(self, key: str) -> None:
        client = await self._get_client()
        if client is not None:
            try:
                await client.delete(key)
                return
            except Exception as exc:
                logger.warning("Redis delete counter failed (%s), falling back", exc)

        self._mem_counters.pop(key, None)

    @staticmethod
    def _build_keys(
        scope: str, ip_address: str | None, identifier: str | None
    ) -> list[str]:
        keys: list[str] = []
        if ip_address:
            keys.append(f"auth_rl:{scope}:ip:{ip_address.strip()}")
        if identifier:
            keys.append(f"auth_rl:{scope}:id:{identifier.strip().lower()}")
        return keys

    async def check_rate_limit(
        self,
        *,
        scope: str,
        ip_address: str | None,
        identifier: str | None = None,
        limit: int = 10,
    ) -> None:
        """Raise RateLimitError if IP or identifier has reached the limit."""
        for key in self._build_keys(scope, ip_address, identifier):
            count, ttl = await self._get_counter(key)
            if count >= limit:
                raise RateLimitError(
                    "Too many attempts. Please wait before trying again.",
                    retry_after_seconds=ttl or 900,
                )

    async def record_attempt(
        self,
        *,
        scope: str,
        ip_address: str | None,
        identifier: str | None = None,
        window_seconds: int = 900,
    ) -> None:
        """Increment rate limit counters for IP and identifier."""
        for key in self._build_keys(scope, ip_address, identifier):
            await self._incr_counter(key, window_seconds)

    async def reset_identifier_limit(
        self, *, scope: str, identifier: str | None
    ) -> None:
        """Clear identifier counter after a successful authentication."""
        if not identifier:
            return
        key = f"auth_rl:{scope}:id:{identifier.strip().lower()}"
        await self._delete_counter(key)

    async def enforce_cooldown(self, *, key: str, cooldown_seconds: int = 300) -> None:
        """Enforce a strict single-use cooldown window (e.g. resend verification)."""
        count, ttl = await self._get_counter(key)
        if count >= 1:
            raise RateLimitError(
                "Please wait before requesting another verification email.",
                retry_after_seconds=ttl or cooldown_seconds,
            )
        await self._incr_counter(key, cooldown_seconds)


_auth_store_singleton: RedisAuthStore | None = None


def get_redis_auth_store() -> RedisAuthStore:
    """Return shared RedisAuthStore singleton."""
    global _auth_store_singleton
    if _auth_store_singleton is None:
        _auth_store_singleton = RedisAuthStore(
            redis_url=getattr(settings, "REDIS_URL", None)
        )
    return _auth_store_singleton


def reset_redis_auth_store_for_tests() -> None:
    """Reset singleton for isolated tests."""
    global _auth_store_singleton
    _auth_store_singleton = None
