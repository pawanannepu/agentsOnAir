"""Organization, membership, invitation, guardrail, and usage endpoints."""

from __future__ import annotations

import re
import uuid
from typing import Annotated, Any, Literal

from fastapi import APIRouter, Depends, HTTPException, Query, Request, Response
from fastapi.encoders import jsonable_encoder
from pydantic import BaseModel, Field
from pydantic import ValidationError as PydanticValidationError
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.dependencies.auth import (
    api_error,
    forbidden_error,
    get_current_user,
    require_org_admin,
    resolve_caller_org,
)
from app.application.schemas.auth import (
    CreateInvitationRequest,
    CreateOrganizationRequest,
    OrganizationActionResponse,
    OrganizationInvitationDto,
    OrganizationMemberDto,
    OrganizationSummaryDto,
    SwitchOrganizationRequest,
    UpdateMemberRoleRequest,
    UpdateOrganizationRequest,
)
from app.application.schemas.guardrails import (
    GuardrailPolicy,
    NetworkEgressModeLiteral,
    RiskCategoryLiteral,
)
from app.application.schemas.review_rules import (
    ReviewRuleCreateRequest,
    ReviewRuleResponse,
    ReviewRuleUpdateRequest,
)
from app.application.services.auth_service import AuthService, org_to_summary
from app.application.services.model_provider_resolver import (
    LLM_CREDENTIAL_TYPE,
    AIProvider,
    build_provider_statuses,
    credential_name_for_provider,
    resolve_provider_api_key,
)
from app.application.services.sandbox_provider_resolver import (
    DEFAULT_DOCKER_IMAGE,
    SANDBOX_CREDENTIAL_TYPE,
    SandboxProviderType,
    build_sandbox_provider_statuses,
    credential_name_for_sandbox_provider,
    env_fallback_for_sandbox_provider,
    resolve_org_sandbox_config,
    validate_docker_image,
    validate_e2b_template_id,
    validate_remote_sandbox_url,
)
from app.application.services.usage_tracker import UsageTracker
from app.application.use_cases.review_rules import ReviewRulesUseCase
from app.core.auth import AuthUserContext, mint_access_jwt
from app.core.pricing import is_free_model_id
from app.domain.entities.organization import Organization
from app.domain.exceptions import (
    AuthorizationError,
    ConflictError,
    ExternalServiceError,
    NotFoundError,
    ValidationError,
)
from app.domain.services.policy_evaluator import PolicyEvaluator
from app.infrastructure.auth.redis_auth_store import get_redis_auth_store
from app.infrastructure.db.repositories.audit_log_repository import (
    SqlAlchemyAuditLogRepository,
)
from app.infrastructure.db.repositories.credential_repository import (
    SqlAlchemyCredentialRepository,
)
from app.infrastructure.db.repositories.organization_membership_repository import (
    SqlAlchemyOrganizationMembershipRepository,
)
from app.infrastructure.db.repositories.organization_repository import (
    SqlAlchemyOrganizationRepository,
)
from app.infrastructure.db.repositories.repository_repository import (
    SqlAlchemyRepositoryRepository,
)
from app.infrastructure.db.repositories.review_rules_repository import (
    SqlAlchemyReviewRulesRepository,
)
from app.infrastructure.db.repositories.usage_repository import (
    SqlAlchemyUsageRepository,
)
from app.infrastructure.db.repositories.user_repository import SqlAlchemyUserRepository
from app.infrastructure.db.session import get_db
from app.infrastructure.llm.client import (
    LLMChatClient,
    is_cached_openrouter_free_model,
)
from app.infrastructure.sandbox.docker_sandbox import check_docker_daemon
from app.infrastructure.sandbox.e2b_sandbox import check_e2b_connection
from app.infrastructure.sandbox.remote_http_sandbox import check_remote_http_sandbox

router = APIRouter()

_MONTH_RE = re.compile(r"^\d{4}-(0[1-9]|1[0-2])$")


class UpdateOrganizationSettingsRequest(BaseModel):
    sandbox_provider: SandboxProviderType | None = None
    docker_image: str | None = Field(default=None, min_length=1, max_length=200)
    e2b_template_id: str | None = Field(default=None, max_length=120)
    remote_sandbox_url: str | None = Field(default=None, max_length=512)
    timeout_minutes: int | None = Field(default=None, ge=1, le=60)
    protected_branch_guard: bool | None = None
    protected_branches: list[str] | None = None
    require_approval_for: list[RiskCategoryLiteral] | None = None
    max_task_cost_cents: int | None = Field(default=None, ge=1)
    max_monthly_org_cost_cents: int | None = Field(default=None, ge=1)
    max_cycles: int | None = Field(default=None, ge=1, le=10)
    network_egress_mode: NetworkEgressModeLiteral | None = None
    allowed_egress_domains: list[str] | None = None
    large_diff_lines_threshold: int | None = Field(default=None, ge=1)
    llm_provider: AIProvider | None = None
    llm_model: str | None = Field(default=None, min_length=1, max_length=120)
    llm_model_is_free: bool | None = None
    llm_budget_usd: float | None = Field(default=None, ge=0)
    clear_llm_budget: bool | None = None


class ProviderBudgetDetailsResponse(BaseModel):
    provider: str
    key_limit_usd: float | None = None
    key_usage_usd: float | None = None
    key_remaining_usd: float | None = None
    account_credits_usd: float | None = None
    account_usage_usd: float | None = None
    account_remaining_usd: float | None = None
    detected_budget_usd: float | None = None
    effective_budget_limit_usd: float | None = None
    is_free_tier: bool = False


class ProviderKeyStatusResponse(BaseModel):
    provider: AIProvider
    label: str
    configured: bool
    has_env_fallback: bool
    key_version: int | None = None
    updated_at: str | None = None
    default_model: str = ""
    budget: ProviderBudgetDetailsResponse | None = None


class ModelProvidersStatusResponse(BaseModel):
    active_provider: AIProvider
    active_model: str
    active_budget_usd: float | None = None
    active_provider_budget: ProviderBudgetDetailsResponse | None = None
    providers: list[ProviderKeyStatusResponse]


class ProviderModelOption(BaseModel):
    id: str
    name: str
    is_free: bool = False
    input_cost_per_million_usd: float | None = None
    output_cost_per_million_usd: float | None = None


class ProviderModelsResponse(BaseModel):
    provider: AIProvider
    models: list[ProviderModelOption]
    total_models: int = 0
    detected_budget_usd: float | None = None
    applied_budget_usd: float | None = None
    is_free_tier: bool = False


class UpsertProviderKeyRequest(BaseModel):
    api_key: str = Field(..., min_length=8, max_length=512)
    model: str | None = Field(default=None, min_length=1, max_length=120)
    set_active: bool = True


class GitHubTokenStatusResponse(BaseModel):
    configured: bool
    has_env_fallback: bool
    key_version: int | None = None
    updated_at: str | None = None


class UpsertGitHubTokenRequest(BaseModel):
    token: str = Field(..., min_length=8, max_length=512)


class SandboxProviderStatusResponse(BaseModel):
    provider: SandboxProviderType
    label: str
    category: Literal["local", "external"]
    configured: bool
    has_env_fallback: bool
    key_version: int | None = None
    updated_at: str | None = None
    docker_image: str | None = None
    template_id: str | None = None
    endpoint_url: str | None = None


class SandboxProvidersStatusResponse(BaseModel):
    active_provider: SandboxProviderType
    docker_image: str
    providers: list[SandboxProviderStatusResponse]


class UpsertSandboxProviderRequest(BaseModel):
    api_key: str | None = Field(default=None, max_length=512)
    docker_image: str | None = Field(default=None, max_length=200)
    template_id: str | None = Field(default=None, max_length=120)
    endpoint_url: str | None = Field(default=None, max_length=512)
    set_active: bool = True


class TestSandboxProviderRequest(BaseModel):
    provider: SandboxProviderType
    api_key: str | None = Field(default=None, max_length=512)
    docker_image: str | None = Field(default=None, max_length=200)
    template_id: str | None = Field(default=None, max_length=120)
    endpoint_url: str | None = Field(default=None, max_length=512)


