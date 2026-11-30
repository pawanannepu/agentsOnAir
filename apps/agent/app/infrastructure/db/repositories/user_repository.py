"""SQLAlchemy user, OAuth account, session, and auth token repository."""

import uuid
from datetime import UTC, datetime, timedelta

from sqlalchemy import and_, delete, func, or_, select, update
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from app.application.ports.user_repository import UserRepository
from app.core.auth import REFRESH_ROTATION_GRACE_SECONDS
from app.domain.entities.user import AuthToken, OAuthAccount, User, UserSession
from app.domain.exceptions import ConflictError, NotFoundError
from app.infrastructure.db.base import uuid7
from app.infrastructure.db.models.auth_token import AuthTokenModel
from app.infrastructure.db.models.oauth_account import OAuthAccountModel
from app.infrastructure.db.models.user import UserModel
from app.infrastructure.db.models.user_session import UserSessionModel


def _user_to_entity(model: UserModel) -> User:
    return User(
        id=model.id,
        email=model.email,
        email_verified_at=model.email_verified_at,
        username=model.username,
        password_hash=model.password_hash,
        display_name=model.display_name,
        avatar_url=model.avatar_url,
        created_at=model.created_at,
        updated_at=model.updated_at,
        deleted_at=model.deleted_at,
    )


def _oauth_to_entity(model: OAuthAccountModel) -> OAuthAccount:
    return OAuthAccount(
        id=model.id,
        user_id=model.user_id,
        provider=model.provider,
        provider_user_id=model.provider_user_id,
        provider_email=model.provider_email,
        created_at=model.created_at,
        updated_at=model.updated_at,
    )


def _session_to_entity(model: UserSessionModel) -> UserSession:
    return UserSession(
        id=model.id,
        user_id=model.user_id,
        active_org_id=model.active_org_id,
        token_hash=model.token_hash,
        previous_token_hash=model.previous_token_hash,
        rotated_at=model.rotated_at,
        expires_at=model.expires_at,
        last_seen_at=model.last_seen_at,
        revoked_at=model.revoked_at,
        user_agent=model.user_agent,
        ip_address=model.ip_address,
        created_at=model.created_at,
        updated_at=model.updated_at,
    )


def _token_to_entity(model: AuthTokenModel) -> AuthToken:
    return AuthToken(
        id=model.id,
        user_id=model.user_id,
        purpose=model.purpose,
        token_hash=model.token_hash,
        expires_at=model.expires_at,
        used_at=model.used_at,
        created_at=model.created_at,
    )


