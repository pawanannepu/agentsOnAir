"""Application service orchestrating self-hosted auth, sessions, and orgs."""

from __future__ import annotations

import secrets
import uuid
from datetime import UTC, datetime, timedelta
from typing import Literal

from sqlalchemy.ext.asyncio import AsyncSession

from app.application.schemas.auth import (
    AuthSessionResponse,
    OrganizationSummaryDto,
    RefreshResponse,
    UserSummaryDto,
)
from app.core.auth import (
    EMAIL_VERIFY_TOKEN_TTL_HOURS,
    INVITATION_TOKEN_TTL_DAYS,
    PASSWORD_RESET_TOKEN_TTL_HOURS,
    REFRESH_TOKEN_TTL_DAYS,
    generate_raw_token,
    hash_password,
    hash_token,
    mint_access_jwt,
    normalize_username_seed,
    slugify_org_name,
    verify_password,
)
from app.core.config import settings
from app.domain.entities.organization import Organization
from app.domain.entities.user import User, UserSession
from app.domain.exceptions import (
    AuthenticationError,
    AuthorizationError,
    ConflictError,
    NotFoundError,
    ValidationError,
)
from app.infrastructure.auth.oauth_providers import OAuthProfile, OAuthProviderGateway
from app.infrastructure.auth.redis_auth_store import RedisAuthStore
from app.infrastructure.db.repositories.audit_log_repository import (
    SqlAlchemyAuditLogRepository,
)
from app.infrastructure.db.repositories.organization_membership_repository import (
    SqlAlchemyOrganizationMembershipRepository,
)
from app.infrastructure.db.repositories.organization_repository import (
    SqlAlchemyOrganizationRepository,
)
from app.infrastructure.db.repositories.user_repository import SqlAlchemyUserRepository
from app.infrastructure.mail.mailer import MailerGateway

NIL_UUID = uuid.UUID(int=0)


def user_to_summary(user: User) -> UserSummaryDto:
    return UserSummaryDto(
        id=user.id,
        email=user.email,
        username=user.username,
        display_name=user.display_name,
        avatar_url=user.avatar_url,
        email_verified_at=user.email_verified_at,
        has_password=user.password_hash is not None,
    )


def org_to_summary(
    org: Organization, role: Literal["org:admin", "org:member"]
) -> OrganizationSummaryDto:
    return OrganizationSummaryDto(
        id=org.id,
        name=org.name,
        slug=org.slug,
        role=role,
        created_at=org.created_at,
    )


