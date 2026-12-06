"""Short lived, process local cache for live organization membership checks.

Every authenticated endpoint verifies the caller's organization and membership
role in PostgreSQL. Against a remote database that check costs a full network
round trip on every request, so a page that fires several requests pays it
again and again. This cache keeps each (org, user) result for a few seconds.

Freshness rules:
- Any mutating request (POST, PUT, PATCH, DELETE) handled by this process
  clears the whole cache when it finishes, so membership, role and settings
  changes made through the API apply immediately on this process.
- A lookup that started before such a clear is never stored, so a result read
  before a change cannot outlive it.
- Other API processes (several workers) see a change within the TTL at most.
  Set `MEMBERSHIP_CACHE_TTL_SECONDS=0` to disable the cache entirely.
"""

import copy
import time
import uuid
from collections.abc import Awaitable, Callable
from dataclasses import dataclass

from app.core.config import settings
from app.domain.entities.organization import Organization

MembershipKey = tuple[uuid.UUID, uuid.UUID]
MembershipLoader = Callable[[], Awaitable[tuple[Organization, str] | None]]

_MAX_ENTRIES = 5000


@dataclass(slots=True)
class _Entry:
    expires_at: float
    org: Organization
    role: str


class MembershipCache:
    """TTL cache of (organization, role) keyed by (org_id, user_id)."""

    def __init__(self, ttl_seconds: float) -> None:
        self._ttl = ttl_seconds
        self._entries: dict[MembershipKey, _Entry] = {}
        self._generation = 0

    @property
    def enabled(self) -> bool:
        return self._ttl > 0

    def invalidate_all(self) -> None:
        """Drop every entry and reject lookups that started before now."""
        self._generation += 1
        self._entries.clear()

    async def get_or_load(
        self, key: MembershipKey, loader: MembershipLoader
    ) -> tuple[Organization, str] | None:
        if not self.enabled:
            return await loader()

        now = time.monotonic()
        entry = self._entries.get(key)
        if entry is not None and entry.expires_at > now:
            return copy.deepcopy(entry.org), entry.role

        generation = self._generation
        result = await loader()
        # Only successful lookups are cached; a missing membership must be
        # re-checked so a fresh invite or re-activation applies at once.
        if result is not None and generation == self._generation:
            if len(self._entries) >= _MAX_ENTRIES:
                self._entries.clear()
            org, role = result
            self._entries[key] = _Entry(
                expires_at=time.monotonic() + self._ttl,
                org=copy.deepcopy(org),
                role=role,
            )
        return result


membership_cache = MembershipCache(settings.MEMBERSHIP_CACHE_TTL_SECONDS)


class InvalidateMembershipCacheMiddleware:
    """ASGI middleware clearing the membership cache after mutating requests.

    Written as plain ASGI (not BaseHTTPMiddleware) so streaming responses such
    as Server-Sent Events pass through untouched.
    """

    _SAFE_METHODS = frozenset({"GET", "HEAD", "OPTIONS"})

    def __init__(self, app: Callable[..., Awaitable[None]]) -> None:
        self.app = app

    async def __call__(self, scope, receive, send) -> None:  # type: ignore[no-untyped-def]
        if scope["type"] != "http" or scope.get("method") in self._SAFE_METHODS:
            await self.app(scope, receive, send)
            return
        try:
            await self.app(scope, receive, send)
        finally:
            membership_cache.invalidate_all()
