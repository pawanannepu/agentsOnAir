"""Database engine and async session dependency."""

from collections.abc import AsyncGenerator

from fastapi import Request
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker, create_async_engine

from app.core.config import settings

engine = create_async_engine(
    settings.DATABASE_URL,
    echo=settings.SQL_ECHO,
    future=True,
    pool_pre_ping=False,
    pool_recycle=180,
    pool_size=10,
    max_overflow=20,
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
