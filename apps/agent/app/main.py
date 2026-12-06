import asyncio
from collections.abc import AsyncIterator
from contextlib import asynccontextmanager

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from fastapi.middleware.gzip import GZipMiddleware

from app.api.dependencies.membership_cache import InvalidateMembershipCacheMiddleware
from app.api.v1.router import api_router
from app.core.config import settings
from app.infrastructure.db.session import warm_connection_pool


@asynccontextmanager
async def lifespan(_app: FastAPI) -> AsyncIterator[None]:
    # Warm the database pool in the background so startup is never blocked.
    warmup = asyncio.create_task(warm_connection_pool())
    try:
        yield
    finally:
        if not warmup.done():
            warmup.cancel()


app = FastAPI(
    title=settings.PROJECT_NAME,
    openapi_url=f"{settings.API_V1_STR}/openapi.json",
    docs_url=f"{settings.API_V1_STR}/docs",
    lifespan=lifespan,
)

app.add_middleware(InvalidateMembershipCacheMiddleware)
# Compress larger JSON payloads (task lists, transcripts, analytics). Small
# responses and Server-Sent Events (text/event-stream) are left untouched.
app.add_middleware(GZipMiddleware, minimum_size=1024)
app.add_middleware(
    CORSMiddleware,
    allow_origins=settings.ALLOWED_ORIGINS,
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
    # Browsers send an OPTIONS preflight before each authorized cross-origin
    # request; caching it saves a full network round trip per API call.
    max_age=600,
)

app.include_router(api_router, prefix=settings.API_V1_STR)


@app.get("/health")
async def root_health():
    return {"status": "ok", "service": "agent-engine"}
