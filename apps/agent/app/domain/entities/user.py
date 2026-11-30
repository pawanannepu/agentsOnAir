"""User, OAuth account, session, and auth token domain entities."""

import uuid
from dataclasses import dataclass
from datetime import datetime


@dataclass(slots=True)
class User:
    """Self-hosted user account entity."""

    id: uuid.UUID
    email: str
    username: str
    email_verified_at: datetime | None = None
    password_hash: str | None = None
    display_name: str | None = None
    avatar_url: str | None = None
    created_at: datetime | None = None
    updated_at: datetime | None = None
    deleted_at: datetime | None = None


@dataclass(slots=True)
class OAuthAccount:
    """Linked GitHub or Google OAuth identity."""

    id: uuid.UUID
    user_id: uuid.UUID
    provider: str
    provider_user_id: str
    provider_email: str | None = None
    created_at: datetime | None = None
    updated_at: datetime | None = None


@dataclass(slots=True)
class UserSession:
    """Sliding 7-day refresh session with rotation overlap tracking."""

    id: uuid.UUID
    user_id: uuid.UUID
    token_hash: str
    expires_at: datetime
    last_seen_at: datetime
    active_org_id: uuid.UUID | None = None
    previous_token_hash: str | None = None
    rotated_at: datetime | None = None
    revoked_at: datetime | None = None
    user_agent: str | None = None
    ip_address: str | None = None
    created_at: datetime | None = None
    updated_at: datetime | None = None


@dataclass(slots=True)
class AuthToken:
    """Single-use hashed token for email verification or password reset."""

    id: uuid.UUID
    user_id: uuid.UUID
    purpose: str
    token_hash: str
    expires_at: datetime
    used_at: datetime | None = None
    created_at: datetime | None = None