class AuthService:
    """Coordinates user identity, sessions, OAuth, organizations, and audit logs."""

    def __init__(
        self,
        db: AsyncSession,
        *,
        auth_store: RedisAuthStore,
        mailer: MailerGateway | None = None,
        oauth_gateway: OAuthProviderGateway | None = None,
    ) -> None:
        self._db = db
        self._users = SqlAlchemyUserRepository(db)
        self._orgs = SqlAlchemyOrganizationRepository(db)
        self._memberships = SqlAlchemyOrganizationMembershipRepository(db)
        self._audits = SqlAlchemyAuditLogRepository(db)
        self._auth_store = auth_store
        self._mailer = mailer or MailerGateway()
        self._oauth = oauth_gateway or OAuthProviderGateway()

    async def _build_session_response(
        self,
        *,
        user: User,
        session: UserSession,
        raw_refresh_token: str,
    ) -> AuthSessionResponse:
        user_orgs = await self._memberships.list_user_orgs(user.id)
        orgs_dto = [
            org_to_summary(org, mem.role)  # type: ignore[arg-type]
            for org, mem in user_orgs
        ]
        active_org_dto: OrganizationSummaryDto | None = None
        if session.active_org_id:
            active_org_dto = next(
                (o for o in orgs_dto if o.id == session.active_org_id), None
            )
        if active_org_dto is None and orgs_dto:
            active_org_dto = orgs_dto[0]
            await self._users.update_session_active_org(session.id, active_org_dto.id)

        access_token, expires_at = mint_access_jwt(
            user_id=user.id,
            session_id=session.id,
            email=user.email,
            username=user.username,
            org_id=active_org_dto.id if active_org_dto else None,
            org_role=active_org_dto.role if active_org_dto else None,
        )
        return AuthSessionResponse(
            access_token=access_token,
            refresh_token=raw_refresh_token,
            expires_at=expires_at,
            user=user_to_summary(user),
            active_org=active_org_dto,
            orgs=orgs_dto,
        )

    async def _create_session_for_user(
        self,
        *,
        user: User,
        preferred_org_id: uuid.UUID | None = None,
        user_agent: str | None = None,
        ip_address: str | None = None,
    ) -> tuple[UserSession, str]:
        user_orgs = await self._memberships.list_user_orgs(user.id)
        active_org_id: uuid.UUID | None = None
        if preferred_org_id and any(o.id == preferred_org_id for o, _ in user_orgs):
            active_org_id = preferred_org_id
        elif user_orgs:
            active_org_id = user_orgs[0][0].id

        raw_refresh = generate_raw_token(32)
        session = await self._users.create_session(
            user_id=user.id,
            token_hash=hash_token(raw_refresh),
            expires_at=datetime.now(UTC) + timedelta(days=REFRESH_TOKEN_TTL_DAYS),
            active_org_id=active_org_id,
            user_agent=user_agent,
            ip_address=ip_address,
        )
        return session, raw_refresh

    async def _validate_invite_for_signup(self, invite_token: str, email: str) -> None:
        resolved = await self._memberships.get_invitation_by_token_hash(
            hash_token(invite_token)
        )
        if not resolved:
            raise AuthorizationError(
                "Invitation is invalid or organization was removed",
                code="invite_invalid",
            )
        invitation, _org = resolved
        now = datetime.now(UTC)
        if (
            invitation.accepted_at is not None
            or invitation.revoked_at is not None
            or invitation.expires_at <= now
        ):
            raise ConflictError("Invitation is expired or no longer active")
        if invitation.email.strip().lower() != email.strip().lower():
            raise AuthorizationError(
                "Email must match the invitation recipient",
                code="invite_email_mismatch",
            )

    async def _generate_unique_username(self, seed: str) -> str:
        base = normalize_username_seed(seed)
        if await self._users.get_by_username(base) is None:
            return base
        for _ in range(10):
            candidate = f"{base[:24]}_{secrets.token_hex(2)}"
            if await self._users.get_by_username(candidate) is None:
                return candidate
        return f"user_{secrets.token_hex(4)}"

    async def register(
        self,
        *,
        email: str,
        username: str,
        password: str,
        display_name: str | None = None,
        invite_token: str | None = None,
        ip_address: str | None = None,
        user_agent: str | None = None,
    ) -> AuthSessionResponse:
        await self._auth_store.check_rate_limit(
            scope="register", ip_address=ip_address, identifier=email
        )
        await self._auth_store.record_attempt(
            scope="register", ip_address=ip_address, identifier=email
        )

        if invite_token:
            await self._validate_invite_for_signup(invite_token, email)
        elif not settings.AUTH_ALLOW_SIGNUP:
            raise AuthorizationError(
                "Public sign up is disabled. Use an organization invitation link.",
                code="signup_disabled",
            )

        if await self._users.get_by_email(email) is not None:
            raise ConflictError("Email is already registered")
        if await self._users.get_by_username(username) is not None:
            raise ConflictError("Username is already taken")

        now = datetime.now(UTC)
        verified_at = now if invite_token else None
        user = await self._users.create_user(
            email=email,
            username=username,
            password_hash=hash_password(password),
            display_name=display_name.strip() if display_name else None,
            email_verified_at=verified_at,
        )

        preferred_org_id: uuid.UUID | None = None
        if invite_token:
            org, _mem = await self._memberships.accept_invitation_atomic(
                token_hash=hash_token(invite_token),
                user_id=user.id,
                user_email=user.email,
            )
            preferred_org_id = org.id
            await self._audits.record_event(
                org_id=org.id,
                actor_type="user",
                actor_id=str(user.id),
                action="organization.invitation_accepted",
                target_type="organization",
                target_id=org.id,
                ip_address=ip_address,
            )

        session, raw_refresh = await self._create_session_for_user(
            user=user,
            preferred_org_id=preferred_org_id,
            user_agent=user_agent,
            ip_address=ip_address,
        )
        await self._audits.record_event(
            org_id=None,
            actor_type="user",
            actor_id=str(user.id),
            action="auth.registered",
            target_type="user",
            target_id=user.id,
            payload_after={"email": user.email, "username": user.username},
            ip_address=ip_address,
        )

        if not invite_token and (settings.SMTP_HOST or "").strip():
            raw_verify = generate_raw_token(32)
            await self._users.create_auth_token(
                user_id=user.id,
                purpose="email_verify",
                token_hash=hash_token(raw_verify),
                expires_at=now + timedelta(hours=EMAIL_VERIFY_TOKEN_TTL_HOURS),
            )
            base_url = settings.APP_BASE_URL.rstrip("/")
            await self._mailer.send_verification_email(
                to_email=user.email,
                verify_url=f"{base_url}/verify-email?token={raw_verify}",
            )

        return await self._build_session_response(
            user=user, session=session, raw_refresh_token=raw_refresh
        )

    async def login(
        self,
        *,
        identifier: str,
        password: str,
        ip_address: str | None = None,
        user_agent: str | None = None,
    ) -> AuthSessionResponse:
        normalized_id = identifier.strip().lower()
        await self._auth_store.check_rate_limit(
            scope="login", ip_address=ip_address, identifier=normalized_id
        )

        user = await self._users.get_by_identifier(normalized_id)
        if (
            not user
            or not user.password_hash
            or not verify_password(password, user.password_hash)
        ):
            await self._auth_store.record_attempt(
                scope="login", ip_address=ip_address, identifier=normalized_id
            )
            await self._audits.record_event(
                org_id=None,
                actor_type="user",
                actor_id=str(user.id) if user else normalized_id,
                action="auth.login_failed",
                target_type="user",
                target_id=user.id if user else NIL_UUID,
                ip_address=ip_address,
            )
            await self._db.commit()
            raise AuthenticationError("Invalid email, username, or password")

        await self._auth_store.reset_identifier_limit(
            scope="login", identifier=normalized_id
        )
        session, raw_refresh = await self._create_session_for_user(
            user=user, user_agent=user_agent, ip_address=ip_address
        )
        await self._audits.record_event(
            org_id=None,
            actor_type="user",
            actor_id=str(user.id),
            action="auth.login_succeeded",
            target_type="user",
            target_id=user.id,
            ip_address=ip_address,
        )
        return await self._build_session_response(
            user=user, session=session, raw_refresh_token=raw_refresh
        )

    async def refresh_session(self, *, refresh_token: str) -> RefreshResponse:
        incoming_hash = hash_token(refresh_token)
        found = await self._users.get_session_by_refresh_token_hash(incoming_hash)
        if not found:
            raise AuthenticationError("Invalid or expired refresh session")

        session, matched_previous = found
        if await self._auth_store.is_session_revoked(session.id):
            raise AuthenticationError("Session has been revoked")

        try:
            user = await self._users.get_by_id(session.user_id)
        except NotFoundError as exc:
            raise AuthenticationError("User account is no longer active") from exc

        user_orgs = await self._memberships.list_user_orgs(user.id)
        active_org_id: uuid.UUID | None = None
        org_role: Literal["org:admin", "org:member"] | None = None

        if session.active_org_id:
            for org, mem in user_orgs:
                if org.id == session.active_org_id:
                    active_org_id = org.id
                    org_role = mem.role  # type: ignore[assignment]
                    break

        if active_org_id is None and user_orgs:
            active_org_id = user_orgs[0][0].id
            org_role = user_orgs[0][1].role  # type: ignore[assignment]

        if active_org_id != session.active_org_id:
            session = await self._users.update_session_active_org(
                session.id, active_org_id
            )

        new_raw_refresh: str | None = None
        if not matched_previous:
            new_raw_refresh = generate_raw_token(32)
            new_expires = datetime.now(UTC) + timedelta(days=REFRESH_TOKEN_TTL_DAYS)
            session = await self._users.rotate_session_token(
                session_id=session.id,
                new_token_hash=hash_token(new_raw_refresh),
                previous_token_hash=session.token_hash,
                expires_at=new_expires,
            )

        access_token, expires_at = mint_access_jwt(
            user_id=user.id,
            session_id=session.id,
            email=user.email,
            username=user.username,
            org_id=active_org_id,
            org_role=org_role,
        )
        return RefreshResponse(
            access_token=access_token,
            refresh_token=new_raw_refresh,
            expires_at=expires_at,
            active_org_id=active_org_id,
            org_role=org_role,
        )

    async def logout(
        self,
        *,
        refresh_token: str | None = None,
        session_id: uuid.UUID | None = None,
        ip_address: str | None = None,
    ) -> None:
        target_session: UserSession | None = None
        if session_id is not None:
            target_session = await self._users.revoke_session(session_id)
        elif refresh_token:
            found = await self._users.get_session_by_refresh_token_hash(
                hash_token(refresh_token)
            )
            if found:
                target_session = await self._users.revoke_session(found[0].id)

        if target_session:
            await self._auth_store.revoke_session(target_session.id)
            await self._audits.record_event(
                org_id=None,
                actor_type="user",
                actor_id=str(target_session.user_id),
                action="auth.logout",
                target_type="user",
                target_id=target_session.user_id,
                ip_address=ip_address,
            )

    async def send_verification_email(self, *, user_id: uuid.UUID) -> None:
        user = await self._users.get_by_id(user_id)
        if user.email_verified_at is not None:
            raise ValidationError("Email address is already verified")

        await self._auth_store.enforce_cooldown(
            key=f"auth_rl:resend_verify:user:{user.id}", cooldown_seconds=300
        )
        raw_token = generate_raw_token(32)
        await self._users.create_auth_token(
            user_id=user.id,
            purpose="email_verify",
            token_hash=hash_token(raw_token),
            expires_at=datetime.now(UTC)
            + timedelta(hours=EMAIL_VERIFY_TOKEN_TTL_HOURS),
        )
        verify_url = (
            f"{settings.APP_BASE_URL.rstrip('/')}/verify-email?token={raw_token}"
        )
        await self._mailer.send_verification_email(
            to_email=user.email, verify_url=verify_url
        )

    async def verify_email(
        self, *, raw_token: str, ip_address: str | None = None
    ) -> datetime:
        token_record = await self._users.consume_auth_token(
            purpose="email_verify", token_hash=hash_token(raw_token)
        )
        if not token_record:
            raise ValidationError("Invalid or expired verification token")

        verified_at = datetime.now(UTC)
        await self._users.mark_email_verified(token_record.user_id, verified_at)
        await self._audits.record_event(
            org_id=None,
            actor_type="user",
            actor_id=str(token_record.user_id),
            action="auth.email_verified",
            target_type="user",
            target_id=token_record.user_id,
            ip_address=ip_address,
        )
        return verified_at

    async def forgot_password(
        self, *, email: str, ip_address: str | None = None
    ) -> None:
        await self._auth_store.check_rate_limit(
            scope="forgot_password", ip_address=ip_address, identifier=email
        )
        await self._auth_store.record_attempt(
            scope="forgot_password", ip_address=ip_address, identifier=email
        )
        user = await self._users.get_by_email(email)
        if not user:
            return

        raw_token = generate_raw_token(32)
        await self._users.create_auth_token(
            user_id=user.id,
            purpose="password_reset",
            token_hash=hash_token(raw_token),
            expires_at=datetime.now(UTC)
            + timedelta(hours=PASSWORD_RESET_TOKEN_TTL_HOURS),
        )
        reset_url = (
            f"{settings.APP_BASE_URL.rstrip('/')}/reset-password?token={raw_token}"
        )
        await self._mailer.send_password_reset_email(
            to_email=user.email, reset_url=reset_url
        )
        await self._audits.record_event(
            org_id=None,
            actor_type="user",
            actor_id=str(user.id),
            action="auth.password_reset_requested",
            target_type="user",
            target_id=user.id,
            ip_address=ip_address,
        )

    async def reset_password(
        self,
        *,
        raw_token: str,
        new_password: str,
        ip_address: str | None = None,
    ) -> None:
        await self._auth_store.check_rate_limit(
            scope="reset_password", ip_address=ip_address
        )
        token_record = await self._users.consume_auth_token(
            purpose="password_reset", token_hash=hash_token(raw_token)
        )
        if not token_record:
            await self._auth_store.record_attempt(
                scope="reset_password", ip_address=ip_address
            )
            raise ValidationError("Invalid or expired password reset token")

        await self._users.update_password(
            token_record.user_id, hash_password(new_password)
        )
        revoked_ids = await self._users.revoke_all_user_sessions(token_record.user_id)
        for sid in revoked_ids:
            await self._auth_store.revoke_session(sid)

        await self._audits.record_event(
            org_id=None,
            actor_type="user",
            actor_id=str(token_record.user_id),
            action="auth.password_reset_completed",
            target_type="user",
            target_id=token_record.user_id,
            ip_address=ip_address,
        )

    async def handle_oauth_callback(
        self,
        *,
        provider: str,
        code: str,
        code_verifier: str,
        redirect_uri: str,
        mode: Literal["login", "link"],
        caller_user_id: uuid.UUID | None = None,
        caller_session_id: uuid.UUID | None = None,
        invite_token: str | None = None,
        ip_address: str | None = None,
        user_agent: str | None = None,
    ) -> AuthSessionResponse:
        profile: OAuthProfile = await self._oauth.exchange_code(
            provider=provider,
            code=code,
            code_verifier=code_verifier,
            redirect_uri=redirect_uri,
        )
        if not profile.email or not profile.email_verified:
            raise ConflictError("oauth_email_unverified")

        existing_oauth = await self._users.get_oauth_account(
            provider, profile.provider_user_id
        )

        if mode == "link":
            if not caller_user_id or not caller_session_id:
                raise AuthenticationError("Authenticated caller required to link OAuth")
            if existing_oauth and existing_oauth.user_id != caller_user_id:
                raise ConflictError("oauth_already_linked")

            user = await self._users.get_by_id(caller_user_id)
            if not existing_oauth:
                current_links = await self._users.list_oauth_accounts(caller_user_id)
                if any(acc.provider == provider for acc in current_links):
                    raise ConflictError("oauth_already_linked")
                await self._users.link_oauth_account(
                    user_id=caller_user_id,
                    provider=provider,
                    provider_user_id=profile.provider_user_id,
                    provider_email=profile.email,
                )
                await self._audits.record_event(
                    org_id=None,
                    actor_type="user",
                    actor_id=str(caller_user_id),
                    action="auth.oauth_linked",
                    target_type="user",
                    target_id=caller_user_id,
                    payload_after={"provider": provider},
                    ip_address=ip_address,
                )

            session = await self._users.get_session_by_id(caller_session_id)
            if not session:
                session, raw_refresh = await self._create_session_for_user(
                    user=user, user_agent=user_agent, ip_address=ip_address
                )
            else:
                raw_refresh = ""
            return await self._build_session_response(
                user=user, session=session, raw_refresh_token=raw_refresh
            )

        # mode == "login"
        preferred_org_id: uuid.UUID | None = None
        if existing_oauth:
            user = await self._users.get_by_id(existing_oauth.user_id)
        else:
            existing_user = await self._users.get_by_email(profile.email)
            if existing_user:
                if (
                    existing_user.password_hash is not None
                    and existing_user.email_verified_at is None
                ):
                    raise ConflictError("oauth_account_link_required")
                await self._users.link_oauth_account(
                    user_id=existing_user.id,
                    provider=provider,
                    provider_user_id=profile.provider_user_id,
                    provider_email=profile.email,
                )
                if existing_user.email_verified_at is None:
                    existing_user = await self._users.mark_email_verified(
                        existing_user.id, datetime.now(UTC)
                    )
                user = existing_user
            else:
                if invite_token:
                    await self._validate_invite_for_signup(invite_token, profile.email)
                elif not settings.AUTH_ALLOW_SIGNUP:
                    raise AuthorizationError(
                        "Public sign up is disabled. Use an organization "
                        "invitation link.",
                        code="signup_disabled",
                    )

                username = await self._generate_unique_username(profile.username_seed)
                user = await self._users.create_user(
                    email=profile.email,
                    username=username,
                    password_hash=None,
                    display_name=profile.display_name,
                    avatar_url=profile.avatar_url,
                    email_verified_at=datetime.now(UTC),
                )
                await self._users.link_oauth_account(
                    user_id=user.id,
                    provider=provider,
                    provider_user_id=profile.provider_user_id,
                    provider_email=profile.email,
                )
                await self._audits.record_event(
                    org_id=None,
                    actor_type="user",
                    actor_id=str(user.id),
                    action="auth.registered_oauth",
                    target_type="user",
                    target_id=user.id,
                    payload_after={"provider": provider, "email": user.email},
                    ip_address=ip_address,
                )

        if invite_token:
            org, _mem = await self._memberships.accept_invitation_atomic(
                token_hash=hash_token(invite_token),
                user_id=user.id,
                user_email=user.email,
            )
            preferred_org_id = org.id
            await self._audits.record_event(
                org_id=org.id,
                actor_type="user",
                actor_id=str(user.id),
                action="organization.invitation_accepted",
                target_type="organization",
                target_id=org.id,
                ip_address=ip_address,
            )

        session, raw_refresh = await self._create_session_for_user(
            user=user,
            preferred_org_id=preferred_org_id,
            user_agent=user_agent,
            ip_address=ip_address,
        )
        await self._audits.record_event(
            org_id=None,
            actor_type="user",
            actor_id=str(user.id),
            action="auth.oauth_login",
            target_type="user",
            target_id=user.id,
            payload_after={"provider": provider},
            ip_address=ip_address,
        )
        return await self._build_session_response(
            user=user, session=session, raw_refresh_token=raw_refresh
        )

    async def create_organization_for_user(
        self,
        *,
        user_id: uuid.UUID,
        session_id: uuid.UUID,
        name: str,
        slug: str | None = None,
        ip_address: str | None = None,
    ) -> tuple[OrganizationSummaryDto, str, datetime]:
        cleaned_name = name.strip()
        if len(cleaned_name) < 2 or len(cleaned_name) > 80:
            raise ValidationError("Organization name must be 2 to 80 characters")

        if slug:
            org = await self._orgs.create(name=cleaned_name, slug=slug)
        else:
            base_slug = slugify_org_name(cleaned_name)
            org = None
            candidate = base_slug
            for _ in range(5):
                if await self._orgs.get_by_slug(candidate) is None:
                    try:
                        org = await self._orgs.create(name=cleaned_name, slug=candidate)
                        break
                    except ConflictError:
                        pass
                candidate = f"{base_slug[:55]}-{secrets.token_hex(2)}"
            if org is None:
                org = await self._orgs.create(
                    name=cleaned_name,
                    slug=f"{base_slug[:50]}-{secrets.token_hex(4)}",
                )

        await self._memberships.add_member(
            org_id=org.id, user_id=user_id, role="org:admin"
        )
        await self._users.update_session_active_org(session_id, org.id)
        user = await self._users.get_by_id(user_id)
        access_token, expires_at = mint_access_jwt(
            user_id=user.id,
            session_id=session_id,
            email=user.email,
            username=user.username,
            org_id=org.id,
            org_role="org:admin",
        )
        await self._audits.record_event(
            org_id=org.id,
            actor_type="user",
            actor_id=str(user.id),
            action="organization.created",
            target_type="organization",
            target_id=org.id,
            payload_after={"name": org.name, "slug": org.slug},
            ip_address=ip_address,
        )
        return org_to_summary(org, "org:admin"), access_token, expires_at

    async def switch_organization_for_user(
        self,
        *,
        user_id: uuid.UUID,
        session_id: uuid.UUID,
        org_id: uuid.UUID,
    ) -> tuple[OrganizationSummaryDto, str, datetime]:
        resolved = await self._memberships.get_active_org_and_membership(
            org_id, user_id
        )
        if not resolved:
            raise AuthorizationError(
                "Organization is inactive or you are not a member",
                code="org_inactive",
            )
        org, membership = resolved
        await self._users.update_session_active_org(session_id, org.id)
        user = await self._users.get_by_id(user_id)
        role: Literal["org:admin", "org:member"] = membership.role  # type: ignore[assignment]
        access_token, expires_at = mint_access_jwt(
            user_id=user.id,
            session_id=session_id,
            email=user.email,
            username=user.username,
            org_id=org.id,
            org_role=role,
        )
        return org_to_summary(org, role), access_token, expires_at

    async def create_invitation(
        self,
        *,
        org: Organization,
        invited_by_user_id: uuid.UUID,
        email: str,
        role: Literal["org:admin", "org:member"],
        send_email: bool,
        ip_address: str | None = None,
    ):
        raw_token = generate_raw_token(32)
        expires_at = datetime.now(UTC) + timedelta(days=INVITATION_TOKEN_TTL_DAYS)
        invitation = await self._memberships.create_invitation(
            org_id=org.id,
            invited_by_user_id=invited_by_user_id,
            email=email,
            role=role,
            token_hash=hash_token(raw_token),
            expires_at=expires_at,
        )
        invite_url = f"{settings.APP_BASE_URL.rstrip('/')}/invite/{raw_token}"
        email_sent = False
        if send_email:
            email_sent = await self._mailer.send_org_invitation_email(
                to_email=invitation.email,
                org_name=org.name,
                role=role,
                invite_url=invite_url,
            )
        await self._audits.record_event(
            org_id=org.id,
            actor_type="user",
            actor_id=str(invited_by_user_id),
            action="organization.invitation_created",
            target_type="organization_invitation",
            target_id=invitation.id,
            payload_after={"email": invitation.email, "role": invitation.role},
            ip_address=ip_address,
        )
        return invitation, invite_url, email_sent