class TestSandboxProviderResponse(BaseModel):
    provider: SandboxProviderType
    ok: bool
    message: str


class OrganizationSettingsResponse(BaseModel):
    id: str
    settings: dict


class OrganizationUsageResponse(BaseModel):
    billing_month: str
    total_tokens: int
    total_cost_cents: int
    max_monthly_org_cost_cents: int
    remaining_cents: int
    max_task_cost_cents: int = 500
    budget_source: str = "guardrail_default"
    active_provider: str | None = None
    active_model: str | None = None
    is_free_tier: bool = False
    provider_key_limit_usd: float | None = None
    provider_key_usage_usd: float | None = None
    provider_key_remaining_usd: float | None = None
    provider_account_credits_usd: float | None = None
    provider_account_remaining_usd: float | None = None


def _client_ip(request: Request) -> str | None:
    forwarded = request.headers.get("x-forwarded-for")
    if forwarded:
        return forwarded.split(",")[0].strip()
    return request.client.host if request.client else None


@router.get("")
async def list_my_organizations(
    caller: Annotated[AuthUserContext, Depends(get_current_user)],
    db: Annotated[AsyncSession, Depends(get_db)],
):
    """List active organizations the authenticated user belongs to."""
    memberships = SqlAlchemyOrganizationMembershipRepository(db)
    rows = await memberships.list_user_orgs(caller.user_id)
    return {
        "organizations": [
            org_to_summary(org, mem.role)  # type: ignore[arg-type]
            for org, mem in rows
        ]
    }


@router.post("", response_model=OrganizationActionResponse, status_code=201)
async def create_organization(
    payload: CreateOrganizationRequest,
    request: Request,
    caller: Annotated[AuthUserContext, Depends(get_current_user)],
    db: Annotated[AsyncSession, Depends(get_db)],
):
    """Create an organization, add caller as org:admin, and update active session."""
    service = AuthService(db, auth_store=get_redis_auth_store())
    try:
        org_dto, access_token, expires_at = await service.create_organization_for_user(
            user_id=caller.user_id,
            session_id=caller.session_id,
            name=payload.name,
            slug=payload.slug,
            ip_address=_client_ip(request),
        )
    except ValidationError as exc:
        raise api_error(422, "validation_error", exc.message) from exc
    except ConflictError as exc:
        raise api_error(409, "org_slug_conflict", exc.message) from exc
    await db.commit()
    return OrganizationActionResponse(
        organization=org_dto,
        access_token=access_token,
        expires_at=expires_at,
    )


@router.post("/switch")
async def switch_organization(
    payload: SwitchOrganizationRequest,
    caller: Annotated[AuthUserContext, Depends(get_current_user)],
    db: Annotated[AsyncSession, Depends(get_db)],
):
    """Switch active organization on the caller's session and mint a refreshed JWT."""
    service = AuthService(db, auth_store=get_redis_auth_store())
    try:
        org_dto, access_token, expires_at = await service.switch_organization_for_user(
            user_id=caller.user_id,
            session_id=caller.session_id,
            org_id=payload.org_id,
        )
    except AuthorizationError as exc:
        raise api_error(403, exc.code, exc.message) from exc
    await db.commit()
    return {
        "organization": org_dto,
        "role": org_dto.role,
        "access_token": access_token,
        "expires_at": expires_at,
    }


@router.get("/current")
async def get_current_organization(
    caller: Annotated[AuthUserContext, Depends(get_current_user)],
    db: Annotated[AsyncSession, Depends(get_db)],
):
    """Return active organization details and caller role."""
    memberships = SqlAlchemyOrganizationMembershipRepository(db)
    if not caller.org_id:
        raise api_error(403, "org_missing", "Active organization claim is required")
    resolved = await memberships.get_active_org_and_membership(
        caller.org_id, caller.user_id
    )
    if not resolved:
        raise api_error(
            403, "org_inactive", "Organization is inactive or membership was removed"
        )
    org, mem = resolved
    return {
        "organization": org_to_summary(org, mem.role)  # type: ignore[arg-type]
    }


async def _resolve_target_org_membership(
    org_id: uuid.UUID,
    caller: AuthUserContext,
    db: AsyncSession,
    *,
    require_admin: bool = False,
) -> tuple[Organization, str]:
    memberships = SqlAlchemyOrganizationMembershipRepository(db)
    resolved = await memberships.get_active_org_and_membership(org_id, caller.user_id)
    if not resolved:
        raise forbidden_error(
            "org_inactive",
            "Organization is inactive or membership has been removed",
        )
    org, mem = resolved
    if require_admin and mem.role != "org:admin":
        raise forbidden_error(
            "org_admin_required",
            "Organization admin role (org:admin) is required",
        )
    return org, mem.role


async def _update_org_impl(
    *,
    org: Organization,
    payload: UpdateOrganizationRequest,
    caller: AuthUserContext,
    request: Request,
    db: AsyncSession,
) -> dict[str, Any]:
    org_repo = SqlAlchemyOrganizationRepository(db)
    try:
        updated = await org_repo.update_org(
            org.id,
            name=payload.name.strip() if payload.name else None,
            slug=payload.slug,
        )
    except ConflictError as exc:
        raise api_error(409, "org_slug_conflict", exc.message) from exc

    await SqlAlchemyAuditLogRepository(db).record_event(
        org_id=org.id,
        actor_type="user",
        actor_id=caller.user_id_str,
        action="organization.updated",
        target_type="organization",
        target_id=org.id,
        payload_before={"name": org.name, "slug": org.slug},
        payload_after={"name": updated.name, "slug": updated.slug},
        ip_address=_client_ip(request),
    )
    await db.commit()
    return {"organization": org_to_summary(updated, "org:admin")}


async def _delete_org_impl(
    *,
    org: Organization,
    caller: AuthUserContext,
    request: Request,
    db: AsyncSession,
) -> dict[str, Any]:
    org_repo = SqlAlchemyOrganizationRepository(db)
    if await org_repo.has_active_tasks(org.id):
        raise api_error(
            409,
            "org_has_active_tasks",
            "Cannot delete organization while tasks are queued, running, "
            "or awaiting input",
        )

    await org_repo.soft_delete(org.id)
    users_repo = SqlAlchemyUserRepository(db)
    await users_repo.clear_active_org_for_org(org.id)

    await SqlAlchemyAuditLogRepository(db).record_event(
        org_id=org.id,
        actor_type="user",
        actor_id=caller.user_id_str,
        action="organization.deleted",
        target_type="organization",
        target_id=org.id,
        payload_before={"name": org.name, "slug": org.slug},
        ip_address=_client_ip(request),
    )

    resp: dict[str, Any] = {
        "status": "deleted",
        "deleted_org_id": str(org.id),
    }

    if caller.org_id == org.id:
        memberships = SqlAlchemyOrganizationMembershipRepository(db)
        remaining_orgs = await memberships.list_user_orgs(caller.user_id)
        next_org_summary: OrganizationSummaryDto | None = None
        if remaining_orgs:
            next_org, next_mem = remaining_orgs[0]
            await users_repo.update_session_active_org(caller.session_id, next_org.id)
            next_org_summary = org_to_summary(next_org, next_mem.role)  # type: ignore[arg-type]

        user = await users_repo.get_by_id(caller.user_id)
        access_token, expires_at = mint_access_jwt(
            user_id=user.id,
            session_id=caller.session_id,
            email=user.email,
            username=user.username,
            org_id=next_org_summary.id if next_org_summary else None,
            org_role=next_org_summary.role if next_org_summary else None,
        )
        resp["access_token"] = access_token
        resp["expires_at"] = expires_at
        resp["active_org"] = next_org_summary

    await db.commit()
    return resp


