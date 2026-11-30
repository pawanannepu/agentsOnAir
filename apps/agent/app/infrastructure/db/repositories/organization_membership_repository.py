"""SQLAlchemy organization membership and invitation repository."""

import uuid
from datetime import UTC, datetime

from sqlalchemy import delete, func, select, update
from sqlalchemy.dialects.postgresql import insert as pg_insert
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from app.application.ports.organization_membership_repository import (
    OrganizationMembershipRepository,
)
from app.domain.entities.organization import Organization
from app.domain.entities.organization_membership import (
    OrganizationInvitation,
    OrganizationMembership,
)
from app.domain.entities.user import User
from app.domain.exceptions import (
    AuthorizationError,
    ConflictError,
    NotFoundError,
)
from app.infrastructure.db.base import uuid7
from app.infrastructure.db.models.organization import OrganizationModel
from app.infrastructure.db.models.organization_invitation import (
    OrganizationInvitationModel,
)
from app.infrastructure.db.models.organization_membership import (
    OrganizationMembershipModel,
)
from app.infrastructure.db.models.user import UserModel
from app.infrastructure.db.repositories.organization_repository import (
    _to_entity as _org_to_entity,
)
from app.infrastructure.db.repositories.user_repository import _user_to_entity


def _membership_to_entity(
    model: OrganizationMembershipModel,
) -> OrganizationMembership:
    return OrganizationMembership(
        id=model.id,
        org_id=model.org_id,
        user_id=model.user_id,
        role=model.role,
        created_at=model.created_at,
        updated_at=model.updated_at,
    )


def _invitation_to_entity(
    model: OrganizationInvitationModel,
) -> OrganizationInvitation:
    return OrganizationInvitation(
        id=model.id,
        org_id=model.org_id,
        invited_by_user_id=model.invited_by_user_id,
        email=model.email,
        role=model.role,
        token_hash=model.token_hash,
        expires_at=model.expires_at,
        accepted_at=model.accepted_at,
        revoked_at=model.revoked_at,
        created_at=model.created_at,
        updated_at=model.updated_at,
    )


