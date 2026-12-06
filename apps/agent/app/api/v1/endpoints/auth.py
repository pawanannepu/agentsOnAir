"""Self-hosted authentication, session, OAuth, and user profile API endpoints."""

from __future__ import annotations

import uuid
from typing import Annotated

from fastapi import APIRouter, Depends, Header, Query, Request
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.dependencies.auth import (
    api_error,
    get_current_user,
    get_optional_user,
)
from app.application.schemas.auth import (
    AuthMeResponse,
    AuthProvidersResponse,
    AuthSessionResponse,
    ForgotPasswordRequest,
    LinkedOAuthAccountDto,
    LoginRequest,
    LogoutRequest,
    OAuthAuthorizeResponse,
    OAuthCallbackRequest,
    OrganizationSummaryDto,
    RefreshRequest,
    RefreshResponse,
    RegisterRequest,
    ResetPasswordRequest,
    UpdateMeRequest,
    UserSessionDto,
    VerifyEmailRequest,
)
from app.application.services.auth_service import (
    AuthService,
    org_to_summary,
    user_to_summary,
)
from app.core.auth import (
    AuthUserContext,
    hash_password,
    mint_access_jwt,
    verify_internal_auth_secret,
    verify_password,
)
from app.core.config import settings
from app.domain.exceptions import (
    AuthenticationError,
    AuthorizationError,
    ConfigurationError,
    ConflictError,
    ExternalServiceError,
    NotFoundError,
    RateLimitError,
    ValidationError,
)
from app.infrastructure.auth.oauth_providers import (
    OAuthProviderGateway,
    is_provider_configured,
)
from app.infrastructure.auth.redis_auth_store import get_redis_auth_store
from app.infrastructure.db.repositories.audit_log_repository import (
    SqlAlchemyAuditLogRepository,
)
from app.infrastructure.db.repositories.organization_membership_repository import (
    SqlAlchemyOrganizationMembershipRepository,
)
from app.infrastructure.db.repositories.user_repository import SqlAlchemyUserRepository
from app.infrastructure.db.session import get_db

router = APIRouter()


def _client_ip(request: Request) -> str | None:
    forwarded = request.headers.get("x-forwarded-for")
    if forwarded:
        return forwarded.split(",")[0].strip()
    return request.client.host if request.client else None


def _user_agent(request: Request) -> str | None:
    return request.headers.get("user-agent")


@router.get("/providers", response_model=AuthProvidersResponse)
async def get_auth_providers():
    """Return configured sign-in providers and public registration policy."""
    return AuthProvidersResponse(
        allow_signup=settings.AUTH_ALLOW_SIGNUP,
        github_enabled=is_provider_configured("github"),
        google_enabled=is_provider_configured("google"),
    )


@router.post("/register", response_model=AuthSessionResponse)
async def register(
    payload: RegisterRequest,
    request: Request,
    db: Annotated[AsyncSession, Depends(get_db)],
):
    """Register a new user with email, username, and password."""
    service = AuthService(db, auth_store=get_redis_auth_store())
    try:
        resp = await service.register(
            email=payload.email,
            username=payload.username,
            password=payload.password,
            display_name=payload.display_name,
            invite_token=payload.invite_token,
            ip_address=_client_ip(request),
            user_agent=_user_agent(request),
        )
    except RateLimitError as exc:
        raise api_error(429, "rate_limited", exc.message) from exc
    except AuthorizationError as exc:
        raise api_error(403, exc.code, exc.message) from exc
    except ConflictError as exc:
        raise api_error(409, "conflict", exc.message) from exc
    except ConfigurationError as exc:
        raise api_error(500, "auth_not_configured", exc.message) from exc
    await db.commit()
    return resp


@router.post("/login", response_model=AuthSessionResponse)
async def login(
    payload: LoginRequest,
    request: Request,
    db: Annotated[AsyncSession, Depends(get_db)],
):
    """Authenticate with email or username and password."""
    service = AuthService(db, auth_store=get_redis_auth_store())
    try:
        resp = await service.login(
            identifier=payload.identifier,
            password=payload.password,
            ip_address=_client_ip(request),
            user_agent=_user_agent(request),
        )
    except RateLimitError as exc:
        raise api_error(429, "rate_limited", exc.message) from exc
    except AuthenticationError as exc:
        raise api_error(401, "invalid_credentials", exc.message) from exc
    except ConfigurationError as exc:
        raise api_error(500, "auth_not_configured", exc.message) from exc
    await db.commit()
    return resp