async def _leave_org_impl(
    *,
    org: Organization,
    caller: AuthUserContext,
    target_user_id: uuid.UUID,
    is_self: bool,
    request: Request,
    db: AsyncSession,
) -> dict[str, Any]:
    memberships = SqlAlchemyOrganizationMembershipRepository(db)
    users_repo = SqlAlchemyUserRepository(db)
    try:
        await memberships.remove_member_with_admin_guard(
            org_id=org.id, target_user_id=target_user_id
        )
    except ConflictError as exc:
        raise api_error(409, "last_admin_required", exc.message) from exc
    except NotFoundError as exc:
        raise api_error(404, "member_not_found", exc.message) from exc

    await users_repo.clear_active_org_for_user(target_user_id, org.id)
    await SqlAlchemyAuditLogRepository(db).record_event(
        org_id=org.id,
        actor_type="user",
        actor_id=caller.user_id_str,
        action="organization.member_left" if is_self else "organization.member_removed",
        target_type="user",
        target_id=target_user_id,
        ip_address=_client_ip(request),
    )

    access_token: str | None = None
    expires_at = None
    if is_self and caller.org_id == org.id:
        remaining = await memberships.list_user_orgs(caller.user_id)
        next_org_id: uuid.UUID | None = None
        next_role: str | None = None
        if remaining:
            next_org_id = remaining[0][0].id
            next_role = remaining[0][1].role
            await users_repo.update_session_active_org(caller.session_id, next_org_id)
        user = await users_repo.get_by_id(caller.user_id)
        access_token, expires_at = mint_access_jwt(
            user_id=user.id,
            session_id=caller.session_id,
            email=user.email,
            username=user.username,
            org_id=next_org_id,
            org_role=next_role,
        )

    await db.commit()
    resp: dict[str, Any] = {"status": "removed"}
    if access_token is not None:
        resp["access_token"] = access_token
        resp["expires_at"] = expires_at
    return resp


@router.patch("/current")
async def update_current_organization(
    payload: UpdateOrganizationRequest,
    request: Request,
    auth_ctx: Annotated[
        tuple[AuthUserContext, Organization], Depends(require_org_admin)
    ],
    db: Annotated[AsyncSession, Depends(get_db)],
):
    """Rename or update slug of the active organization (org:admin only)."""
    caller, org = auth_ctx
    return await _update_org_impl(
        org=org, payload=payload, caller=caller, request=request, db=db
    )


@router.delete("/current")
async def delete_current_organization(
    request: Request,
    auth_ctx: Annotated[
        tuple[AuthUserContext, Organization], Depends(require_org_admin)
    ],
    db: Annotated[AsyncSession, Depends(get_db)],
):
    """Soft delete the active organization when no active tasks are running."""
    caller, org = auth_ctx
    return await _delete_org_impl(org=org, caller=caller, request=request, db=db)


@router.get("/members")
async def list_organization_members(
    caller: Annotated[AuthUserContext, Depends(get_current_user)],
    db: Annotated[AsyncSession, Depends(get_db)],
):
    """List active members of the current organization."""
    org = await resolve_caller_org(caller, db)
    rows = await SqlAlchemyOrganizationMembershipRepository(db).list_org_members(org.id)
    return {
        "members": [
            OrganizationMemberDto(
                user_id=user.id,
                email=user.email,
                username=user.username,
                display_name=user.display_name,
                avatar_url=user.avatar_url,
                role=mem.role,  # type: ignore[arg-type]
                joined_at=mem.created_at,
            )
            for mem, user in rows
        ]
    }


@router.patch("/members/{user_id}")
async def update_organization_member_role(
    user_id: uuid.UUID,
    payload: UpdateMemberRoleRequest,
    request: Request,
    auth_ctx: Annotated[
        tuple[AuthUserContext, Organization], Depends(require_org_admin)
    ],
    db: Annotated[AsyncSession, Depends(get_db)],
):
    """Update a member's organization role with last-admin protection."""
    caller, org = auth_ctx
    memberships = SqlAlchemyOrganizationMembershipRepository(db)
    try:
        updated = await memberships.update_member_role_with_admin_guard(
            org_id=org.id, target_user_id=user_id, new_role=payload.role
        )
    except ConflictError as exc:
        raise api_error(409, "last_admin_required", exc.message) from exc
    except NotFoundError as exc:
        raise api_error(404, "member_not_found", exc.message) from exc

    await SqlAlchemyAuditLogRepository(db).record_event(
        org_id=org.id,
        actor_type="user",
        actor_id=caller.user_id_str,
        action="organization.member_role_updated",
        target_type="user",
        target_id=user_id,
        payload_after={"role": updated.role},
        ip_address=_client_ip(request),
    )
    await db.commit()
    return {
        "user_id": str(updated.user_id),
        "org_id": str(updated.org_id),
        "role": updated.role,
    }


@router.delete("/members/{user_id}")
async def remove_or_leave_organization_member(
    user_id: str,
    request: Request,
    caller: Annotated[AuthUserContext, Depends(get_current_user)],
    db: Annotated[AsyncSession, Depends(get_db)],
):
    """Remove a member (org:admin) or leave voluntarily (user_id='self')."""
    is_self = user_id == "self"
    if is_self:
        org = await resolve_caller_org(caller, db)
        target_user_id = caller.user_id
    else:
        _caller, org = await require_org_admin(caller, db)
        try:
            target_user_id = uuid.UUID(user_id)
        except ValueError as exc:
            raise api_error(422, "invalid_user_id", "Invalid member user_id") from exc
        if target_user_id == caller.user_id:
            is_self = True

    return await _leave_org_impl(
        org=org,
        caller=caller,
        target_user_id=target_user_id,
        is_self=is_self,
        request=request,
        db=db,
    )


@router.get("/invitations")
async def list_organization_invitations(
    auth_ctx: Annotated[
        tuple[AuthUserContext, Organization], Depends(require_org_admin)
    ],
    db: Annotated[AsyncSession, Depends(get_db)],
):
    """List pending organization invitations (org:admin only)."""
    _caller, org = auth_ctx
    rows = await SqlAlchemyOrganizationMembershipRepository(
        db
    ).list_pending_invitations(org.id)
    return {
        "invitations": [
            OrganizationInvitationDto(
                id=inv.id,
                org_id=inv.org_id,
                email=inv.email,
                role=inv.role,  # type: ignore[arg-type]
                expires_at=inv.expires_at,
                accepted_at=inv.accepted_at,
                revoked_at=inv.revoked_at,
                created_at=inv.created_at,
            )
            for inv in rows
        ]
    }


@router.post("/invitations", status_code=201)
async def create_organization_invitation(
    payload: CreateInvitationRequest,
    request: Request,
    auth_ctx: Annotated[
        tuple[AuthUserContext, Organization], Depends(require_org_admin)
    ],
    db: Annotated[AsyncSession, Depends(get_db)],
):
    """Create a 7-day invitation link and optionally email it (org:admin only)."""
    caller, org = auth_ctx
    service = AuthService(db, auth_store=get_redis_auth_store())
    try:
        inv, invite_url, email_sent = await service.create_invitation(
            org=org,
            invited_by_user_id=caller.user_id,
            email=payload.email,
            role=payload.role,
            send_email=payload.send_email,
            ip_address=_client_ip(request),
        )
    except ConflictError as exc:
        raise api_error(409, "invitation_conflict", exc.message) from exc

    await db.commit()
    return {
        "invitation": OrganizationInvitationDto(
            id=inv.id,
            org_id=inv.org_id,
            email=inv.email,
            role=inv.role,  # type: ignore[arg-type]
            expires_at=inv.expires_at,
            accepted_at=inv.accepted_at,
            revoked_at=inv.revoked_at,
            created_at=inv.created_at,
        ),
        "invite_url": invite_url,
        "email_sent": email_sent,
    }


@router.delete("/invitations/{invitation_id}")
async def revoke_organization_invitation(
    invitation_id: uuid.UUID,
    request: Request,
    auth_ctx: Annotated[
        tuple[AuthUserContext, Organization], Depends(require_org_admin)
    ],
    db: Annotated[AsyncSession, Depends(get_db)],
):
    """Revoke a pending invitation (org:admin only)."""
    caller, org = auth_ctx
    revoked = await SqlAlchemyOrganizationMembershipRepository(db).revoke_invitation(
        org.id, invitation_id
    )
    if not revoked:
        raise api_error(404, "invitation_not_found", "Pending invitation not found")
    await SqlAlchemyAuditLogRepository(db).record_event(
        org_id=org.id,
        actor_type="user",
        actor_id=caller.user_id_str,
        action="organization.invitation_revoked",
        target_type="organization_invitation",
        target_id=invitation_id,
        ip_address=_client_ip(request),
    )
    await db.commit()
    return {"status": "revoked"}