class SqlAlchemyOrganizationMembershipRepository(OrganizationMembershipRepository):
    """Async SQLAlchemy adapter for memberships and invitations."""

    def __init__(self, session: AsyncSession) -> None:
        self._session = session

    async def add_member(
        self,
        *,
        org_id: uuid.UUID,
        user_id: uuid.UUID,
        role: str,
    ) -> OrganizationMembership:
        model = OrganizationMembershipModel(
            id=uuid7(),
            org_id=org_id,
            user_id=user_id,
            role=role,
        )
        self._session.add(model)
        try:
            await self._session.flush()
        except IntegrityError as exc:
            raise ConflictError(
                "User is already a member of this organization"
            ) from exc
        return _membership_to_entity(model)

    async def get_active_org_and_membership(
        self, org_id: uuid.UUID, user_id: uuid.UUID
    ) -> tuple[Organization, OrganizationMembership] | None:
        stmt = (
            select(OrganizationModel, OrganizationMembershipModel)
            .join(
                OrganizationMembershipModel,
                OrganizationMembershipModel.org_id == OrganizationModel.id,
            )
            .where(
                OrganizationModel.id == org_id,
                OrganizationModel.deleted_at.is_(None),
                OrganizationMembershipModel.user_id == user_id,
            )
        )
        row = (await self._session.execute(stmt)).first()
        if not row:
            return None
        org_model, membership_model = row
        return _org_to_entity(org_model), _membership_to_entity(membership_model)

    async def list_user_orgs(
        self, user_id: uuid.UUID
    ) -> list[tuple[Organization, OrganizationMembership]]:
        stmt = (
            select(OrganizationModel, OrganizationMembershipModel)
            .join(
                OrganizationMembershipModel,
                OrganizationMembershipModel.org_id == OrganizationModel.id,
            )
            .where(
                OrganizationMembershipModel.user_id == user_id,
                OrganizationModel.deleted_at.is_(None),
            )
            .order_by(OrganizationMembershipModel.created_at.asc())
        )
        rows = (await self._session.execute(stmt)).all()
        return [
            (_org_to_entity(org_m), _membership_to_entity(mem_m))
            for org_m, mem_m in rows
        ]

    async def list_org_members(
        self, org_id: uuid.UUID
    ) -> list[tuple[OrganizationMembership, User]]:
        stmt = (
            select(OrganizationMembershipModel, UserModel)
            .join(UserModel, UserModel.id == OrganizationMembershipModel.user_id)
            .where(
                OrganizationMembershipModel.org_id == org_id,
                UserModel.deleted_at.is_(None),
            )
            .order_by(OrganizationMembershipModel.created_at.asc())
        )
        rows = (await self._session.execute(stmt)).all()
        return [
            (_membership_to_entity(mem_m), _user_to_entity(user_m))
            for mem_m, user_m in rows
        ]

    async def _lock_org_admins(
        self, org_id: uuid.UUID
    ) -> list[OrganizationMembershipModel]:
        stmt = (
            select(OrganizationMembershipModel)
            .where(
                OrganizationMembershipModel.org_id == org_id,
                OrganizationMembershipModel.role == "org:admin",
            )
            .with_for_update()
        )
        return list((await self._session.execute(stmt)).scalars().all())

    async def update_member_role_with_admin_guard(
        self,
        *,
        org_id: uuid.UUID,
        target_user_id: uuid.UUID,
        new_role: str,
    ) -> OrganizationMembership:
        admins = await self._lock_org_admins(org_id)
        if new_role != "org:admin":
            is_target_admin = any(a.user_id == target_user_id for a in admins)
            if is_target_admin and len(admins) <= 1:
                raise ConflictError("last_admin_required")

        stmt = (
            update(OrganizationMembershipModel)
            .where(
                OrganizationMembershipModel.org_id == org_id,
                OrganizationMembershipModel.user_id == target_user_id,
            )
            .values(role=new_role, updated_at=datetime.now(UTC))
            .returning(OrganizationMembershipModel)
        )
        model = (await self._session.execute(stmt)).scalar_one_or_none()
        if not model:
            raise NotFoundError("Member not found in organization")
        await self._session.flush()
        return _membership_to_entity(model)

    async def remove_member_with_admin_guard(
        self,
        *,
        org_id: uuid.UUID,
        target_user_id: uuid.UUID,
    ) -> bool:
        admins = await self._lock_org_admins(org_id)
        is_target_admin = any(a.user_id == target_user_id for a in admins)
        if is_target_admin and len(admins) <= 1:
            raise ConflictError("last_admin_required")

        stmt = (
            delete(OrganizationMembershipModel)
            .where(
                OrganizationMembershipModel.org_id == org_id,
                OrganizationMembershipModel.user_id == target_user_id,
            )
            .returning(OrganizationMembershipModel.id)
        )
        deleted_id = (await self._session.execute(stmt)).scalar_one_or_none()
        await self._session.flush()
        if deleted_id is None:
            raise NotFoundError("Member not found in organization")
        return True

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
        normalized_email = email.strip().lower()

        # Check if an active user with this email is already a member
        existing_member_stmt = (
            select(OrganizationMembershipModel.id)
            .join(UserModel, UserModel.id == OrganizationMembershipModel.user_id)
            .where(
                OrganizationMembershipModel.org_id == org_id,
                func.lower(UserModel.email) == normalized_email,
                UserModel.deleted_at.is_(None),
            )
        )
        if (await self._session.execute(existing_member_stmt)).scalar_one_or_none():
            raise ConflictError("User is already a member of this organization")

        model = OrganizationInvitationModel(
            id=uuid7(),
            org_id=org_id,
            invited_by_user_id=invited_by_user_id,
            email=normalized_email,
            role=role,
            token_hash=token_hash,
            expires_at=expires_at,
        )
        self._session.add(model)
        try:
            await self._session.flush()
        except IntegrityError as exc:
            raise ConflictError(
                "A pending invitation already exists for this email"
            ) from exc
        return _invitation_to_entity(model)

    async def list_pending_invitations(
        self, org_id: uuid.UUID
    ) -> list[OrganizationInvitation]:
        now = datetime.now(UTC)
        stmt = (
            select(OrganizationInvitationModel)
            .where(
                OrganizationInvitationModel.org_id == org_id,
                OrganizationInvitationModel.accepted_at.is_(None),
                OrganizationInvitationModel.revoked_at.is_(None),
                OrganizationInvitationModel.expires_at > now,
            )
            .order_by(OrganizationInvitationModel.created_at.desc())
        )
        models = (await self._session.execute(stmt)).scalars().all()
        return [_invitation_to_entity(m) for m in models]

    async def list_pending_invitations_for_email(
        self, email: str
    ) -> list[tuple[OrganizationInvitation, Organization]]:
        now = datetime.now(UTC)
        normalized = email.strip().lower()
        stmt = (
            select(OrganizationInvitationModel, OrganizationModel)
            .join(
                OrganizationModel,
                OrganizationModel.id == OrganizationInvitationModel.org_id,
            )
            .where(
                func.lower(OrganizationInvitationModel.email) == normalized,
                OrganizationInvitationModel.accepted_at.is_(None),
                OrganizationInvitationModel.revoked_at.is_(None),
                OrganizationInvitationModel.expires_at > now,
                OrganizationModel.deleted_at.is_(None),
            )
            .order_by(OrganizationInvitationModel.created_at.desc())
        )
        rows = (await self._session.execute(stmt)).all()
        return [
            (_invitation_to_entity(inv_m), _org_to_entity(org_m))
            for inv_m, org_m in rows
        ]

    async def get_invitation_by_token_hash(
        self, token_hash: str
    ) -> tuple[OrganizationInvitation, Organization] | None:
        stmt = (
            select(OrganizationInvitationModel, OrganizationModel)
            .join(
                OrganizationModel,
                OrganizationModel.id == OrganizationInvitationModel.org_id,
            )
            .where(
                OrganizationInvitationModel.token_hash == token_hash,
                OrganizationModel.deleted_at.is_(None),
            )
        )
        row = (await self._session.execute(stmt)).first()
        if not row:
            return None
        inv_m, org_m = row
        return _invitation_to_entity(inv_m), _org_to_entity(org_m)

    async def revoke_invitation(
        self, org_id: uuid.UUID, invitation_id: uuid.UUID
    ) -> bool:
        now = datetime.now(UTC)
        stmt = (
            update(OrganizationInvitationModel)
            .where(
                OrganizationInvitationModel.id == invitation_id,
                OrganizationInvitationModel.org_id == org_id,
                OrganizationInvitationModel.accepted_at.is_(None),
                OrganizationInvitationModel.revoked_at.is_(None),
            )
            .values(revoked_at=now, updated_at=now)
            .returning(OrganizationInvitationModel.id)
        )
        revoked_id = (await self._session.execute(stmt)).scalar_one_or_none()
        await self._session.flush()
        return revoked_id is not None

    async def _accept_locked_invitation(
        self,
        *,
        inv_m: OrganizationInvitationModel,
        org_m: OrganizationModel,
        user_id: uuid.UUID,
        user_email: str,
    ) -> tuple[Organization, OrganizationMembership]:
        now = datetime.now(UTC)
        if org_m.deleted_at is not None:
            raise ConflictError("Organization has been deleted")
        if inv_m.revoked_at is not None:
            raise ConflictError("Invitation has been revoked")
        if inv_m.accepted_at is not None:
            raise ConflictError("Invitation has already been accepted")
        if inv_m.expires_at <= now:
            raise ConflictError("Invitation has expired")
        if inv_m.email.strip().lower() != user_email.strip().lower():
            raise AuthorizationError(
                "Signed in email does not match invitation recipient",
                code="invite_email_mismatch",
            )

        inv_m.accepted_at = now
        inv_m.updated_at = now

        upsert_stmt = (
            pg_insert(OrganizationMembershipModel)
            .values(
                id=uuid7(),
                org_id=org_m.id,
                user_id=user_id,
                role=inv_m.role,
                created_at=now,
                updated_at=now,
            )
            .on_conflict_do_update(
                constraint="uq_organization_memberships_org_user",
                set_={"updated_at": now},
            )
            .returning(OrganizationMembershipModel)
        )
        membership_m = (await self._session.execute(upsert_stmt)).scalar_one()
        await self._session.flush()
        return _org_to_entity(org_m), _membership_to_entity(membership_m)

    async def accept_invitation_atomic(
        self,
        *,
        token_hash: str,
        user_id: uuid.UUID,
        user_email: str,
    ) -> tuple[Organization, OrganizationMembership]:
        stmt = (
            select(OrganizationInvitationModel, OrganizationModel)
            .join(
                OrganizationModel,
                OrganizationModel.id == OrganizationInvitationModel.org_id,
            )
            .where(OrganizationInvitationModel.token_hash == token_hash)
            .with_for_update(of=OrganizationInvitationModel)
        )
        row = (await self._session.execute(stmt)).first()
        if not row:
            raise NotFoundError("Invitation not found")

        inv_m, org_m = row
        return await self._accept_locked_invitation(
            inv_m=inv_m, org_m=org_m, user_id=user_id, user_email=user_email
        )

    async def accept_invitation_by_id_atomic(
        self,
        *,
        invitation_id: uuid.UUID,
        user_id: uuid.UUID,
        user_email: str,
    ) -> tuple[Organization, OrganizationMembership]:
        stmt = (
            select(OrganizationInvitationModel, OrganizationModel)
            .join(
                OrganizationModel,
                OrganizationModel.id == OrganizationInvitationModel.org_id,
            )
            .where(OrganizationInvitationModel.id == invitation_id)
            .with_for_update(of=OrganizationInvitationModel)
        )
        row = (await self._session.execute(stmt)).first()
        if not row:
            raise NotFoundError("Invitation not found")

        inv_m, org_m = row
        return await self._accept_locked_invitation(
            inv_m=inv_m, org_m=org_m, user_id=user_id, user_email=user_email
        )
