"""Tests for request latency optimizations: membership cache and pagination."""

import asyncio
import uuid

import pytest
from httpx import ASGITransport, AsyncClient
from sqlalchemy import Column, Integer, MetaData, Table, select, text
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.dependencies.membership_cache import (
    InvalidateMembershipCacheMiddleware,
    MembershipCache,
    membership_cache,
)
from app.domain.entities.organization import Organization
from app.infrastructure.db.repositories._pagination import fetch_page_with_total


def _org(name: str = "Acme") -> Organization:
    return Organization(
        id=uuid.uuid4(),
        name=name,
        slug=name.lower(),
        settings={"guardrails": {"max_task_cost_cents": 500}},
    )


class _Loader:
    def __init__(self, result: tuple[Organization, str] | None) -> None:
        self.result = result
        self.calls = 0

    async def __call__(self) -> tuple[Organization, str] | None:
        self.calls += 1
        return self.result


@pytest.mark.asyncio
async def test_cache_reuses_a_membership_lookup_within_the_ttl() -> None:
    cache = MembershipCache(ttl_seconds=30)
    loader = _Loader((_org(), "org:admin"))
    key = (uuid.uuid4(), uuid.uuid4())

    first = await cache.get_or_load(key, loader)
    second = await cache.get_or_load(key, loader)

    assert loader.calls == 1
    assert first is not None and second is not None
    assert second[1] == "org:admin"
    assert second[0].id == first[0].id


@pytest.mark.asyncio
async def test_cache_hands_out_copies_so_requests_cannot_share_state() -> None:
    cache = MembershipCache(ttl_seconds=30)
    key = (uuid.uuid4(), uuid.uuid4())
    await cache.get_or_load(key, _Loader((_org(), "org:member")))

    hit = await cache.get_or_load(key, _Loader(None))
    assert hit is not None
    hit[0].settings["guardrails"]["max_task_cost_cents"] = 1

    again = await cache.get_or_load(key, _Loader(None))
    assert again is not None
    assert again[0].settings["guardrails"]["max_task_cost_cents"] == 500


@pytest.mark.asyncio
async def test_cache_never_stores_a_missing_membership() -> None:
    cache = MembershipCache(ttl_seconds=30)
    key = (uuid.uuid4(), uuid.uuid4())
    missing = _Loader(None)

    assert await cache.get_or_load(key, missing) is None
    assert await cache.get_or_load(key, missing) is None
    assert missing.calls == 2


@pytest.mark.asyncio
async def test_invalidate_forces_a_fresh_lookup() -> None:
    cache = MembershipCache(ttl_seconds=30)
    key = (uuid.uuid4(), uuid.uuid4())
    await cache.get_or_load(key, _Loader((_org(), "org:admin")))

    cache.invalidate_all()
    demoted = _Loader((_org(), "org:member"))
    result = await cache.get_or_load(key, demoted)

    assert demoted.calls == 1
    assert result is not None and result[1] == "org:member"


@pytest.mark.asyncio
async def test_lookup_racing_a_write_is_not_stored() -> None:
    cache = MembershipCache(ttl_seconds=30)
    key = (uuid.uuid4(), uuid.uuid4())
    started = asyncio.Event()
    release = asyncio.Event()

    async def slow_stale_loader() -> tuple[Organization, str]:
        started.set()
        await release.wait()
        return _org(), "org:admin"

    pending = asyncio.create_task(cache.get_or_load(key, slow_stale_loader))
    await started.wait()
    cache.invalidate_all()  # a role change commits while the read is in flight
    release.set()
    await pending

    fresh = _Loader((_org(), "org:member"))
    result = await cache.get_or_load(key, fresh)
    assert fresh.calls == 1
    assert result is not None and result[1] == "org:member"


@pytest.mark.asyncio
async def test_zero_ttl_disables_the_cache() -> None:
    cache = MembershipCache(ttl_seconds=0)
    loader = _Loader((_org(), "org:admin"))
    key = (uuid.uuid4(), uuid.uuid4())

    await cache.get_or_load(key, loader)
    await cache.get_or_load(key, loader)
    assert loader.calls == 2