@router.get("/guardrails", response_model=GuardrailPolicy)
async def get_organization_guardrails(
    caller: Annotated[AuthUserContext, Depends(get_current_user)],
    db: Annotated[AsyncSession, Depends(get_db)],
):
    """Read effective organization guardrail and budget defaults (any org member)."""
    org = await resolve_caller_org(caller, db)
    effective = PolicyEvaluator.merge_policy(org.settings, None)
    return GuardrailPolicy(**effective.to_dict())


def _has_meaningful_budget_snapshot(snapshot: dict[str, Any] | None) -> bool:
    if not isinstance(snapshot, dict):
        return False
    return bool(
        snapshot.get("is_free_tier")
        or any(
            isinstance(snapshot.get(k), int | float)
            and not isinstance(snapshot.get(k), bool)
            for k in (
                "key_limit_usd",
                "key_remaining_usd",
                "account_credits_usd",
                "detected_budget_usd",
                "effective_budget_limit_usd",
            )
        )
    )


def _cached_provider_budget_dict(
    org: Organization, provider: str
) -> dict[str, Any] | None:
    raw = org.settings.get("provider_budgets")
    if not isinstance(raw, dict):
        return None
    entry = raw.get(provider)
    return dict(entry) if isinstance(entry, dict) else None


async def _sync_provider_budget_snapshot(
    db: AsyncSession,
    org: Organization,
    *,
    provider: AIProvider,
    api_key: str | None = None,
    pre_fetched: dict[str, Any] | None = None,
    commit: bool = False,
) -> tuple[Organization, dict[str, Any] | None]:
    """Fetch live OpenRouter key/account budget and persist snapshot in org.settings."""
    snapshot: dict[str, Any] | None = (
        dict(pre_fetched) if isinstance(pre_fetched, dict) else None
    )
    if snapshot is None and provider == "openrouter":
        resolved_key = api_key
        if not resolved_key:
            cred_repo = SqlAlchemyCredentialRepository(db)
            resolved_key = await resolve_provider_api_key(cred_repo, org, provider)
        if resolved_key:
            try:
                budget_obj = await LLMChatClient().fetch_key_budget(
                    provider=provider, api_key=resolved_key
                )
                if budget_obj is not None:
                    candidate = budget_obj.to_dict()
                    if _has_meaningful_budget_snapshot(candidate):
                        snapshot = candidate
            except Exception:
                snapshot = None

    if not _has_meaningful_budget_snapshot(snapshot):
        return org, _cached_provider_budget_dict(org, provider)

    assert snapshot is not None
    existing_budgets = org.settings.get("provider_budgets")
    next_budgets = dict(existing_budgets) if isinstance(existing_budgets, dict) else {}
    if next_budgets.get(provider) == snapshot:
        return org, snapshot

    next_budgets[provider] = snapshot
    next_settings = {**org.settings, "provider_budgets": next_budgets}
    updated_org = await SqlAlchemyOrganizationRepository(db).update_settings(
        org.id, next_settings
    )
    if commit:
        await db.commit()
    return updated_org, snapshot


@router.get("/usage", response_model=OrganizationUsageResponse)
async def get_organization_usage(
    caller: Annotated[AuthUserContext, Depends(get_current_user)],
    db: Annotated[AsyncSession, Depends(get_db)],
    month: Annotated[str | None, Query()] = None,
):
    """Read organization monthly token and integer-cent spend vs real key/org cap."""
    org = await resolve_caller_org(caller, db)
    billing_month = month or UsageTracker.current_billing_month()
    if not _MONTH_RE.fullmatch(billing_month):
        raise HTTPException(
            status_code=422,
            detail="Invalid month format; expected YYYY-MM",
        )

    cred_repo = SqlAlchemyCredentialRepository(db)
    active_provider, active_model, statuses = await build_provider_statuses(
        cred_repo, org
    )
    active_status = next((s for s in statuses if s.provider == active_provider), None)
    budget_snapshot: dict[str, Any] | None = None
    if active_status and (active_status.configured or active_status.has_env_fallback):
        org, budget_snapshot = await _sync_provider_budget_snapshot(
            db, org, provider=active_provider, commit=True
        )
    else:
        budget_snapshot = _cached_provider_budget_dict(org, active_provider)

    usage_repo = SqlAlchemyUsageRepository(session=db)
    monthly = await usage_repo.get_org_monthly_usage(org.id, billing_month)
    base_policy = PolicyEvaluator.merge_policy(org.settings, None)
    effective, budget_source = PolicyEvaluator.apply_provider_budget(
        base_policy, org_settings=org.settings
    )
    remaining = max(0, effective.max_monthly_org_cost_cents - monthly.total_cost_cents)
    raw_key_remaining = (
        budget_snapshot.get("detected_budget_usd") if budget_snapshot else None
    )
    if isinstance(raw_key_remaining, int | float) and not isinstance(
        raw_key_remaining, bool
    ):
        remaining = min(remaining, max(0, round(float(raw_key_remaining) * 100.0)))
    if effective.max_monthly_org_cost_cents == 0:
        remaining = 0

    def _opt_float(val: object) -> float | None:
        return (
            float(val)
            if isinstance(val, int | float) and not isinstance(val, bool)
            else None
        )

    return OrganizationUsageResponse(
        billing_month=billing_month,
        total_tokens=monthly.total_tokens,
        total_cost_cents=monthly.total_cost_cents,
        max_monthly_org_cost_cents=effective.max_monthly_org_cost_cents,
        remaining_cents=remaining,
        max_task_cost_cents=effective.max_task_cost_cents,
        budget_source=budget_source,
        active_provider=active_provider,
        active_model=active_model,
        is_free_tier=bool(budget_snapshot and budget_snapshot.get("is_free_tier")),
        provider_key_limit_usd=_opt_float(
            budget_snapshot.get("key_limit_usd") if budget_snapshot else None
        ),
        provider_key_usage_usd=_opt_float(
            budget_snapshot.get("key_usage_usd") if budget_snapshot else None
        ),
        provider_key_remaining_usd=_opt_float(
            budget_snapshot.get("key_remaining_usd") if budget_snapshot else None
        ),
        provider_account_credits_usd=_opt_float(
            budget_snapshot.get("account_credits_usd") if budget_snapshot else None
        ),
        provider_account_remaining_usd=_opt_float(
            budget_snapshot.get("account_remaining_usd") if budget_snapshot else None
        ),
    )


@router.get("/settings", response_model=OrganizationSettingsResponse)
async def get_organization_settings(
    auth_ctx: Annotated[
        tuple[AuthUserContext, Organization], Depends(require_org_admin)
    ],
):
    """Read workspace settings for the active organization (org:admin only)."""
    _caller, org = auth_ctx
    return OrganizationSettingsResponse(id=str(org.id), settings=org.settings)


