"""Organization membership and invitation repository port protocol."""

import uuid
from datetime import datetime
from typing import Protocol

from app.domain.entities.organization import Organization
from app.domain.entities.organization_membership import (
    OrganizationInvitation,
    OrganizationMembership,
)
from app.domain.entities.user import User


class OrganizationMembershipRepository(Protocol):
    """Repository port for memberships and invitations."""

    async def add_member(
        self,
        *,
        org_id: uuid.UUID,
        user_id: uuid.UUID,
        role: str,
    ) -> OrganizationMembership:
        """Create a membership record for a user in an organization."""
        ...

    async def get_active_org_and_membership(
        self, org_id: uuid.UUID, user_id: uuid.UUID
    ) -> tuple[Organization, OrganizationMembership] | None:
        """Return active organization and live membership if both exist."""
        ...

    async def list_user_orgs(
        self, user_id: uuid.UUID
    ) -> list[tuple[Organization, OrganizationMembership]]:
        """List active orgs the user belongs to ordered by membership join date."""
        ...

    async def list_org_members(
        self, org_id: uuid.UUID
    ) -> list[tuple[OrganizationMembership, User]]:
        """List active users belonging to an organization."""
        ...

    async def update_member_role_with_admin_guard(
        self,
        *,
        org_id: uuid.UUID,
        target_user_id: uuid.UUID,
        new_role: str,
    ) -> OrganizationMembership:
        """Update a member's role while locking admins so at least one admin remains."""
        ...

    async def remove_member_with_admin_guard(
        self,
        *,
        org_id: uuid.UUID,
        target_user_id: uuid.UUID,
    ) -> bool:
        """Remove a member while locking admins so at least one admin remains."""
        ...

    async def create_invitation(
        self,
        *,
        org_id: uuid.UUID,
        invited_by_user_id: uuid.UUID | None,
        email: str,
        role: str,
        token_hash: str,
        expires_at: datetime,
    ) -> OrganizationInvitation:
        """Create a pending organization invitation."""
        ...

    async def list_pending_invitations(
        self, org_id: uuid.UUID
    ) -> list[OrganizationInvitation]:
        """List non-accepted, non-revoked invitations for an organization."""
        ...

    async def list_pending_invitations_for_email(
        self, email: str
    ) -> list[tuple[OrganizationInvitation, Organization]]:
        """List pending unexpired invitations for a user email on active orgs."""
        ...

    async def get_invitation_by_token_hash(
        self, token_hash: str
    ) -> tuple[OrganizationInvitation, Organization] | None:
        """Fetch an invitation and its organization by hashed token."""
        ...

    async def revoke_invitation(
        self, org_id: uuid.UUID, invitation_id: uuid.UUID
    ) -> bool:
        """Revoke a pending invitation."""
        ...

    async def accept_invitation_atomic(
        self,
        *,
        token_hash: str,
        user_id: uuid.UUID,
        user_email: str,
    ) -> tuple[Organization, OrganizationMembership]:
        """Atomically accept a pending invitation by token hash."""
        ...

    async def accept_invitation_by_id_atomic(
        self,
        *,
        invitation_id: uuid.UUID,
        user_id: uuid.UUID,
        user_email: str,
    ) -> tuple[Organization, OrganizationMembership]:
        """Atomically accept a pending invitation by ID and upsert membership."""
        ...
