"""User declarative model."""

import uuid
from datetime import datetime
from typing import TYPE_CHECKING

from sqlalchemy import DateTime, Index, String, Text, text
from sqlalchemy.dialects.postgresql import UUID
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.infrastructure.db.base import Base, SoftDeleteMixin, TimestampMixin, uuid7

if TYPE_CHECKING:
    from app.infrastructure.db.models.auth_token import AuthTokenModel
    from app.infrastructure.db.models.oauth_account import OAuthAccountModel
    from app.infrastructure.db.models.organization_membership import (
        OrganizationMembershipModel,
    )
    from app.infrastructure.db.models.user_session import UserSessionModel


class UserModel(Base, TimestampMixin, SoftDeleteMixin):
    """Self-hosted user account."""

    __tablename__ = "users"

    id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True),
        primary_key=True,
        default=uuid7,
    )
    email: Mapped[str] = mapped_column(String(255), nullable=False)
    email_verified_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True),
        nullable=True,
    )
    username: Mapped[str] = mapped_column(String(64), nullable=False)
    password_hash: Mapped[str | None] = mapped_column(Text, nullable=True)
    display_name: Mapped[str | None] = mapped_column(String(255), nullable=True)
    avatar_url: Mapped[str | None] = mapped_column(String(512), nullable=True)

    __table_args__ = (
        Index(
            "uq_users_email_active",
            text("lower(email)"),
            unique=True,
            postgresql_where=text("deleted_at IS NULL"),
        ),
        Index(
            "uq_users_username_active",
            text("lower(username)"),
            unique=True,
            postgresql_where=text("deleted_at IS NULL"),
        ),
    )

    oauth_accounts: Mapped[list["OAuthAccountModel"]] = relationship(
        "OAuthAccountModel",
        back_populates="user",
        cascade="all, delete-orphan",
    )
    sessions: Mapped[list["UserSessionModel"]] = relationship(
        "UserSessionModel",
        back_populates="user",
        cascade="all, delete-orphan",
    )
    auth_tokens: Mapped[list["AuthTokenModel"]] = relationship(
        "AuthTokenModel",
        back_populates="user",
        cascade="all, delete-orphan",
    )
    memberships: Mapped[list["OrganizationMembershipModel"]] = relationship(
        "OrganizationMembershipModel",
        back_populates="user",
        cascade="all, delete-orphan",
    )