@router.patch("/settings", response_model=OrganizationSettingsResponse)
async def update_organization_settings(
    payload: UpdateOrganizationSettingsRequest,
    auth_ctx: Annotated[
        tuple[AuthUserContext, Organization], Depends(require_org_admin)
    ],
    db: Annotated[AsyncSession, Depends(get_db)],
):
    """Update workspace and guardrail settings (org:admin only)."""
    caller, org = auth_ctx
    updates = payload.model_dump(exclude_none=True)
    should_clear_budget = bool(updates.pop("clear_llm_budget", False))
    clear_model_selection = (
        "llm_provider" in updates
        and "llm_model" not in updates
        and payload.llm_provider is not None
        and payload.llm_provider != org.settings.get("llm_provider")
    )
    if "llm_model" in updates and isinstance(updates["llm_model"], str):
        cleaned_model = updates["llm_model"].strip()
        if not cleaned_model:
            raise HTTPException(
                status_code=422, detail="llm_model cannot be empty or whitespace"
            )
        updates["llm_model"] = cleaned_model
        if "llm_model_is_free" not in updates:
            updates["llm_model_is_free"] = is_free_model_id(
                cleaned_model
            ) or is_cached_openrouter_free_model(cleaned_model)
    try:
        if "docker_image" in updates:
            updates["docker_image"] = validate_docker_image(updates["docker_image"])
        if "remote_sandbox_url" in updates:
            updates["remote_sandbox_url"] = validate_remote_sandbox_url(
                updates["remote_sandbox_url"]
            )
        if "e2b_template_id" in updates:
            normalized_template = validate_e2b_template_id(updates["e2b_template_id"])
            updates["e2b_template_id"] = normalized_template
    except ValidationError as exc:
        raise HTTPException(status_code=422, detail=exc.message) from exc
    clear_e2b_template = (
        "e2b_template_id" in updates and updates.get("e2b_template_id") is None
    )
    if clear_e2b_template:
        updates.pop("e2b_template_id", None)
    merged_settings: dict[str, Any] = {**org.settings, **updates}
    if clear_e2b_template:
        merged_settings.pop("e2b_template_id", None)
    if should_clear_budget:
        merged_settings.pop("llm_budget_usd", None)
    if clear_model_selection:
        merged_settings.pop("llm_model", None)
        merged_settings.pop("llm_model_is_free", None)
    elif "llm_model" in updates and "llm_model_is_free" not in updates:
        merged_settings.pop("llm_model_is_free", None)

    policy_keys = set(GuardrailPolicy.model_fields.keys())
    policy_input = {k: v for k, v in merged_settings.items() if k in policy_keys}
    try:
        validated_policy = GuardrailPolicy(**policy_input)
    except PydanticValidationError as exc:
        raise HTTPException(
            status_code=422, detail=jsonable_encoder(exc.errors())
        ) from exc

    merged_settings.update(validated_policy.model_dump())

    org_repo = SqlAlchemyOrganizationRepository(db)
    audit_repo = SqlAlchemyAuditLogRepository(db)

    updated_org = await org_repo.update_settings(org.id, merged_settings)
    await audit_repo.record_event(
        org_id=org.id,
        actor_type="user",
        actor_id=caller.user_id_str,
        action="organization.settings_updated",
        target_type="organization",
        target_id=org.id,
        payload_before=org.settings,
        payload_after=updated_org.settings,
    )
    await db.commit()
    return OrganizationSettingsResponse(
        id=str(updated_org.id),
        settings=updated_org.settings,
    )


async def _serialize_provider_statuses(
    db: AsyncSession, org: Organization
) -> ModelProvidersStatusResponse:
    cred_repo = SqlAlchemyCredentialRepository(db)
    active_provider, active_model, statuses = await build_provider_statuses(
        cred_repo, org
    )
    active_status = next((s for s in statuses if s.provider == active_provider), None)
    if active_status and (active_status.configured or active_status.has_env_fallback):
        org, _ = await _sync_provider_budget_snapshot(
            db, org, provider=active_provider, commit=True
        )

    raw_budget = org.settings.get("llm_budget_usd")
    active_budget: float | None = (
        float(raw_budget)
        if isinstance(raw_budget, int | float) and not isinstance(raw_budget, bool)
        else None
    )

    def _to_budget_model(provider_name: str) -> ProviderBudgetDetailsResponse | None:
        entry = _cached_provider_budget_dict(org, provider_name)
        if not _has_meaningful_budget_snapshot(entry):
            return None
        assert entry is not None
        return ProviderBudgetDetailsResponse(
            provider=str(entry.get("provider") or provider_name),
            key_limit_usd=entry.get("key_limit_usd"),
            key_usage_usd=entry.get("key_usage_usd"),
            key_remaining_usd=entry.get("key_remaining_usd"),
            account_credits_usd=entry.get("account_credits_usd"),
            account_usage_usd=entry.get("account_usage_usd"),
            account_remaining_usd=entry.get("account_remaining_usd"),
            detected_budget_usd=entry.get("detected_budget_usd"),
            effective_budget_limit_usd=entry.get("effective_budget_limit_usd"),
            is_free_tier=bool(entry.get("is_free_tier")),
        )

    return ModelProvidersStatusResponse(
        active_provider=active_provider,
        active_model=active_model,
        active_budget_usd=active_budget,
        active_provider_budget=_to_budget_model(active_provider),
        providers=[
            ProviderKeyStatusResponse(
                provider=s.provider,
                label=s.label,
                configured=s.configured,
                has_env_fallback=s.has_env_fallback,
                key_version=s.key_version,
                updated_at=s.updated_at,
                default_model=s.default_model,
                budget=_to_budget_model(s.provider),
            )
            for s in statuses
        ],
    )


@router.get("/model-providers", response_model=ModelProvidersStatusResponse)
async def get_organization_model_providers(
    auth_ctx: Annotated[
        tuple[AuthUserContext, Organization], Depends(require_org_admin)
    ],
    db: Annotated[AsyncSession, Depends(get_db)],
):
    """List AI model provider key configuration status for the org (org:admin only)."""
    _caller, org = auth_ctx
    return await _serialize_provider_statuses(db, org)


@router.get(
    "/model-providers/{provider}/models",
    response_model=ProviderModelsResponse,
)
async def list_organization_provider_models(
    provider: AIProvider,
    auth_ctx: Annotated[
        tuple[AuthUserContext, Organization], Depends(require_org_admin)
    ],
    db: Annotated[AsyncSession, Depends(get_db)],
    budget_usd: float | None = Query(default=None, ge=0),
):
    """Fetch live available models filtered by key/workspace budget."""
    _caller, org = auth_ctx
    cred_repo = SqlAlchemyCredentialRepository(db)
    api_key = await resolve_provider_api_key(cred_repo, org, provider)
    if not api_key:
        raise HTTPException(
            status_code=404,
            detail=f"No API key configured for provider '{provider}'.",
        )
    saved_budget = org.settings.get("llm_budget_usd")
    effective_budget: float | None = (
        budget_usd
        if budget_usd is not None
        else (
            float(saved_budget)
            if isinstance(saved_budget, int | float)
            and not isinstance(saved_budget, bool)
            else None
        )
    )
    try:
        catalog = await LLMChatClient().list_models_catalog(
            provider=provider,
            api_key=api_key,
            budget_usd=effective_budget,
        )
    except ExternalServiceError as exc:
        raise HTTPException(status_code=502, detail=exc.message) from exc
    if isinstance(catalog.get("budget_details"), dict):
        org, _ = await _sync_provider_budget_snapshot(
            db,
            org,
            provider=provider,
            pre_fetched=catalog["budget_details"],
            commit=True,
        )
    return ProviderModelsResponse(
        provider=provider,
        models=[
            ProviderModelOption(
                id=str(m["id"]),
                name=str(m["name"]),
                is_free=bool(m.get("is_free", False)),
                input_cost_per_million_usd=m.get("input_cost_per_million_usd"),
                output_cost_per_million_usd=m.get("output_cost_per_million_usd"),
            )
            for m in catalog["models"]
        ],
        total_models=int(catalog.get("total_models", 0)),
        detected_budget_usd=catalog.get("detected_budget_usd"),
        applied_budget_usd=catalog.get("applied_budget_usd"),
        is_free_tier=bool(catalog.get("is_free_tier", False)),
    )