@router.post("/refresh", response_model=RefreshResponse)
async def refresh(
    payload: RefreshRequest,
    db: Annotated[AsyncSession, Depends(get_db)],
):
    """Rotate refresh session (with 30s grace overlap) and mint a new access JWT."""
    service = AuthService(db, auth_store=get_redis_auth_store())
    try:
        resp = await service.refresh_session(refresh_token=payload.refresh_token)
    except AuthenticationError as exc:
        raise api_error(401, "invalid_refresh_token", exc.message) from exc
    except ConfigurationError as exc:
        raise api_error(500, "auth_not_configured", exc.message) from exc
    await db.commit()
    return resp


@router.post("/logout")
async def logout(
    payload: LogoutRequest,
    request: Request,
    db: Annotated[AsyncSession, Depends(get_db)],
    caller: Annotated[AuthUserContext | None, Depends(get_optional_user)],
):
    """Revoke current session in PostgreSQL and Redis."""
    service = AuthService(db, auth_store=get_redis_auth_store())
    await service.logout(
        refresh_token=payload.refresh_token,
        session_id=caller.session_id if caller else None,
        ip_address=_client_ip(request),
    )
    await db.commit()
    return {"status": "logged_out"}


@router.post("/verify-email")
async def verify_email(
    payload: VerifyEmailRequest,
    request: Request,
    db: Annotated[AsyncSession, Depends(get_db)],
):
    """Consume a 24-hour email verification token."""
    service = AuthService(db, auth_store=get_redis_auth_store())
    try:
        verified_at = await service.verify_email(
            raw_token=payload.token, ip_address=_client_ip(request)
        )
    except ValidationError as exc:
        raise api_error(400, "invalid_token", exc.message) from exc
    await db.commit()
    return {"status": "verified", "email_verified_at": verified_at}


@router.post("/resend-verification")
async def resend_verification(
    caller: Annotated[AuthUserContext, Depends(get_current_user)],
    db: Annotated[AsyncSession, Depends(get_db)],
):
    """Re-send email verification token subject to 5-minute cooldown."""
    service = AuthService(db, auth_store=get_redis_auth_store())
    try:
        await service.send_verification_email(user_id=caller.user_id)
    except RateLimitError as exc:
        raise api_error(429, "rate_limited", exc.message) from exc
    except ValidationError as exc:
        raise api_error(400, "already_verified", exc.message) from exc
    await db.commit()
    return {"status": "sent"}


@router.post("/forgot-password")
async def forgot_password(
    payload: ForgotPasswordRequest,
    request: Request,
    db: Annotated[AsyncSession, Depends(get_db)],
):
    """Request a 1-hour password reset email with neutral response."""
    service = AuthService(db, auth_store=get_redis_auth_store())
    try:
        await service.forgot_password(
            email=payload.email, ip_address=_client_ip(request)
        )
    except RateLimitError as exc:
        raise api_error(429, "rate_limited", exc.message) from exc
    await db.commit()
    return {"status": "accepted"}


@router.post("/reset-password")
async def reset_password(
    payload: ResetPasswordRequest,
    request: Request,
    db: Annotated[AsyncSession, Depends(get_db)],
):
    """Reset user password with single-use token and revoke all active sessions."""
    service = AuthService(db, auth_store=get_redis_auth_store())
    try:
        await service.reset_password(
            raw_token=payload.token,
            new_password=payload.new_password,
            ip_address=_client_ip(request),
        )
    except RateLimitError as exc:
        raise api_error(429, "rate_limited", exc.message) from exc
    except ValidationError as exc:
        raise api_error(400, "invalid_token", exc.message) from exc
    await db.commit()
    return {"status": "reset"}


@router.get("/oauth/{provider}/authorize", response_model=OAuthAuthorizeResponse)
async def oauth_authorize(
    provider: str,
    redirect_uri: Annotated[str, Query(min_length=1)],
    state: Annotated[str, Query(min_length=1)],
    code_challenge: Annotated[str, Query(min_length=1)],
    mode: Annotated[str, Query()] = "login",
    caller: Annotated[AuthUserContext | None, Depends(get_optional_user)] = None,
):
    """Build PKCE authorize URL for GitHub or Google."""
    if mode == "link" and not caller:
        raise api_error(401, "unauthorized", "Authentication required to link OAuth")
    gateway = OAuthProviderGateway()
    try:
        url = gateway.build_authorize_url(
            provider=provider,
            redirect_uri=redirect_uri,
            state=state,
            code_challenge=code_challenge,
        )
    except ValidationError as exc:
        raise api_error(400, "oauth_unavailable", exc.message) from exc
    return OAuthAuthorizeResponse(authorize_url=url)


