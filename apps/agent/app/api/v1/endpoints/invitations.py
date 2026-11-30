"""Public invitation preview and authenticated invitation acceptance endpoints."""

from __future__ import annotations

import uuid
from datetime import UTC, datetime
from typing import Annotated

from fastapi import APIRouter, Depends, Request
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.dependencies.auth import api_error, get_current_user
from app.application.schemas.auth import (
    InvitationPreviewDto,
    OrganizationActionResponse,
    OrganizationSummaryDto,
)
from app.application.services.auth_service import org_to_summary
from app.core.auth import AuthUserContext, hash_token, mint_access_jwt
from app.domain.exceptions import AuthorizationError, ConflictError, NotFoundError
from app.infrastructure.db.repositories.audit_log_repository import (
    SqlAlchemyAuditLogRepository,
)
from app.infrastructure.db.repositories.organization_membership_repository import (
    SqlAlchemyOrganizationMembershipRepository,
)
from app.infrastructure.db.repositories.user_repository import SqlAlchemyUserRepository
from app.infrastructure.db.session import get_db

router = APIRouter()


@router.get("/pending")
async def list_my_pending_invitations(
    caller: Annotated[AuthUserContext, Depends(get_current_user)],
    db: Annotated[AsyncSession, Depends(get_db)],
):
    """List pending invitations addressed to the caller's verified email."""
    user = await SqlAlchemyUserRepository(db).get_by_id(caller.user_id)
    if user.email_verified_at is None:
        return {"invitations": []}
    rows = await SqlAlchemyOrganizationMembershipRepository(
        db
    ).list_pending_invitations_for_email(user.email)
    return {
        "invitations": [
            {
                "id": str(inv.id),
                "org_id": str(org.id),
                "org_name": org.name,
                "org_slug": org.slug,
                "email": inv.email,
                "role": inv.role,
                "expires_at": inv.expires_at,
            }
            for inv, org in rows
        ]
    }


@router.get("/{token}", response_model=InvitationPreviewDto)
async def preview_invitation(
    token: str,
    db: Annotated[AsyncSession, Depends(get_db)],
):
    """Return public invitation metadata for an invitation link."""
    repo = SqlAlchemyOrganizationMembershipRepository(db)
    resolved = await repo.get_invitation_by_token_hash(hash_token(token))
    if not resolved:
        raise api_error(
            404, "invitation_not_found", "Invitation not found or organization removed"
        )

    inv, org = resolved
    now = datetime.now(UTC)
    if inv.revoked_at is not None:
        status_val = "revoked"
    elif inv.accepted_at is not None:
        status_val = "accepted"
    elif inv.expires_at <= now:
        status_val = "expired"
    else:
        status_val = "pending"

    return InvitationPreviewDto(
        org_name=org.name,
        org_slug=org.slug,
        email=inv.email,
        role=inv.role,  # type: ignore[arg-type]
        expires_at=inv.expires_at,
        status=status_val,  # type: ignore[arg-type]
    )


@router.post("/{token}/accept", response_model=OrganizationActionResponse)
async def accept_invitation(
    token: str,
    request: Request,
    caller: Annotated[AuthUserContext, Depends(get_current_user)],
    db: Annotated[AsyncSession, Depends(get_db)],
):
    """Accept an organization invitation for the authenticated verified user."""
    users_repo = SqlAlchemyUserRepository(db)
    memberships_repo = SqlAlchemyOrganizationMembershipRepository(db)
    user = await users_repo.get_by_id(caller.user_id)
    if user.email_verified_at is None:
        raise api_error(
            403,
            "email_verification_required",
            "Verify your email address before accepting an invitation",
        )

    try:
        org, membership = await memberships_repo.accept_invitation_atomic(
            token_hash=hash_token(token),
            user_id=user.id,
            user_email=user.email,
        )
    except NotFoundError as exc:
        raise api_error(404, "invitation_not_found", exc.message) from exc
    except AuthorizationError as exc:
        raise api_error(403, exc.code, exc.message) from exc
    except ConflictError as exc:
        raise api_error(409, "invitation_unavailable", exc.message) from exc

    await users_repo.update_session_active_org(caller.session_id, org.id)
    role = membership.role
    access_token, expires_at = mint_access_jwt(
        user_id=user.id,
        session_id=caller.session_id,
        email=user.email,
        username=user.username,
        org_id=org.id,
        org_role=role,
    )
    ip_addr = request.headers.get("x-forwarded-for", "").split(",")[0].strip() or (
        request.client.host if request.client else None
    )
    await SqlAlchemyAuditLogRepository(db).record_event(
        org_id=org.id,
        actor_type="user",
        actor_id=str(user.id),
        action="organization.invitation_accepted",
        target_type="organization",
        target_id=org.id,
        payload_after={"role": role},
        ip_address=ip_addr,
    )
    await db.commit()
    org_summary: OrganizationSummaryDto = org_to_summary(org, role)  # type: ignore[arg-type]
    return OrganizationActionResponse(
        organization=org_summary,
        access_token=access_token,
        expires_at=expires_at,
    )


@router.post(
    "/pending/{invitation_id}/accept",
    response_model=OrganizationActionResponse,
)
async def accept_pending_invitation_by_id(
    invitation_id: uuid.UUID,
    request: Request,
    caller: Annotated[AuthUserContext, Depends(get_current_user)],
    db: Annotated[AsyncSession, Depends(get_db)],
):
    """Accept a pending invitation addressed to the caller's verified email."""
    users_repo = SqlAlchemyUserRepository(db)
    memberships_repo = SqlAlchemyOrganizationMembershipRepository(db)
    user = await users_repo.get_by_id(caller.user_id)
    if user.email_verified_at is None:
        raise api_error(
            403,
            "email_verification_required",
            "Verify your email address before accepting an invitation",
        )

    try:
        org, membership = await memberships_repo.accept_invitation_by_id_atomic(
            invitation_id=invitation_id,
            user_id=user.id,
            user_email=user.email,
        )
    except NotFoundError as exc:
        raise api_error(404, "invitation_not_found", exc.message) from exc
    except AuthorizationError as exc:
        raise api_error(403, exc.code, exc.message) from exc
    except ConflictError as exc:
        raise api_error(409, "invitation_unavailable", exc.message) from exc

    await users_repo.update_session_active_org(caller.session_id, org.id)
    role = membership.role
    access_token, expires_at = mint_access_jwt(
        user_id=user.id,
        session_id=caller.session_id,
        email=user.email,
        username=user.username,
        org_id=org.id,
        org_role=role,
    )
    ip_addr = request.headers.get("x-forwarded-for", "").split(",")[0].strip() or (
        request.client.host if request.client else None
    )
    await SqlAlchemyAuditLogRepository(db).record_event(
        org_id=org.id,
        actor_type="user",
        actor_id=str(user.id),
        action="organization.invitation_accepted",
        target_type="organization",
        target_id=org.id,
        payload_after={"role": role},
        ip_address=ip_addr,
    )
    await db.commit()
    org_summary: OrganizationSummaryDto = org_to_summary(org, role)  # type: ignore[arg-type]
    return OrganizationActionResponse(
        organization=org_summary,
        access_token=access_token,
        expires_at=expires_at,
    )