@router.put("/model-providers/{provider}", response_model=ModelProvidersStatusResponse)
async def upsert_organization_model_provider(
    provider: AIProvider,
    payload: UpsertProviderKeyRequest,
    request: Request,
    auth_ctx: Annotated[
        tuple[AuthUserContext, Organization], Depends(require_org_admin)
    ],
    db: Annotated[AsyncSession, Depends(get_db)],
):
    """Encrypt and store an API key for openai, anthropic, or openrouter."""
    caller, org = auth_ctx
    cleaned_key = payload.api_key.strip()
    if len(cleaned_key) < 8 or any(ch.isspace() for ch in cleaned_key):
        raise HTTPException(
            status_code=422,
            detail="API key must be at least 8 non-whitespace characters.",
        )

    cred_repo = SqlAlchemyCredentialRepository(db)
    meta = await cred_repo.store_secret(
        org_id=org.id,
        name=credential_name_for_provider(provider),
        credential_type=LLM_CREDENTIAL_TYPE,
        plaintext=cleaned_key,
    )

    updated_org = org
    if payload.set_active or not org.settings.get("llm_provider"):
        merged_settings: dict[str, Any] = {
            **org.settings,
            "llm_provider": provider,
        }
        if payload.model and payload.model.strip():
            merged_settings["llm_model"] = payload.model.strip()
        elif org.settings.get("llm_provider") != provider:
            merged_settings.pop("llm_model", None)
            merged_settings.pop("llm_model_is_free", None)
        updated_org = await SqlAlchemyOrganizationRepository(db).update_settings(
            org.id, merged_settings
        )

    updated_org, _ = await _sync_provider_budget_snapshot(
        db, updated_org, provider=provider, api_key=cleaned_key, commit=False
    )

    await SqlAlchemyAuditLogRepository(db).record_event(
        org_id=org.id,
        actor_type="user",
        actor_id=caller.user_id_str,
        action="model_provider_key.updated",
        target_type="credential",
        target_id=meta.id,
        payload_after={
            "provider": provider,
            "key_version": meta.key_version,
            "active_provider": updated_org.settings.get("llm_provider"),
        },
        ip_address=_client_ip(request),
    )
    await db.commit()
    return await _serialize_provider_statuses(db, updated_org)


@router.delete(
    "/model-providers/{provider}", response_model=ModelProvidersStatusResponse
)
async def delete_organization_model_provider(
    provider: AIProvider,
    request: Request,
    auth_ctx: Annotated[
        tuple[AuthUserContext, Organization], Depends(require_org_admin)
    ],
    db: Annotated[AsyncSession, Depends(get_db)],
):
    """Revoke and delete a stored AI provider API key for the org."""
    caller, org = auth_ctx
    cred_repo = SqlAlchemyCredentialRepository(db)
    creds = await cred_repo.list_by_org(org.id)
    target_name = credential_name_for_provider(provider)
    match = next(
        (c for c in creds if c.repo_id is None and c.name == target_name), None
    )
    if match is None:
        raise HTTPException(
            status_code=404,
            detail=f"No stored API key found for provider '{provider}'.",
        )

    await cred_repo.revoke_secret(org.id, match.id)

    updated_org = org
    raw_budgets = org.settings.get("provider_budgets")
    has_cached_provider_budget = (
        isinstance(raw_budgets, dict) and provider in raw_budgets
    )
    if org.settings.get("llm_provider") == provider or has_cached_provider_budget:
        new_settings = dict(org.settings)
        if has_cached_provider_budget and isinstance(raw_budgets, dict):
            next_budgets = dict(raw_budgets)
            next_budgets.pop(provider, None)
            if next_budgets:
                new_settings["provider_budgets"] = next_budgets
            else:
                new_settings.pop("provider_budgets", None)
        if org.settings.get("llm_provider") == provider:
            remaining = {
                c.name
                for c in creds
                if c.repo_id is None
                and c.id != match.id
                and c.name.startswith("llm_api_key:")
            }
            next_provider: AIProvider | None = next(
                (
                    cand
                    for cand in ("anthropic", "openai", "openrouter")
                    if credential_name_for_provider(cand) in remaining  # type: ignore[arg-type]
                ),
                None,
            )
            if next_provider is not None:
                new_settings["llm_provider"] = next_provider
                new_settings.pop("llm_model", None)
                new_settings.pop("llm_model_is_free", None)
            else:
                new_settings.pop("llm_provider", None)
                new_settings.pop("llm_model", None)
                new_settings.pop("llm_model_is_free", None)
        updated_org = await SqlAlchemyOrganizationRepository(db).update_settings(
            org.id, new_settings
        )

    await SqlAlchemyAuditLogRepository(db).record_event(
        org_id=org.id,
        actor_type="user",
        actor_id=caller.user_id_str,
        action="model_provider_key.deleted",
        target_type="credential",
        target_id=match.id,
        payload_before={"provider": provider, "key_version": match.key_version},
        ip_address=_client_ip(request),
    )
    await db.commit()
    return await _serialize_provider_statuses(db, updated_org)


async def _serialize_github_token_status(
    db: AsyncSession, org: Organization
) -> GitHubTokenStatusResponse:
    from app.core.config import settings

    creds = await SqlAlchemyCredentialRepository(db).list_by_org(org.id)
    match = next(
        (c for c in creds if c.repo_id is None and c.name == "github_pat"), None
    )
    return GitHubTokenStatusResponse(
        configured=match is not None,
        has_env_fallback=bool(
            (
                (settings.GITHUB_TOKEN or "").strip()
                and settings.github_token_allowed_for(org.id)
            )
            or (settings.GITHUB_APP_ID and settings.GITHUB_APP_PRIVATE_KEY)
        ),
        key_version=match.key_version if match else None,
        updated_at=(
            match.updated_at.isoformat() if match and match.updated_at else None
        ),
    )


@router.get("/github-token", response_model=GitHubTokenStatusResponse)
async def get_organization_github_token_status(
    auth_ctx: Annotated[
        tuple[AuthUserContext, Organization], Depends(require_org_admin)
    ],
    db: Annotated[AsyncSession, Depends(get_db)],
):
    """Return non-sensitive GitHub PAT status for the org (org:admin only)."""
    _caller, org = auth_ctx
    return await _serialize_github_token_status(db, org)


@router.put("/github-token", response_model=GitHubTokenStatusResponse)
async def upsert_organization_github_token(
    payload: UpsertGitHubTokenRequest,
    request: Request,
    auth_ctx: Annotated[
        tuple[AuthUserContext, Organization], Depends(require_org_admin)
    ],
    db: Annotated[AsyncSession, Depends(get_db)],
):
    """Encrypt and store an organization GitHub PAT for cloning/PR creation."""
    caller, org = auth_ctx
    cleaned = payload.token.strip()
    if len(cleaned) < 8 or any(ch.isspace() for ch in cleaned):
        raise HTTPException(
            status_code=422,
            detail="GitHub token must be at least 8 non-whitespace characters.",
        )

    cred_repo = SqlAlchemyCredentialRepository(db)
    meta = await cred_repo.store_secret(
        org_id=org.id,
        name="github_pat",
        credential_type="github_token",
        plaintext=cleaned,
    )
    await SqlAlchemyAuditLogRepository(db).record_event(
        org_id=org.id,
        actor_type="user",
        actor_id=caller.user_id_str,
        action="github_pat.updated",
        target_type="credential",
        target_id=meta.id,
        payload_after={"key_version": meta.key_version},
        ip_address=_client_ip(request),
    )
    await db.commit()
    return await _serialize_github_token_status(db, org)


@router.delete("/github-token", response_model=GitHubTokenStatusResponse)
async def delete_organization_github_token(
    request: Request,
    auth_ctx: Annotated[
        tuple[AuthUserContext, Organization], Depends(require_org_admin)
    ],
    db: Annotated[AsyncSession, Depends(get_db)],
):
    """Revoke and delete the organization GitHub PAT."""
    caller, org = auth_ctx
    cred_repo = SqlAlchemyCredentialRepository(db)
    creds = await cred_repo.list_by_org(org.id)
    match = next(
        (c for c in creds if c.repo_id is None and c.name == "github_pat"), None
    )
    if match is None:
        raise HTTPException(status_code=404, detail="No GitHub token configured.")
    await cred_repo.revoke_secret(org.id, match.id)
    await SqlAlchemyAuditLogRepository(db).record_event(
        org_id=org.id,
        actor_type="user",
        actor_id=caller.user_id_str,
        action="github_pat.deleted",
        target_type="credential",
        target_id=match.id,
        payload_before={"key_version": match.key_version},
        ip_address=_client_ip(request),
    )
    await db.commit()
    return await _serialize_github_token_status(db, org)