@router.post("/oauth/{provider}/callback", response_model=AuthSessionResponse)
async def oauth_callback(
    provider: str,
    payload: OAuthCallbackRequest,
    request: Request,
    db: Annotated[AsyncSession, Depends(get_db)],
    x_internal_auth: Annotated[str | None, Header(alias="X-Internal-Auth")] = None,
    caller: Annotated[AuthUserContext | None, Depends(get_optional_user)] = None,
):
    """Complete OAuth PKCE callback from Next.js BFF."""
    if not verify_internal_auth_secret(x_internal_auth):
        raise api_error(401, "invalid_internal_auth", "Invalid internal BFF auth")
    if payload.mode == "link" and not caller:
        raise api_error(401, "unauthorized", "Bearer token required for link mode")

    service = AuthService(db, auth_store=get_redis_auth_store())
    try:
        resp = await service.handle_oauth_callback(
            provider=provider,
            code=payload.code,
            code_verifier=payload.code_verifier,
            redirect_uri=payload.redirect_uri,
            mode=payload.mode,
            caller_user_id=caller.user_id if caller else None,
            caller_session_id=caller.session_id if caller else None,
            invite_token=payload.invite_token,
            ip_address=_client_ip(request),
            user_agent=_user_agent(request),
        )
    except ValidationError as exc:
        raise api_error(400, "oauth_failed", exc.message) from exc
    except ExternalServiceError as exc:
        raise api_error(400, "oauth_upstream_failed", exc.message) from exc
    except AuthorizationError as exc:
        raise api_error(403, exc.code, exc.message) from exc
    except ConflictError as exc:
        raise api_error(409, exc.message, exc.message) from exc
    except AuthenticationError as exc:
        raise api_error(401, "unauthorized", exc.message) from exc
    await db.commit()
    return resp


async def _build_me_response(
    *,
    db: AsyncSession,
    caller: AuthUserContext,
    new_access_token: str | None = None,
    new_expires_at=None,
    include_security: bool = True,
) -> AuthMeResponse:
    users_repo = SqlAlchemyUserRepository(db)
    memberships_repo = SqlAlchemyOrganizationMembershipRepository(db)
    user = await users_repo.get_by_id(caller.user_id)
    user_orgs = await memberships_repo.list_user_orgs(caller.user_id)
    oauth_accounts = (
        await users_repo.list_oauth_accounts(caller.user_id) if include_security else []
    )
    sessions = (
        await users_repo.list_active_sessions(caller.user_id)
        if include_security
        else []
    )

    orgs_dto = [
        org_to_summary(org, mem.role)  # type: ignore[arg-type]
        for org, mem in user_orgs
    ]
    current_session = next((s for s in sessions if s.id == caller.session_id), None)
    active_org_id = current_session.active_org_id if current_session else caller.org_id
    active_org_dto: OrganizationSummaryDto | None = next(
        (o for o in orgs_dto if o.id == active_org_id), None
    )

    return AuthMeResponse(
        user=user_to_summary(user),
        oauth_accounts=[
            LinkedOAuthAccountDto(
                provider=acc.provider,  # type: ignore[arg-type]
                provider_email=acc.provider_email,
                created_at=acc.created_at,
            )
            for acc in oauth_accounts
        ],
        sessions=[
            UserSessionDto(
                id=s.id,
                active_org_id=s.active_org_id,
                user_agent=s.user_agent,
                ip_address=s.ip_address,
                last_seen_at=s.last_seen_at,
                created_at=s.created_at,
                is_current=(s.id == caller.session_id),
            )
            for s in sessions
        ],
        orgs=orgs_dto,
        active_org=active_org_dto,
        access_token=new_access_token,
        expires_at=new_expires_at,
    )


@router.get("/me", response_model=AuthMeResponse)
async def get_me(
    caller: Annotated[AuthUserContext, Depends(get_current_user)],
    db: Annotated[AsyncSession, Depends(get_db)],
    include_security: Annotated[bool, Query()] = True,
):
    """Return current user profile, linked OAuth accounts, active sessions, and orgs."""
    try:
        return await _build_me_response(
            db=db,
            caller=caller,
            include_security=include_security,
        )
    except NotFoundError as exc:
        raise api_error(401, "user_not_found", exc.message) from exc


