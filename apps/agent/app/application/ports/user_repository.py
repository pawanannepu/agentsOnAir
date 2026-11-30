"""User, OAuth account, session, and auth token repository port protocol."""

import uuid
from datetime import datetime
from typing import Protocol

from app.domain.entities.user import AuthToken, OAuthAccount, User, UserSession


class UserRepository(Protocol):
    """Repository port for user identity, OAuth links, sessions, and tokens."""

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
        """Create a new active user account."""
        ...

    async def get_by_id(self, user_id: uuid.UUID) -> User:
        """Fetch an active user by UUID."""
        ...

    async def get_by_email(self, email: str) -> User | None:
        """Fetch an active user by case-insensitive email."""
        ...

    async def get_by_username(self, username: str) -> User | None:
        """Fetch an active user by case-insensitive username."""
        ...

    async def get_by_identifier(self, identifier: str) -> User | None:
        """Fetch an active user by email or username."""
        ...

    async def update_profile(
        self,
        user_id: uuid.UUID,
        *,
        display_name: str | None = None,
        username: str | None = None,
        update_display_name: bool = False,
        update_username: bool = False,
    ) -> User:
        """Update display name and/or username for an active user."""
        ...

    async def update_password(self, user_id: uuid.UUID, password_hash: str) -> User:
        """Update password hash for an active user."""
        ...

    async def mark_email_verified(
        self, user_id: uuid.UUID, verified_at: datetime
    ) -> User:
        """Mark a user's email address as verified."""
        ...

    async def get_oauth_account(
        self, provider: str, provider_user_id: str
    ) -> OAuthAccount | None:
        """Find an OAuth account by external provider and provider_user_id."""
        ...

    async def list_oauth_accounts(self, user_id: uuid.UUID) -> list[OAuthAccount]:
        """List all OAuth accounts linked to a user."""
        ...

    async def link_oauth_account(
        self,
        *,
        user_id: uuid.UUID,
        provider: str,
        provider_user_id: str,
        provider_email: str | None = None,
    ) -> OAuthAccount:
        """Link an OAuth provider identity to a user."""
        ...

    async def unlink_oauth_account(self, user_id: uuid.UUID, provider: str) -> bool:
        """Unlink an OAuth provider from a user."""
        ...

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
        """Persist a new refresh session."""
        ...

    async def get_session_by_id(self, session_id: uuid.UUID) -> UserSession | None:
        """Retrieve a session by ID."""
        ...

    async def get_session_by_refresh_token_hash(
        self, token_hash: str
    ) -> tuple[UserSession, bool] | None:
        """Locate an active session matching current or grace-window previous hash."""
        ...

    async def rotate_session_token(
        self,
        *,
        session_id: uuid.UUID,
        new_token_hash: str,
        previous_token_hash: str,
        expires_at: datetime,
    ) -> UserSession:
        """Rotate session refresh token hash and update sliding expiration."""
        ...

    async def update_session_active_org(
        self, session_id: uuid.UUID, active_org_id: uuid.UUID | None
    ) -> UserSession:
        """Update active_org_id on a session."""
        ...

    async def clear_active_org_for_user(
        self, user_id: uuid.UUID, org_id: uuid.UUID
    ) -> None:
        """Clear active_org_id on all sessions for a user pointing at org_id."""
        ...

    async def clear_active_org_for_org(self, org_id: uuid.UUID) -> None:
        """Clear active_org_id on all sessions pointing at a deleted org."""
        ...

    async def list_active_sessions(self, user_id: uuid.UUID) -> list[UserSession]:
        """List non-revoked, non-expired sessions for a user."""
        ...

    async def revoke_session(
        self, session_id: uuid.UUID, *, user_id: uuid.UUID | None = None
    ) -> UserSession | None:
        """Revoke a specific session."""
        ...

    async def revoke_all_user_sessions(
        self,
        user_id: uuid.UUID,
        *,
        exclude_session_id: uuid.UUID | None = None,
    ) -> list[uuid.UUID]:
        """Revoke all active sessions for a user (optionally excluding current)."""
        ...

    async def create_auth_token(
        self,
        *,
        user_id: uuid.UUID,
        purpose: str,
        token_hash: str,
        expires_at: datetime,
    ) -> AuthToken:
        """Create a single-use verification or password reset token."""
        ...

    async def consume_auth_token(
        self, *, purpose: str, token_hash: str
    ) -> AuthToken | None:
        """Atomically mark a valid, unused, unexpired auth token as used."""
        ...