async def _serialize_sandbox_provider_statuses(
    db: AsyncSession, org: Organization
) -> SandboxProvidersStatusResponse:
    cred_repo = SqlAlchemyCredentialRepository(db)
    active_provider, statuses = await build_sandbox_provider_statuses(cred_repo, org)
    docker_status = next((s for s in statuses if s.provider == "docker"), None)
    return SandboxProvidersStatusResponse(
        active_provider=active_provider,
        docker_image=(
            docker_status.docker_image
            if docker_status and docker_status.docker_image
            else DEFAULT_DOCKER_IMAGE
        ),
        providers=[
            SandboxProviderStatusResponse(
                provider=s.provider,
                label=s.label,
                category=s.category,
                configured=s.configured,
                has_env_fallback=s.has_env_fallback,
                key_version=s.key_version,
                updated_at=s.updated_at,
                docker_image=s.docker_image,
                template_id=s.template_id,
                endpoint_url=s.endpoint_url,
            )
            for s in statuses
        ],
    )


@router.get("/sandbox-providers", response_model=SandboxProvidersStatusResponse)
async def list_organization_sandbox_providers(
    auth_ctx: Annotated[
        tuple[AuthUserContext, Organization], Depends(require_org_admin)
    ],
    db: Annotated[AsyncSession, Depends(get_db)],
):
    """List sandbox execution provider statuses and non-secret runtime config."""
    _caller, org = auth_ctx
    return await _serialize_sandbox_provider_statuses(db, org)


@router.put(
    "/sandbox-providers/{provider}", response_model=SandboxProvidersStatusResponse
)
async def upsert_organization_sandbox_provider(
    provider: SandboxProviderType,
    payload: UpsertSandboxProviderRequest,
    request: Request,
    auth_ctx: Annotated[
        tuple[AuthUserContext, Organization], Depends(require_org_admin)
    ],
    db: Annotated[AsyncSession, Depends(get_db)],
):
    """Configure a local Docker or external sandbox execution provider for the org."""
    caller, org = auth_ctx
    cred_repo = SqlAlchemyCredentialRepository(db)
    new_settings = dict(org.settings or {})
    meta_id: uuid.UUID = org.id
    key_version: int | None = None

    try:
        if provider == "docker":
            if payload.docker_image is not None:
                new_settings["docker_image"] = validate_docker_image(
                    payload.docker_image
                )
            elif not new_settings.get("docker_image"):
                new_settings["docker_image"] = DEFAULT_DOCKER_IMAGE
        elif provider == "e2b":
            if payload.template_id is not None:
                normalized_tpl = validate_e2b_template_id(payload.template_id)
                if normalized_tpl:
                    new_settings["e2b_template_id"] = normalized_tpl
                else:
                    new_settings.pop("e2b_template_id", None)
            cleaned_key = (payload.api_key or "").strip()
            if cleaned_key:
                if len(cleaned_key) < 8 or any(ch.isspace() for ch in cleaned_key):
                    raise ValidationError(
                        "E2B API key must be at least 8 non-whitespace characters."
                    )
                meta = await cred_repo.store_secret(
                    org_id=org.id,
                    name=credential_name_for_sandbox_provider("e2b")
                    or "sandbox_api_key:e2b",
                    credential_type=SANDBOX_CREDENTIAL_TYPE,
                    plaintext=cleaned_key,
                )
                meta_id = meta.id
                key_version = meta.key_version
            else:
                creds = await cred_repo.list_by_org(org.id)
                has_saved = any(
                    c.repo_id is None and c.name == "sandbox_api_key:e2b" for c in creds
                )
                if not has_saved and not env_fallback_for_sandbox_provider("e2b"):
                    raise ValidationError(
                        "Enter an E2B API key before enabling E2B Firecracker."
                    )
        else:
            raw_url = (
                payload.endpoint_url
                if payload.endpoint_url is not None
                else str(new_settings.get("remote_sandbox_url") or "")
            )
            new_settings["remote_sandbox_url"] = validate_remote_sandbox_url(raw_url)
            cleaned_token = (payload.api_key or "").strip()
            if cleaned_token:
                if len(cleaned_token) < 8 or any(ch.isspace() for ch in cleaned_token):
                    raise ValidationError(
                        "Bearer token must be at least 8 non-whitespace characters."
                    )
                meta = await cred_repo.store_secret(
                    org_id=org.id,
                    name=credential_name_for_sandbox_provider("remote_http")
                    or "sandbox_api_key:remote_http",
                    credential_type=SANDBOX_CREDENTIAL_TYPE,
                    plaintext=cleaned_token,
                )
                meta_id = meta.id
                key_version = meta.key_version
            else:
                creds = await cred_repo.list_by_org(org.id)
                has_saved = any(
                    c.repo_id is None and c.name == "sandbox_api_key:remote_http"
                    for c in creds
                )
                if not has_saved:
                    raise ValidationError(
                        "Enter a Bearer token before enabling "
                        "Custom Remote HTTP Sandbox."
                    )
    except ValidationError as exc:
        raise HTTPException(status_code=422, detail=exc.message) from exc

    if payload.set_active or not new_settings.get("sandbox_provider"):
        new_settings["sandbox_provider"] = provider

    updated_org = await SqlAlchemyOrganizationRepository(db).update_settings(
        org.id, new_settings
    )
    await SqlAlchemyAuditLogRepository(db).record_event(
        org_id=org.id,
        actor_type="user",
        actor_id=caller.user_id_str,
        action="sandbox_provider.updated",
        target_type="organization" if provider == "docker" else "credential",
        target_id=meta_id,
        payload_after={
            "provider": provider,
            "key_version": key_version,
            "active_provider": updated_org.settings.get("sandbox_provider"),
        },
        ip_address=_client_ip(request),
    )
    await db.commit()
    return await _serialize_sandbox_provider_statuses(db, updated_org)


@router.delete(
    "/sandbox-providers/{provider}", response_model=SandboxProvidersStatusResponse
)
async def delete_organization_sandbox_provider(
    provider: SandboxProviderType,
    request: Request,
    auth_ctx: Annotated[
        tuple[AuthUserContext, Organization], Depends(require_org_admin)
    ],
    db: Annotated[AsyncSession, Depends(get_db)],
):
    """Revoke stored credentials for an external sandbox execution provider."""
    caller, org = auth_ctx
    cred_name = credential_name_for_sandbox_provider(provider)
    if cred_name is None:
        raise HTTPException(
            status_code=422,
            detail="Local Docker does not store a remote credential to revoke.",
        )

    cred_repo = SqlAlchemyCredentialRepository(db)
    creds = await cred_repo.list_by_org(org.id)
    match = next((c for c in creds if c.repo_id is None and c.name == cred_name), None)
    if match is None:
        raise HTTPException(
            status_code=404,
            detail=f"No stored credential found for sandbox provider '{provider}'.",
        )

    await cred_repo.revoke_secret(org.id, match.id)
    updated_org = org
    if org.settings.get("sandbox_provider") == provider:
        new_settings = dict(org.settings)
        new_settings["sandbox_provider"] = "docker"
        updated_org = await SqlAlchemyOrganizationRepository(db).update_settings(
            org.id, new_settings
        )

    await SqlAlchemyAuditLogRepository(db).record_event(
        org_id=org.id,
        actor_type="user",
        actor_id=caller.user_id_str,
        action="sandbox_provider.deleted",
        target_type="credential",
        target_id=match.id,
        payload_before={"provider": provider, "key_version": match.key_version},
        ip_address=_client_ip(request),
    )
    await db.commit()
    return await _serialize_sandbox_provider_statuses(db, updated_org)