@router.patch("/me", response_model=AuthMeResponse)
async def update_me(
    payload: UpdateMeRequest,
    request: Request,
    caller: Annotated[AuthUserContext, Depends(get_current_user)],
    db: Annotated[AsyncSession, Depends(get_db)],
):
    """Update display name, username, or password (revoking other sessions)."""
    users_repo = SqlAlchemyUserRepository(db)
    audits = SqlAlchemyAuditLogRepository(db)
    auth_store = get_redis_auth_store()
    user = await users_repo.get_by_id(caller.user_id)

    fields_set = payload.model_fields_set
    update_display = "display_name" in fields_set
    update_username = "username" in fields_set and payload.username is not None

    if update_display or update_username:
        try:
            user = await users_repo.update_profile(
                user.id,
                display_name=(
                    payload.display_name.strip() if payload.display_name else None
                ),
                username=payload.username,
                update_display_name=update_display,
                update_username=update_username,
            )
        except ConflictError as exc:
            raise api_error(409, "username_conflict", exc.message) from exc

    if payload.new_password is not None:
        if user.password_hash is not None:
            if not payload.current_password or not verify_password(
                payload.current_password, user.password_hash
            ):
                raise api_error(
                    400, "invalid_current_password", "Current password is incorrect"
                )
        user = await users_repo.update_password(
            user.id, hash_password(payload.new_password)
        )
        revoked_ids = await users_repo.revoke_all_user_sessions(
            user.id, exclude_session_id=caller.session_id
        )
        for sid in revoked_ids:
            await auth_store.revoke_session(sid)
        await audits.record_event(
            org_id=None,
            actor_type="user",
            actor_id=str(user.id),
            action="auth.password_updated",
            target_type="user",
            target_id=user.id,
            ip_address=_client_ip(request),
        )

    new_token: str | None = None
    new_exp = None
    if update_username:
        memberships_repo = SqlAlchemyOrganizationMembershipRepository(db)
        user_orgs = await memberships_repo.list_user_orgs(user.id)
        session = await users_repo.get_session_by_id(caller.session_id)
        active_org_id = session.active_org_id if session else caller.org_id
        org_role = next(
            (mem.role for org, mem in user_orgs if org.id == active_org_id),
            None,
        )
        new_token, new_exp = mint_access_jwt(
            user_id=user.id,
            session_id=caller.session_id,
            email=user.email,
            username=user.username,
            org_id=active_org_id if org_role else None,
            org_role=org_role,
        )

    await db.commit()
    return await _build_me_response(
        db=db,
        caller=caller,
        new_access_token=new_token,
        new_expires_at=new_exp,
    )


@router.delete("/me/oauth/{provider}")
async def unlink_oauth_provider(
    provider: str,
    request: Request,
    caller: Annotated[AuthUserContext, Depends(get_current_user)],
    db: Annotated[AsyncSession, Depends(get_db)],
):
    """Unlink GitHub or Google OAuth unless it is the user's last login method."""
    if provider not in ("github", "google"):
        raise api_error(400, "invalid_provider", f"Unsupported provider: {provider}")

    users_repo = SqlAlchemyUserRepository(db)
    user = await users_repo.get_by_id(caller.user_id)
    linked = await users_repo.list_oauth_accounts(user.id)
    if not any(acc.provider == provider for acc in linked):
        raise api_error(404, "oauth_not_linked", "Provider is not linked")
    if user.password_hash is None and len(linked) <= 1:
        raise api_error(
            400,
            "last_auth_method",
            "Set a password before unlinking your only sign in provider",
        )

    await users_repo.unlink_oauth_account(user.id, provider)
    await SqlAlchemyAuditLogRepository(db).record_event(
        org_id=None,
        actor_type="user",
        actor_id=str(user.id),
        action="auth.oauth_unlinked",
        target_type="user",
        target_id=user.id,
        payload_after={"provider": provider},
        ip_address=_client_ip(request),
    )
    await db.commit()
    return {"status": "unlinked"}


@router.delete("/me/sessions/{session_id}")
async def revoke_user_session(
    session_id: uuid.UUID,
    request: Request,
    caller: Annotated[AuthUserContext, Depends(get_current_user)],
    db: Annotated[AsyncSession, Depends(get_db)],
):
    """Revoke one of the caller's active sessions immediately."""
    users_repo = SqlAlchemyUserRepository(db)
    revoked = await users_repo.revoke_session(session_id, user_id=caller.user_id)
    if not revoked:
        raise api_error(404, "session_not_found", "Session not found")

    await get_redis_auth_store().revoke_session(session_id)
    await SqlAlchemyAuditLogRepository(db).record_event(
        org_id=None,
        actor_type="user",
        actor_id=str(caller.user_id),
        action="auth.session_revoked",
        target_type="user_session",
        target_id=session_id,
        ip_address=_client_ip(request),
    )
    await db.commit()
    return {"status": "revoked"}
