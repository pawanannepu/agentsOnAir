"""Pydantic schemas for self-hosted auth, sessions, organizations, and invitations."""

from __future__ import annotations

import uuid
from datetime import datetime
from typing import Literal

from pydantic import BaseModel, Field, field_validator

from app.core.auth import ORG_SLUG_RE, USERNAME_RE

OrgRoleLiteral = Literal["org:admin", "org:member"]
OAuthProviderLiteral = Literal["github", "google"]


def _validate_email_format(value: str) -> str:
    cleaned = value.strip().lower()
    if "@" not in cleaned or "." not in cleaned.split("@", 1)[1]:
        raise ValueError("Invalid email address")
    if len(cleaned) > 255 or " " in cleaned:
        raise ValueError("Invalid email address")
    return cleaned


class AuthProvidersResponse(BaseModel):
    allow_signup: bool
    github_enabled: bool
    google_enabled: bool


class UserSummaryDto(BaseModel):
    id: uuid.UUID
    email: str
    username: str
    display_name: str | None = None
    avatar_url: str | None = None
    email_verified_at: datetime | None = None
    has_password: bool = False


class OrganizationSummaryDto(BaseModel):
    id: uuid.UUID
    name: str
    slug: str
    role: OrgRoleLiteral
    created_at: datetime | None = None


class AuthSessionResponse(BaseModel):
    access_token: str
    refresh_token: str
    expires_at: datetime
    user: UserSummaryDto
    active_org: OrganizationSummaryDto | None = None
    orgs: list[OrganizationSummaryDto] = Field(default_factory=list)


class RegisterRequest(BaseModel):
    email: str
    username: str
    password: str = Field(..., min_length=8, max_length=128)
    display_name: str | None = Field(default=None, max_length=255)
    invite_token: str | None = None

    @field_validator("email")
    @classmethod
    def _clean_email(cls, value: str) -> str:
        return _validate_email_format(value)

    @field_validator("username")
    @classmethod
    def _clean_username(cls, value: str) -> str:
        cleaned = value.strip().lower()
        if not USERNAME_RE.fullmatch(cleaned):
            raise ValueError(
                "Username must be 3 to 32 lowercase letters, numbers, or underscores"
            )
        return cleaned


class LoginRequest(BaseModel):
    identifier: str = Field(..., min_length=1, max_length=255)
    password: str = Field(..., min_length=1, max_length=128)


class RefreshRequest(BaseModel):
    refresh_token: str = Field(..., min_length=1)


class RefreshResponse(BaseModel):
    access_token: str
    refresh_token: str | None = None
    expires_at: datetime
    active_org_id: uuid.UUID | None = None
    org_role: OrgRoleLiteral | None = None


class LogoutRequest(BaseModel):
    refresh_token: str | None = None


class VerifyEmailRequest(BaseModel):
    token: str = Field(..., min_length=1)


class ForgotPasswordRequest(BaseModel):
    email: str

    @field_validator("email")
    @classmethod
    def _clean_email(cls, value: str) -> str:
        return _validate_email_format(value)


class ResetPasswordRequest(BaseModel):
    token: str = Field(..., min_length=1)
    new_password: str = Field(..., min_length=8, max_length=128)


class OAuthAuthorizeResponse(BaseModel):
    authorize_url: str


class OAuthCallbackRequest(BaseModel):
    code: str = Field(..., min_length=1)
    code_verifier: str = Field(..., min_length=1)
    redirect_uri: str = Field(..., min_length=1)
    mode: Literal["login", "link"] = "login"
    invite_token: str | None = None


class LinkedOAuthAccountDto(BaseModel):
    provider: OAuthProviderLiteral
    provider_email: str | None = None
    created_at: datetime | None = None


class UserSessionDto(BaseModel):
    id: uuid.UUID
    active_org_id: uuid.UUID | None = None
    user_agent: str | None = None
    ip_address: str | None = None
    last_seen_at: datetime
    created_at: datetime | None = None
    is_current: bool


class AuthMeResponse(BaseModel):
    user: UserSummaryDto
    oauth_accounts: list[LinkedOAuthAccountDto]
    sessions: list[UserSessionDto]
    orgs: list[OrganizationSummaryDto]
    active_org: OrganizationSummaryDto | None = None
    access_token: str | None = None
    expires_at: datetime | None = None


class UpdateMeRequest(BaseModel):
    display_name: str | None = Field(default=None, max_length=255)
    username: str | None = None
    current_password: str | None = Field(default=None, max_length=128)
    new_password: str | None = Field(default=None, min_length=8, max_length=128)

    @field_validator("username")
    @classmethod
    def _clean_username(cls, value: str | None) -> str | None:
        if value is None:
            return None
        cleaned = value.strip().lower()
        if not USERNAME_RE.fullmatch(cleaned):
            raise ValueError(
                "Username must be 3 to 32 lowercase letters, numbers, or underscores"
            )
        return cleaned


class CreateOrganizationRequest(BaseModel):
    name: str = Field(..., min_length=2, max_length=80)
    slug: str | None = None
    refresh_token: str | None = None

    @field_validator("slug")
    @classmethod
    def _clean_slug(cls, value: str | None) -> str | None:
        if value is None or not value.strip():
            return None
        cleaned = value.strip().lower()
        if not ORG_SLUG_RE.fullmatch(cleaned):
            raise ValueError(
                "Slug must be 3 to 64 lowercase letters, numbers, or hyphens"
            )
        return cleaned


class SwitchOrganizationRequest(BaseModel):
    org_id: uuid.UUID
    refresh_token: str | None = None


class UpdateOrganizationRequest(BaseModel):
    name: str | None = Field(default=None, min_length=2, max_length=80)
    slug: str | None = None

    @field_validator("slug")
    @classmethod
    def _clean_slug(cls, value: str | None) -> str | None:
        if value is None:
            return None
        cleaned = value.strip().lower()
        if not ORG_SLUG_RE.fullmatch(cleaned):
            raise ValueError(
                "Slug must be 3 to 64 lowercase letters, numbers, or hyphens"
            )
        return cleaned


class OrganizationActionResponse(BaseModel):
    organization: OrganizationSummaryDto
    access_token: str
    expires_at: datetime


class OrganizationMemberDto(BaseModel):
    user_id: uuid.UUID
    email: str
    username: str
    display_name: str | None = None
    avatar_url: str | None = None
    role: OrgRoleLiteral
    joined_at: datetime | None = None


class UpdateMemberRoleRequest(BaseModel):
    role: OrgRoleLiteral


class CreateInvitationRequest(BaseModel):
    email: str
    role: OrgRoleLiteral = "org:member"
    send_email: bool = True

    @field_validator("email")
    @classmethod
    def _clean_email(cls, value: str) -> str:
        return _validate_email_format(value)


class OrganizationInvitationDto(BaseModel):
    id: uuid.UUID
    org_id: uuid.UUID
    email: str
    role: OrgRoleLiteral
    expires_at: datetime
    accepted_at: datetime | None = None
    revoked_at: datetime | None = None
    created_at: datetime | None = None


class InvitationPreviewDto(BaseModel):
    org_name: str
    org_slug: str
    email: str
    role: OrgRoleLiteral
    expires_at: datetime
    status: Literal["pending", "accepted", "revoked", "expired"]