@router.post("/sandbox-providers/test", response_model=TestSandboxProviderResponse)
async def test_organization_sandbox_provider(
    payload: TestSandboxProviderRequest,
    auth_ctx: Annotated[
        tuple[AuthUserContext, Organization], Depends(require_org_admin)
    ],
    db: Annotated[AsyncSession, Depends(get_db)],
):
    """Run a live health check for Local Docker, E2B, or Custom Remote HTTP."""
    _caller, org = auth_ctx
    cred_repo = SqlAlchemyCredentialRepository(db)
    resolved = await resolve_org_sandbox_config(cred_repo, org)

    if payload.provider == "docker":
        try:
            image = (
                validate_docker_image(payload.docker_image)
                if payload.docker_image is not None
                else resolved.docker_image
            )
        except ValidationError as exc:
            raise HTTPException(status_code=422, detail=exc.message) from exc
        ok, message = await check_docker_daemon(image=image)
        return TestSandboxProviderResponse(provider="docker", ok=ok, message=message)

    if payload.provider == "e2b":
        candidate_key = (payload.api_key or "").strip() or None
        if not candidate_key:
            try:
                candidate_key = await cred_repo.retrieve_secret(
                    org.id, "sandbox_api_key:e2b"
                )
            except NotFoundError:
                candidate_key = env_fallback_for_sandbox_provider("e2b")
        try:
            tpl = (
                validate_e2b_template_id(payload.template_id)
                if payload.template_id is not None
                else resolved.e2b_template_id
            )
        except ValidationError as exc:
            raise HTTPException(status_code=422, detail=exc.message) from exc
        ok, message = await check_e2b_connection(candidate_key, template_id=tpl)
        return TestSandboxProviderResponse(provider="e2b", ok=ok, message=message)

    raw_url = (
        payload.endpoint_url
        if payload.endpoint_url is not None
        else resolved.remote_endpoint_url
    )
    try:
        endpoint = validate_remote_sandbox_url(raw_url)
    except ValidationError as exc:
        return TestSandboxProviderResponse(
            provider="remote_http", ok=False, message=exc.message
        )

    candidate_token = (payload.api_key or "").strip() or None
    if not candidate_token:
        try:
            candidate_token = await cred_repo.retrieve_secret(
                org.id, "sandbox_api_key:remote_http"
            )
        except NotFoundError:
            candidate_token = None
    ok, message = await check_remote_http_sandbox(endpoint, candidate_token)
    return TestSandboxProviderResponse(provider="remote_http", ok=ok, message=message)


def _to_rule_response(rule) -> ReviewRuleResponse:
    return ReviewRuleResponse(
        id=rule.id,
        org_id=rule.org_id,
        repo_id=rule.repo_id,
        title=rule.title,
        instruction=rule.instruction,
        severity=rule.severity,
        category=rule.category,
        path_globs=rule.path_globs,
        is_enabled=rule.is_enabled,
        created_by=rule.created_by,
        created_at=rule.created_at,
        updated_at=rule.updated_at,
    )


@router.get("/review-rules")
async def list_organization_review_rules(
    caller: Annotated[AuthUserContext, Depends(get_current_user)],
    db: Annotated[AsyncSession, Depends(get_db)],
    limit: Annotated[int, Query(ge=1, le=100)] = 50,
    offset: Annotated[int, Query(ge=0)] = 0,
):
    """List active organization default review rules (any org member)."""
    org = await resolve_caller_org(caller, db)
    use_case = ReviewRulesUseCase(
        rules_repo=SqlAlchemyReviewRulesRepository(db),
        repository_repo=SqlAlchemyRepositoryRepository(db),
        audit_log_repo=SqlAlchemyAuditLogRepository(db),
    )
    page = (offset // limit) + 1
    rules, total = await use_case.list_org_rules(org.id, page=page, page_size=limit)
    return {
        "items": [_to_rule_response(r) for r in rules],
        "total": total,
        "limit": limit,
        "offset": offset,
    }


@router.post("/review-rules", response_model=ReviewRuleResponse, status_code=201)
async def create_organization_review_rule(
    payload: ReviewRuleCreateRequest,
    auth_ctx: Annotated[
        tuple[AuthUserContext, Organization], Depends(require_org_admin)
    ],
    db: Annotated[AsyncSession, Depends(get_db)],
):
    """Create an organization default review rule (org:admin only)."""
    caller, org = auth_ctx
    use_case = ReviewRulesUseCase(
        rules_repo=SqlAlchemyReviewRulesRepository(db),
        repository_repo=SqlAlchemyRepositoryRepository(db),
        audit_log_repo=SqlAlchemyAuditLogRepository(db),
    )
    try:
        created = await use_case.create_org_rule(
            org_id=org.id,
            actor_id=caller.user_id_str,
            title=payload.title,
            instruction=payload.instruction,
            severity=payload.severity,
            category=payload.category,
            path_globs=payload.path_globs,
            is_enabled=payload.is_enabled,
        )
    except ValidationError as exc:
        raise HTTPException(status_code=422, detail=exc.message) from exc

    await db.commit()
    return _to_rule_response(created)


@router.patch("/review-rules/{rule_id}", response_model=ReviewRuleResponse)
async def update_organization_review_rule(
    rule_id: uuid.UUID,
    payload: ReviewRuleUpdateRequest,
    auth_ctx: Annotated[
        tuple[AuthUserContext, Organization], Depends(require_org_admin)
    ],
    db: Annotated[AsyncSession, Depends(get_db)],
):
    """Update an organization default review rule (org:admin only)."""
    caller, org = auth_ctx
    use_case = ReviewRulesUseCase(
        rules_repo=SqlAlchemyReviewRulesRepository(db),
        repository_repo=SqlAlchemyRepositoryRepository(db),
        audit_log_repo=SqlAlchemyAuditLogRepository(db),
    )
    try:
        updated = await use_case.update_org_rule(
            org_id=org.id,
            rule_id=rule_id,
            actor_id=caller.user_id_str,
            title=payload.title,
            instruction=payload.instruction,
            severity=payload.severity,
            category=payload.category,
            path_globs=payload.path_globs,
            is_enabled=payload.is_enabled,
        )
    except NotFoundError as exc:
        raise HTTPException(status_code=404, detail=exc.message) from exc
    except ValidationError as exc:
        raise HTTPException(status_code=422, detail=exc.message) from exc

    await db.commit()
    return _to_rule_response(updated)


@router.delete("/review-rules/{rule_id}", status_code=204)
async def delete_organization_review_rule(
    rule_id: uuid.UUID,
    auth_ctx: Annotated[
        tuple[AuthUserContext, Organization], Depends(require_org_admin)
    ],
    db: Annotated[AsyncSession, Depends(get_db)],
):
    """Soft-delete an organization default review rule (org:admin only)."""
    caller, org = auth_ctx
    use_case = ReviewRulesUseCase(
        rules_repo=SqlAlchemyReviewRulesRepository(db),
        repository_repo=SqlAlchemyRepositoryRepository(db),
        audit_log_repo=SqlAlchemyAuditLogRepository(db),
    )
    try:
        await use_case.delete_org_rule(org.id, rule_id, caller.user_id_str)
    except NotFoundError as exc:
        raise HTTPException(status_code=404, detail=exc.message) from exc
    except ValidationError as exc:
        raise HTTPException(status_code=422, detail=exc.message) from exc

    await db.commit()
    return Response(status_code=204)


@router.patch("/{org_id:uuid}")
async def update_organization_by_id(
    org_id: uuid.UUID,
    payload: UpdateOrganizationRequest,
    request: Request,
    caller: Annotated[AuthUserContext, Depends(get_current_user)],
    db: Annotated[AsyncSession, Depends(get_db)],
):
    """Rename or update slug of a specific organization (org:admin of that org)."""
    org, _role = await _resolve_target_org_membership(
        org_id, caller, db, require_admin=True
    )
    return await _update_org_impl(
        org=org, payload=payload, caller=caller, request=request, db=db
    )


@router.delete("/{org_id:uuid}")
async def delete_organization_by_id(
    org_id: uuid.UUID,
    request: Request,
    caller: Annotated[AuthUserContext, Depends(get_current_user)],
    db: Annotated[AsyncSession, Depends(get_db)],
):
    """Soft delete a specific organization when no active tasks are running."""
    org, _role = await _resolve_target_org_membership(
        org_id, caller, db, require_admin=True
    )
    return await _delete_org_impl(org=org, caller=caller, request=request, db=db)


@router.delete("/{org_id:uuid}/members/self")
async def leave_organization_by_id(
    org_id: uuid.UUID,
    request: Request,
    caller: Annotated[AuthUserContext, Depends(get_current_user)],
    db: Annotated[AsyncSession, Depends(get_db)],
):
    """Leave a specific organization voluntarily with last-admin protection."""
    org, _role = await _resolve_target_org_membership(
        org_id, caller, db, require_admin=False
    )
    return await _leave_org_impl(
        org=org,
        caller=caller,
        target_user_id=caller.user_id,
        is_self=True,
        request=request,
        db=db,
    )
