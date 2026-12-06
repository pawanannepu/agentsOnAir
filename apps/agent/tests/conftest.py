from collections.abc import AsyncGenerator, Generator

import pytest
import pytest_asyncio
from httpx import ASGITransport, AsyncClient
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker, create_async_engine
from sqlalchemy.pool import NullPool

from app.api.dependencies.membership_cache import membership_cache
from app.core.config import settings
from app.infrastructure.db import session as db_session_module
from app.infrastructure.db.session import get_db, get_parallel_read_session_factory
from app.main import app


@pytest.fixture(autouse=True)
def _disable_membership_cache() -> Generator[None, None, None]:
    """Tests edit memberships directly in the database, so skip the API cache."""
    original_ttl = membership_cache._ttl
    membership_cache._ttl = 0
    membership_cache.invalidate_all()
    try:
        yield
    finally:
        membership_cache._ttl = original_ttl
        membership_cache.invalidate_all()


@pytest_asyncio.fixture
async def db_session() -> AsyncGenerator[AsyncSession, None]:
    """Provide an isolated database session with NullPool for testing."""
    engine = create_async_engine(
        settings.DATABASE_URL,
        poolclass=NullPool,
    )
    session_factory = async_sessionmaker(
        bind=engine,
        class_=AsyncSession,
        expire_on_commit=False,
        autocommit=False,
        autoflush=False,
    )
    async with session_factory() as session:
        yield session
        await session.rollback()

    await engine.dispose()


@pytest_asyncio.fixture
async def client(db_session: AsyncSession) -> AsyncGenerator[AsyncClient, None]:
    async def override_get_db() -> AsyncGenerator[AsyncSession, None]:
        yield db_session

    isolated_engine = create_async_engine(
        settings.DATABASE_URL,
        poolclass=NullPool,
    )
    isolated_factory = async_sessionmaker(
        bind=isolated_engine,
        class_=AsyncSession,
        expire_on_commit=False,
        autocommit=False,
        autoflush=False,
    )
    original_factory = db_session_module.async_session_factory
    db_session_module.async_session_factory = isolated_factory
    app.dependency_overrides[get_db] = override_get_db
    app.dependency_overrides[get_parallel_read_session_factory] = lambda: None

    transport = ASGITransport(app=app)
    try:
        async with AsyncClient(transport=transport, base_url="http://test") as ac:
            yield ac
    finally:
        app.dependency_overrides.clear()
        db_session_module.async_session_factory = original_factory
        await isolated_engine.dispose()
