"""Organization analytics overview API endpoint."""

import uuid
from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException, Query
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker

from app.api.dependencies.auth import get_current_user, resolve_caller_org
from app.application.services.analytics_service import AnalyticsService
from app.core.auth import AuthUserContext
from app.domain.exceptions import NotFoundError
from app.infrastructure.db.session import get_db, get_parallel_read_session_factory

router = APIRouter()


@router.get("/overview")
async def get_analytics_overview(
    caller: Annotated[AuthUserContext, Depends(get_current_user)],
    db: Annotated[AsyncSession, Depends(get_db)],
    parallel_reads: Annotated[
        async_sessionmaker[AsyncSession] | None,
        Depends(get_parallel_read_session_factory),
    ],
    days: Annotated[int, Query()] = 30,
    repo_id: Annotated[uuid.UUID | None, Query()] = None,
    org_id: Annotated[uuid.UUID | None, Query()] = None,
):
    """Compute organization-scoped quality, turnaround, and cost analytics."""
    if days not in (7, 30, 90):
        raise HTTPException(
            status_code=422,
            detail="Invalid days parameter; expected 7, 30, or 90",
        )

    org = await resolve_caller_org(caller, db, requested_org_id=org_id)
    service = AnalyticsService(db, parallel_session_factory=parallel_reads)
    try:
        return await service.get_overview(org.id, days=days, repo_id=repo_id)
    except NotFoundError as exc:
        raise HTTPException(status_code=404, detail=exc.message) from exc