class SqlAlchemyUserRepository(UserRepository):
    """Async SQLAlchemy adapter for User, OAuth, Session, and AuthToken persistence."""

    def __init__(self, session: AsyncSession) -> None:
        self._session = session

    async def create_user(
        self,
        *,
        email: str,
        username: str,
        password_hash: str | None = None,
        display_name: str | None = None,
        avatar_url: str | None = None,
        email_verified_at: datetime | None = None,
    ) -> User:
        model = UserModel(
            id=uuid7(),
            email=email.strip().lower(),
            username=username.strip().lower(),
            password_hash=password_hash,
            display_name=display_name,
            avatar_url=avatar_url,
            email_verified_at=email_verified_at,
        )
        self._session.add(model)
        try:
            await self._session.flush()
        except IntegrityError as exc:
            raise ConflictError("Email or username is already registered") from exc
        return _user_to_entity(model)

    async def get_by_id(self, user_id: uuid.UUID) -> User:
        stmt = select(UserModel).where(
            UserModel.id == user_id,
            UserModel.deleted_at.is_(None),
        )
        model = (await self._session.execute(stmt)).scalar_one_or_none()
        if not model:
            raise NotFoundError(f"User {user_id} not found")
        return _user_to_entity(model)

    async def get_by_email(self, email: str) -> User | None:
        normalized = email.strip().lower()
        stmt = select(UserModel).where(
            func.lower(UserModel.email) == normalized,
            UserModel.deleted_at.is_(None),
        )
        model = (await self._session.execute(stmt)).scalar_one_or_none()
        return _user_to_entity(model) if model else None

    async def get_by_username(self, username: str) -> User | None:
        normalized = username.strip().lower()
        stmt = select(UserModel).where(
            func.lower(UserModel.username) == normalized,
            UserModel.deleted_at.is_(None),
        )
        model = (await self._session.execute(stmt)).scalar_one_or_none()
        return _user_to_entity(model) if model else None

    async def get_by_identifier(self, identifier: str) -> User | None:
        normalized = identifier.strip().lower()
        stmt = select(UserModel).where(
            or_(
                func.lower(UserModel.email) == normalized,
                func.lower(UserModel.username) == normalized,
            ),
            UserModel.deleted_at.is_(None),
        )
        model = (await self._session.execute(stmt)).scalar_one_or_none()
        return _user_to_entity(model) if model else None

    async def update_profile(
        self,
        user_id: uuid.UUID,
        *,
        display_name: str | None = None,
        username: str | None = None,
        update_display_name: bool = False,
        update_username: bool = False,
    ) -> User:
        values: dict[str, object] = {"updated_at": datetime.now(UTC)}
        if update_display_name:
            values["display_name"] = display_name
        if update_username and username is not None:
            values["username"] = username.strip().lower()

        stmt = (
            update(UserModel)
            .where(UserModel.id == user_id, UserModel.deleted_at.is_(None))
            .values(**values)
            .returning(UserModel)
        )
        try:
            model = (await self._session.execute(stmt)).scalar_one_or_none()
        except IntegrityError as exc:
            raise ConflictError("Username is already taken") from exc
        if not model:
            raise NotFoundError(f"User {user_id} not found")
        await self._session.flush()
        return _user_to_entity(model)

    async def update_password(self, user_id: uuid.UUID, password_hash: str) -> User:
        stmt = (
            update(UserModel)
            .where(UserModel.id == user_id, UserModel.deleted_at.is_(None))
            .values(password_hash=password_hash, updated_at=datetime.now(UTC))
            .returning(UserModel)
        )
        model = (await self._session.execute(stmt)).scalar_one_or_none()
        if not model:
            raise NotFoundError(f"User {user_id} not found")
        await self._session.flush()
        return _user_to_entity(model)

    async def mark_email_verified(
        self, user_id: uuid.UUID, verified_at: datetime
    ) -> User:
        stmt = (
            update(UserModel)
            .where(UserModel.id == user_id, UserModel.deleted_at.is_(None))
            .values(email_verified_at=verified_at, updated_at=datetime.now(UTC))
            .returning(UserModel)
        )
        model = (await self._session.execute(stmt)).scalar_one_or_none()
        if not model:
            raise NotFoundError(f"User {user_id} not found")
        await self._session.flush()
        return _user_to_entity(model)

    async def get_oauth_account(
        self, provider: str, provider_user_id: str
    ) -> OAuthAccount | None:
        stmt = select(OAuthAccountModel).where(
            OAuthAccountModel.provider == provider,
            OAuthAccountModel.provider_user_id == provider_user_id,
        )
        model = (await self._session.execute(stmt)).scalar_one_or_none()
        return _oauth_to_entity(model) if model else None

    async def list_oauth_accounts(self, user_id: uuid.UUID) -> list[OAuthAccount]:
        stmt = (
            select(OAuthAccountModel)
            .where(OAuthAccountModel.user_id == user_id)
            .order_by(OAuthAccountModel.created_at.asc())
        )
        models = (await self._session.execute(stmt)).scalars().all()
        return [_oauth_to_entity(m) for m in models]

    async def link_oauth_account(
        self,
        *,
        user_id: uuid.UUID,
        provider: str,
        provider_user_id: str,
        provider_email: str | None = None,
    ) -> OAuthAccount:
        model = OAuthAccountModel(
            id=uuid7(),
            user_id=user_id,
            provider=provider,
            provider_user_id=provider_user_id,
            provider_email=provider_email,
        )
        self._session.add(model)
        try:
            await self._session.flush()
        except IntegrityError as exc:
            raise ConflictError("OAuth account is already linked") from exc
        return _oauth_to_entity(model)

    async def unlink_oauth_account(self, user_id: uuid.UUID, provider: str) -> bool:
        stmt = (
            delete(OAuthAccountModel)
            .where(
                OAuthAccountModel.user_id == user_id,
                OAuthAccountModel.provider == provider,
            )
            .returning(OAuthAccountModel.id)
        )
        deleted_id = (await self._session.execute(stmt)).scalar_one_or_none()
        await self._session.flush()
        return deleted_id is not None

    async def create_session(
        self,
        *,
        user_id: uuid.UUID,
        token_hash: str,
        expires_at: datetime,
        active_org_id: uuid.UUID | None = None,
        user_agent: str | None = None,
        ip_address: str | None = None,
    ) -> UserSession:
        now = datetime.now(UTC)
        model = UserSessionModel(
            id=uuid7(),
            user_id=user_id,
            active_org_id=active_org_id,
            token_hash=token_hash,
            expires_at=expires_at,
            last_seen_at=now,
            user_agent=user_agent[:512] if user_agent else None,
            ip_address=ip_address[:45] if ip_address else None,
        )
        self._session.add(model)
        await self._session.flush()
        return _session_to_entity(model)

    async def get_session_by_id(self, session_id: uuid.UUID) -> UserSession | None:
        stmt = select(UserSessionModel).where(UserSessionModel.id == session_id)
        model = (await self._session.execute(stmt)).scalar_one_or_none()
        return _session_to_entity(model) if model else None

    async def get_session_by_refresh_token_hash(
        self, token_hash: str
    ) -> tuple[UserSession, bool] | None:
        now = datetime.now(UTC)
        grace_cutoff = now - timedelta(seconds=REFRESH_ROTATION_GRACE_SECONDS)
        stmt = select(UserSessionModel).where(
            UserSessionModel.revoked_at.is_(None),
            UserSessionModel.expires_at > now,
            or_(
                UserSessionModel.token_hash == token_hash,
                and_(
                    UserSessionModel.previous_token_hash == token_hash,
                    UserSessionModel.rotated_at >= grace_cutoff,
                ),
            ),
        )
        model = (await self._session.execute(stmt)).scalar_one_or_none()
        if not model:
            return None
        matched_previous = model.token_hash != token_hash
        return _session_to_entity(model), matched_previous

    async def rotate_session_token(
        self,
        *,
        session_id: uuid.UUID,
        new_token_hash: str,
        previous_token_hash: str,
        expires_at: datetime,
    ) -> UserSession:
        now = datetime.now(UTC)
        stmt = (
            update(UserSessionModel)
            .where(
                UserSessionModel.id == session_id,
                UserSessionModel.revoked_at.is_(None),
            )
            .values(
                token_hash=new_token_hash,
                previous_token_hash=previous_token_hash,
                rotated_at=now,
                expires_at=expires_at,
                last_seen_at=now,
                updated_at=now,
            )
            .returning(UserSessionModel)
        )
        model = (await self._session.execute(stmt)).scalar_one_or_none()
        if not model:
            raise NotFoundError(f"Session {session_id} not found or revoked")
        await self._session.flush()
        return _session_to_entity(model)

    async def update_session_active_org(
        self, session_id: uuid.UUID, active_org_id: uuid.UUID | None
    ) -> UserSession:
        now = datetime.now(UTC)
        stmt = (
            update(UserSessionModel)
            .where(
                UserSessionModel.id == session_id,
                UserSessionModel.revoked_at.is_(None),
            )
            .values(
                active_org_id=active_org_id,
                last_seen_at=now,
                updated_at=now,
            )
            .returning(UserSessionModel)
        )
        model = (await self._session.execute(stmt)).scalar_one_or_none()
        if not model:
            raise NotFoundError(f"Session {session_id} not found or revoked")
        await self._session.flush()
        return _session_to_entity(model)

    async def clear_active_org_for_user(
        self, user_id: uuid.UUID, org_id: uuid.UUID
    ) -> None:
        stmt = (
            update(UserSessionModel)
            .where(
                UserSessionModel.user_id == user_id,
                UserSessionModel.active_org_id == org_id,
                UserSessionModel.revoked_at.is_(None),
            )
            .values(active_org_id=None, updated_at=datetime.now(UTC))
        )
        await self._session.execute(stmt)
        await self._session.flush()

    async def clear_active_org_for_org(self, org_id: uuid.UUID) -> None:
        stmt = (
            update(UserSessionModel)
            .where(
                UserSessionModel.active_org_id == org_id,
                UserSessionModel.revoked_at.is_(None),
            )
            .values(active_org_id=None, updated_at=datetime.now(UTC))
        )
        await self._session.execute(stmt)
        await self._session.flush()

    async def list_active_sessions(self, user_id: uuid.UUID) -> list[UserSession]:
        now = datetime.now(UTC)
        stmt = (
            select(UserSessionModel)
            .where(
                UserSessionModel.user_id == user_id,
                UserSessionModel.revoked_at.is_(None),
                UserSessionModel.expires_at > now,
            )
            .order_by(UserSessionModel.last_seen_at.desc())
        )
        models = (await self._session.execute(stmt)).scalars().all()
        return [_session_to_entity(m) for m in models]

    async def revoke_session(
        self, session_id: uuid.UUID, *, user_id: uuid.UUID | None = None
    ) -> UserSession | None:
        now = datetime.now(UTC)
        conditions = [
            UserSessionModel.id == session_id,
            UserSessionModel.revoked_at.is_(None),
        ]
        if user_id is not None:
            conditions.append(UserSessionModel.user_id == user_id)
        stmt = (
            update(UserSessionModel)
            .where(*conditions)
            .values(revoked_at=now, updated_at=now)
            .returning(UserSessionModel)
        )
        model = (await self._session.execute(stmt)).scalar_one_or_none()
        await self._session.flush()
        return _session_to_entity(model) if model else None

    async def revoke_all_user_sessions(
        self,
        user_id: uuid.UUID,
        *,
        exclude_session_id: uuid.UUID | None = None,
    ) -> list[uuid.UUID]:
        now = datetime.now(UTC)
        conditions = [
            UserSessionModel.user_id == user_id,
            UserSessionModel.revoked_at.is_(None),
        ]
        if exclude_session_id is not None:
            conditions.append(UserSessionModel.id != exclude_session_id)
        stmt = (
            update(UserSessionModel)
            .where(*conditions)
            .values(revoked_at=now, updated_at=now)
            .returning(UserSessionModel.id)
        )
        revoked_ids = list((await self._session.execute(stmt)).scalars().all())
        await self._session.flush()
        return revoked_ids

    async def create_auth_token(
        self,
        *,
        user_id: uuid.UUID,
        purpose: str,
        token_hash: str,
        expires_at: datetime,
    ) -> AuthToken:
        model = AuthTokenModel(
            id=uuid7(),
            user_id=user_id,
            purpose=purpose,
            token_hash=token_hash,
            expires_at=expires_at,
        )
        self._session.add(model)
        await self._session.flush()
        return _token_to_entity(model)

    async def consume_auth_token(
        self, *, purpose: str, token_hash: str
    ) -> AuthToken | None:
        now = datetime.now(UTC)
        stmt = (
            update(AuthTokenModel)
            .where(
                AuthTokenModel.purpose == purpose,
                AuthTokenModel.token_hash == token_hash,
                AuthTokenModel.used_at.is_(None),
                AuthTokenModel.expires_at > now,
            )
            .values(used_at=now)
            .returning(AuthTokenModel)
        )
        model = (await self._session.execute(stmt)).scalar_one_or_none()
        await self._session.flush()
        return _token_to_entity(model) if model else None
