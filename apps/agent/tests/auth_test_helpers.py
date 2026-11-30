"""Shared Ed25519 keypair, JWT, user, and organization helpers for tests."""

from __future__ import annotations

import uuid
from datetime import UTC, datetime, timedelta

import jwt
from cryptography.hazmat.primitives import serialization
from cryptography.hazmat.primitives.asymmetric import ed25519
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.auth import generate_raw_token, hash_password, hash_token
from app.domain.entities.organization import Organization
from app.domain.entities.organization_membership import OrganizationMembership
from app.domain.entities.user import User, UserSession
from app.infrastructure.db.repositories.organization_membership_repository import (
    SqlAlchemyOrganizationMembershipRepository,
)
from app.infrastructure.db.repositories.organization_repository import (
    SqlAlchemyOrganizationRepository,
)
from app.infrastructure.db.repositories.user_repository import SqlAlchemyUserRepository


def generate_ed25519_keypair() -> tuple[str, str]:
    """Generate an ephemeral Ed25519 keypair (private PEM, public PEM)."""
    private_key = ed25519.Ed25519PrivateKey.generate()
    private_pem = private_key.private_bytes(
        encoding=serialization.Encoding.PEM,
        format=serialization.PrivateFormat.PKCS8,
        encryption_algorithm=serialization.NoEncryption(),
    ).decode("utf-8")
    public_pem = (
        private_key.public_key()
        .public_bytes(
            encoding=serialization.Encoding.PEM,
            format=serialization.PublicFormat.SubjectPublicKeyInfo,
        )
        .decode("utf-8")
    )
    return private_pem, public_pem


def make_auth_jwt(
    private_pem: str,
    *,
    user_id: uuid.UUID,
    session_id: uuid.UUID | None = None,
    org_id: uuid.UUID | None = None,
    org_role: str | None = "org:member",
    email: str = "dev@example.com",
    username: str = "dev_user",
    expired: bool = False,
) -> str:
    """Create a signed EdDSA self-hosted access JWT for tests."""
    now = datetime.now(UTC)
    exp = now - timedelta(minutes=5) if expired else now + timedelta(minutes=15)
    payload: dict[str, object] = {
        "sub": str(user_id),
        "session_id": str(session_id or uuid.uuid4()),
        "org_id": str(org_id) if org_id else None,
        "org_role": org_role if org_id else None,
        "email": email,
        "username": username,
        "iat": int(now.timestamp()),
        "exp": int(exp.timestamp()),
    }
    return jwt.encode(payload, private_pem, algorithm="EdDSA")


async def create_test_user_and_org(
    db_session: AsyncSession,
    *,
    email: str | None = None,
    username: str | None = None,
    password: str = "Password123!",
    email_verified: bool = True,
    org_name: str = "Test Org",
    org_slug: str | None = None,
    role: str = "org:admin",
    github_installation_id: int | None = None,
    settings_dict: dict | None = None,
) -> tuple[User, Organization, OrganizationMembership, UserSession]:
    """Seed a real User, Organization, OrganizationMembership, and UserSession."""
    suffix = uuid.uuid4().hex[:10]
    user_repo = SqlAlchemyUserRepository(db_session)
    org_repo = SqlAlchemyOrganizationRepository(db_session)
    membership_repo = SqlAlchemyOrganizationMembershipRepository(db_session)

    user = await user_repo.create_user(
        email=email or f"user_{suffix}@example.com",
        username=username or f"user_{suffix}",
        password_hash=hash_password(password),
        display_name="Test User",
        email_verified_at=datetime.now(UTC) if email_verified else None,
    )
    org = await org_repo.create(
        name=org_name,
        slug=org_slug or f"org-{suffix}",
        github_installation_id=github_installation_id,
        settings=settings_dict,
    )
    membership = await membership_repo.add_member(
        org_id=org.id,
        user_id=user.id,
        role=role,
    )
    session = await user_repo.create_session(
        user_id=user.id,
        active_org_id=org.id,
        token_hash=hash_token(generate_raw_token()),
        expires_at=datetime.now(UTC) + timedelta(days=7),
    )
    return user, org, membership, session


async def add_test_member(
    db_session: AsyncSession,
    *,
    org_id: uuid.UUID,
    role: str = "org:member",
    email: str | None = None,
    username: str | None = None,
    password: str = "Password123!",
) -> tuple[User, OrganizationMembership, UserSession]:
    """Add another user and active session to an existing organization."""
    suffix = uuid.uuid4().hex[:10]
    user_repo = SqlAlchemyUserRepository(db_session)
    membership_repo = SqlAlchemyOrganizationMembershipRepository(db_session)

    user = await user_repo.create_user(
        email=email or f"member_{suffix}@example.com",
        username=username or f"member_{suffix}",
        password_hash=hash_password(password),
        display_name="Member User",
        email_verified_at=datetime.now(UTC),
    )
    membership = await membership_repo.add_member(
        org_id=org_id,
        user_id=user.id,
        role=role,
    )
    session = await user_repo.create_session(
        user_id=user.id,
        active_org_id=org_id,
        token_hash=hash_token(generate_raw_token()),
        expires_at=datetime.now(UTC) + timedelta(days=7),
    )
    return user, membership, session
