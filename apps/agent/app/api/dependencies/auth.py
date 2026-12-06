"""FastAPI authentication and live tenant authorization dependencies."""

import uuid
from typing import Annotated

from fastapi import Depends, HTTPException, Request, status
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.dependencies.membership_cache import membership_cache
from app.core.auth import AuthUserContext, verify_access_jwt
from app.domain.entities.organization import Organization
from app.domain.entities.task import Task
from app.domain.exceptions import (
    AuthenticationError,
    ConfigurationError,
    NotFoundError,
)
from app.infrastructure.auth.redis_auth_store import get_redis_auth_store
from app.infrastructure.db import session as db_session_module
from app.infrastructure.db.repositories.organization_membership_repository import (
    SqlAlchemyOrganizationMembershipRepository,
)
from app.infrastructure.db.repositories.task_repository import (
    SqlAlchemyTaskRepository,
)

bearer_scheme = HTTPBearer(auto_error=False)


def api_error(status_code: int, code: str, message: str) -> HTTPException:
    """Build a structured HTTP error response with machine-readable code."""
    return HTTPException(
        status_code=status_code,
        detail={"code": code, "message": message},
    )


def forbidden_error(code: str, message: str) -> HTTPException:
    """Build a structured HTTP 403 error payload discriminated by client UI."""
    return api_error(status.HTTP_403_FORBIDDEN, code, message)


async def get_current_user(
    request: Request,
    credentials: Annotated[HTTPAuthorizationCredentials | None, Depends(bearer_scheme)],
) -> AuthUserContext:
    """Authenticate caller via Bearer JWT or aoa_access cookie + Redis revocation."""
    token: str | None = credentials.credentials if credentials else None
    if not token:
        token = request.cookies.get("aoa_access")

    if not token:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Missing authentication token",
            headers={"WWW-Authenticate": "Bearer"},
        )

    try:
        caller = verify_access_jwt(token)
    except ConfigurationError as exc:
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail={"code": "auth_not_configured", "message": exc.message},
        ) from exc
    except AuthenticationError as exc:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail=exc.message,
            headers={"WWW-Authenticate": "Bearer"},
        ) from exc

    if await get_redis_auth_store().is_session_revoked(caller.session_id):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Session has been revoked",
            headers={"WWW-Authenticate": "Bearer"},
        )

    return caller


async def get_optional_user(
    request: Request,
    credentials: Annotated[HTTPAuthorizationCredentials | None, Depends(bearer_scheme)],
) -> AuthUserContext | None:
    """Return authenticated caller if a valid token is present, otherwise None."""
    token: str | None = credentials.credentials if credentials else None
    if not token:
        token = request.cookies.get("aoa_access")
    if not token:
        return None
    try:
        caller = verify_access_jwt(token)
    except (AuthenticationError, ConfigurationError):
        return None
    if await get_redis_auth_store().is_session_revoked(caller.session_id):
        return None
    return caller


async def resolve_caller_org_and_role(
    caller: AuthUserContext,
    db: AsyncSession,
    *,
    requested_org_id: uuid.UUID | None = None,
) -> tuple[Organization, str]:
    """Verify live active organization and membership role in PostgreSQL."""
    if not caller.org_id:
        raise forbidden_error(
            "org_missing",
            "Active organization claim is required",
        )

    if requested_org_id is not None and caller.org_id != requested_org_id:
        raise forbidden_error(
            "org_mismatch",
            "Requested organization does not match authenticated token",
        )

    org_id = caller.org_id
    membership_repo = SqlAlchemyOrganizationMembershipRepository(db)

    async def load() -> tuple[Organization, str] | None:
        resolved = await membership_repo.get_active_org_and_membership(
            org_id, caller.user_id
        )
        if not resolved:
            return None
        org, membership = resolved
        return org, membership.role

    # Reused for a few seconds and cleared by any write (see membership_cache).
    result = await membership_cache.get_or_load((org_id, caller.user_id), load)
    if result is None:
        raise forbidden_error(
            "org_inactive",
            "Organization is inactive or membership has been removed",
        )
    return result


async def resolve_caller_org(
    caller: AuthUserContext,
    db: AsyncSession,
    *,
    requested_org_id: uuid.UUID | None = None,
) -> Organization:
    """Resolve active Organization with live membership verification in PostgreSQL."""
    org, _role = await resolve_caller_org_and_role(
        caller,
        db,
        requested_org_id=requested_org_id,
    )
    return org


async def authorize_task_org(
    task_id: uuid.UUID,
    caller: AuthUserContext,
    db: AsyncSession,
    requested_org_id: uuid.UUID | None = None,
) -> tuple[Organization, Task]:
    """Verify task existence (404) and caller organization ownership (403)."""
    task_repo = SqlAlchemyTaskRepository(db)
    try:
        task = await task_repo.get_by_id_unscoped(task_id)
    except NotFoundError as exc:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=f"Task {task_id} not found",
        ) from exc

    caller_org = await resolve_caller_org(
        caller,
        db,
        requested_org_id=requested_org_id,
    )

    if task.org_id != caller_org.id:
        raise forbidden_error(
            "org_mismatch",
            "Task belongs to a different organization",
        )

    return caller_org, task


async def require_org_admin(
    caller: Annotated[AuthUserContext, Depends(get_current_user)],
    db: Annotated[AsyncSession, Depends(db_session_module.get_db)],
) -> tuple[AuthUserContext, Organization]:
    """Require an active organization and live org:admin membership in PostgreSQL."""
    org, role = await resolve_caller_org_and_role(caller, db)
    if role != "org:admin":
        raise forbidden_error(
            "org_admin_required",
            "Organization admin role (org:admin) is required",
        )
    return caller, org