@pytest.mark.asyncio
async def test_middleware_clears_the_cache_after_writes_only() -> None:
    async def app(scope, receive, send):  # type: ignore[no-untyped-def]
        await send({"type": "http.response.start", "status": 200, "headers": []})
        await send({"type": "http.response.body", "body": b"ok"})

    wrapped = InvalidateMembershipCacheMiddleware(app)
    original_ttl = membership_cache._ttl
    membership_cache._ttl = 30
    key = (uuid.uuid4(), uuid.uuid4())
    try:
        async with AsyncClient(
            transport=ASGITransport(app=wrapped), base_url="http://test"
        ) as client:
            await membership_cache.get_or_load(key, _Loader((_org(), "org:admin")))

            await client.get("/anything")
            kept = _Loader(None)
            assert await membership_cache.get_or_load(key, kept) is not None
            assert kept.calls == 0

            await client.patch("/anything")
            refetched = _Loader((_org(), "org:member"))
            result = await membership_cache.get_or_load(key, refetched)
            assert refetched.calls == 1
            assert result is not None and result[1] == "org:member"
    finally:
        membership_cache._ttl = original_ttl
        membership_cache.invalidate_all()


@pytest.mark.asyncio
async def test_fetch_page_with_total_counts_in_one_query(
    db_session: AsyncSession,
) -> None:
    await db_session.execute(
        text("CREATE TEMP TABLE perf_items (id integer PRIMARY KEY, grp integer)")
    )
    await db_session.execute(
        text(
            "INSERT INTO perf_items (id, grp) "
            "SELECT g, g % 2 FROM generate_series(1, 7) AS g"
        )
    )
    items = Table(
        "perf_items",
        MetaData(),
        Column("id", Integer, primary_key=True),
        Column("grp", Integer),
    )
    conditions = [items.c.grp == 1]  # ids 1, 3, 5, 7

    def page(offset: int, limit: int = 3):  # type: ignore[no-untyped-def]
        return (
            select(items.c.id)
            .where(*conditions)
            .order_by(items.c.id)
            .offset(offset)
            .limit(limit)
        )

    rows, total = await fetch_page_with_total(
        db_session, page(0), count_column=items.c.id, conditions=conditions, offset=0
    )
    assert [r[0] for r in rows] == [1, 3, 5]
    assert total == 4

    rows, total = await fetch_page_with_total(
        db_session, page(3), count_column=items.c.id, conditions=conditions, offset=3
    )
    assert [r[0] for r in rows] == [7]
    assert total == 4

    # Past the end: no rows, but the total still comes back.
    rows, total = await fetch_page_with_total(
        db_session, page(10), count_column=items.c.id, conditions=conditions, offset=10
    )
    assert rows == []
    assert total == 4

    empty = [items.c.grp == 99]
    rows, total = await fetch_page_with_total(
        db_session,
        select(items.c.id).where(*empty).limit(3),
        count_column=items.c.id,
        conditions=empty,
        offset=0,
    )
    assert rows == [] and total == 0


@pytest.mark.asyncio
async def test_analytics_parallel_reads_match_sequential(
    db_session: AsyncSession, monkeypatch: pytest.MonkeyPatch
) -> None:
    from sqlalchemy.ext.asyncio import async_sessionmaker, create_async_engine
    from sqlalchemy.pool import NullPool

    from app.application.services import analytics_service as module
    from app.core.config import settings

    async def no_cache(_key: str) -> None:
        return None

    async def skip_store(_key: str, _payload: dict) -> None:  # type: ignore[type-arg]
        return None

    monkeypatch.setattr(module, "_get_cached_analytics", no_cache)
    monkeypatch.setattr(module, "_set_cached_analytics", skip_store)

    org_id = uuid.uuid4()
    sequential = await module.AnalyticsService(db_session).get_overview(org_id, days=7)
    # A dedicated engine: the app's global pool may hold connections bound to
    # an earlier test's event loop.
    engine = create_async_engine(settings.DATABASE_URL, poolclass=NullPool)
    try:
        parallel = await module.AnalyticsService(
            db_session,
            parallel_session_factory=async_sessionmaker(
                bind=engine, class_=AsyncSession, expire_on_commit=False
            ),
        ).get_overview(org_id, days=7)
    finally:
        await engine.dispose()

    assert parallel == sequential
    assert parallel["kpis"]["total_reviews"] == 0
    assert len(parallel["daily_series"]) == 7
