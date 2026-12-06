"""Database engine and async session dependency."""

import asyncio
import logging
import time
from collections.abc import AsyncGenerator
from typing import Any

from fastapi import Request
from sqlalchemy import event, exc, text
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker, create_async_engine

from app.core.config import settings

logger = logging.getLogger(__name__)

_CHECKED_IN_AT = "aoa_checked_in_at"

engine = create_async_engine(
    settings.DATABASE_URL,
    echo=settings.SQL_ECHO,
    future=True,
    # Pinging on every checkout would add a full round trip to each query on a
    # remote database; connections are pinged only after sitting idle (below).
    pool_pre_ping=False,
    pool_recycle=settings.DB_POOL_RECYCLE_SECONDS,
    pool_size=settings.DB_POOL_SIZE,
    max_overflow=settings.DB_MAX_OVERFLOW,
    # Reuse the most recently returned connection so sequential requests stay
    # on warm connections; spare ones idle out and are pinged before reuse.
    pool_use_lifo=True,
)


@event.listens_for(engine.sync_engine, "checkin")
def _record_checkin(dbapi_connection: Any, connection_record: Any) -> None:
    connection_record.info[_CHECKED_IN_AT] = time.monotonic()


@event.listens_for(engine.sync_engine, "checkout")
def _ping_if_idle(
    dbapi_connection: Any, connection_record: Any, connection_proxy: Any
) -> None:
    """Ping a pooled connection only if it sat idle long enough to have died.

    Serverless databases (for example Neon) suspend idle compute and close its
    connections. Raising DisconnectionError makes the pool discard the dead
    connection and transparently retry the checkout with a new one.
    """
    threshold = settings.DB_IDLE_PING_AFTER_SECONDS
    checked_in_at = connection_record.info.get(_CHECKED_IN_AT)
    if threshold <= 0 or checked_in_at is None:
        return
    if time.monotonic() - checked_in_at < threshold:
        return
    try:
        if not engine.dialect.do_ping(dbapi_connection):
            raise exc.DisconnectionError("Idle connection failed its ping")
    except exc.DisconnectionError:
        raise
    except Exception as err:
        raise exc.DisconnectionError("Idle connection failed its ping") from err


async def warm_connection_pool(count: int | None = None) -> None:
    """Open pooled connections ahead of the first requests.

    New connections to a remote database cost a TLS handshake each, so opening
    a few at startup keeps the first page load from paying for them. Failures
    are logged, never raised: the API still starts if the database is down.
    """
    target = settings.DB_POOL_WARM_CONNECTIONS if count is None else count
    target = min(target, settings.DB_POOL_SIZE)
    if target <= 0:
        return

    async def open_one() -> None:
        async with engine.connect() as conn:
            await conn.execute(text("SELECT 1"))

    started = time.perf_counter()
    results = await asyncio.gather(
        *(open_one() for _ in range(target)), return_exceptions=True
    )
    failures = [r for r in results if isinstance(r, BaseException)]
    if failures:
        logger.warning(
            "Database pool warm-up opened %d of %d connections: %s",
            target - len(failures),
            target,
            failures[0],
        )
    else:
        logger.info(
            "Database pool warmed with %d connections in %.0f ms",
            target,
            (time.perf_counter() - started) * 1000,
        )


readonly_engine = engine.execution_options(isolation_level="AUTOCOMMIT")

async_session_factory = async_sessionmaker(
    bind=engine,
    class_=AsyncSession,
    expire_on_commit=False,
    autocommit=False,
    autoflush=False,
)

readonly_session_factory = async_sessionmaker(
    bind=readonly_engine,
    class_=AsyncSession,
    expire_on_commit=False,
    autocommit=False,
    autoflush=False,
)


async def get_db(request: Request) -> AsyncGenerator[AsyncSession, None]:
    """Dependency providing an async database session for request handling."""
    if request.method in ("GET", "HEAD", "OPTIONS"):
        async with readonly_session_factory() as session:
            yield session
        return

    async with async_session_factory() as session:
        try:
            yield session
            if session.new or session.dirty or session.deleted:
                await session.commit()
        except Exception:
            try:
                if session.in_transaction():
                    await session.rollback()
            except Exception:
                pass
            raise


def get_parallel_read_session_factory() -> async_sessionmaker[AsyncSession] | None:
    """Dependency providing a factory for concurrent read-only sessions.

    Read-heavy endpoints (analytics) use it to run independent queries in
    parallel on separate pooled connections. Tests override it with None so
    every query stays on their isolated request session.
    """
    return readonly_session_factory
