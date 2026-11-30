"""SQLAlchemy organization repository implementation."""

import uuid
from datetime import UTC, datetime

from sqlalchemy import exists, select, update
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from app.application.ports.organization_repository import OrganizationRepository
from app.domain.entities.organization import Organization
from app.domain.exceptions import ConflictError, NotFoundError
from app.infrastructure.db.base import uuid7
from app.infrastructure.db.models.organization import OrganizationModel
from app.infrastructure.db.models.task import TaskModel


def _to_entity(model: OrganizationModel) -> Organization:
    return Organization(
        id=model.id,
        name=model.name,
        slug=model.slug,
        github_installation_id=model.github_installation_id,
        settings=model.settings or {},
        created_at=model.created_at,
        updated_at=model.updated_at,
        deleted_at=model.deleted_at,
    )


class SqlAlchemyOrganizationRepository(OrganizationRepository):
    """Async SQLAlchemy adapter for Organization persistence."""

    def __init__(self, session: AsyncSession) -> None:
        self._session = session

    async def create(
        self,
        *,
        name: str,
        slug: str,
        github_installation_id: int | None = None,
        settings: dict | None = None,
    ) -> Organization:
        """Create a new active organization enforcing active slug uniqueness."""
        model = OrganizationModel(
            id=uuid7(),
            name=name,
            slug=slug,
            github_installation_id=github_installation_id,
            settings=settings if settings is not None else {},
        )
        self._session.add(model)
        try:
            await self._session.flush()
        except IntegrityError as exc:
            raise ConflictError(
                f"Active organization slug '{slug}' conflicts with another organization"
            ) from exc
        return _to_entity(model)

    async def get_by_id(self, org_id: uuid.UUID) -> Organization:
        stmt = select(OrganizationModel).where(
            OrganizationModel.id == org_id,
            OrganizationModel.deleted_at.is_(None),
        )
        result = await self._session.execute(stmt)
        model = result.scalar_one_or_none()
        if not model:
            raise NotFoundError(f"Organization {org_id} not found")
        return _to_entity(model)

    async def get_by_slug(self, slug: str) -> Organization | None:
        stmt = select(OrganizationModel).where(
            OrganizationModel.slug == slug,
            OrganizationModel.deleted_at.is_(None),
        )
        model = (await self._session.execute(stmt)).scalar_one_or_none()
        return _to_entity(model) if model else None

    async def update_org(
        self,
        org_id: uuid.UUID,
        *,
        name: str | None = None,
        slug: str | None = None,
    ) -> Organization:
        """Update name and/or slug on an active organization."""
        values: dict[str, object] = {"updated_at": datetime.now(UTC)}
        if name is not None:
            values["name"] = name
        if slug is not None:
            values["slug"] = slug

        stmt = (
            update(OrganizationModel)
            .where(
                OrganizationModel.id == org_id,
                OrganizationModel.deleted_at.is_(None),
            )
            .values(**values)
            .returning(OrganizationModel)
        )
        try:
            model = (await self._session.execute(stmt)).scalar_one_or_none()
        except IntegrityError as exc:
            raise ConflictError(
                f"Active organization slug '{slug}' conflicts with another organization"
            ) from exc
        if not model:
            raise NotFoundError(f"Organization {org_id} not found")
        await self._session.flush()
        return _to_entity(model)

    async def update_settings(
        self,
        org_id: uuid.UUID,
        settings: dict,
    ) -> Organization:
        """Update JSONB settings on an active organization."""
        now = datetime.now(UTC)
        stmt = (
            update(OrganizationModel)
            .where(
                OrganizationModel.id == org_id,
                OrganizationModel.deleted_at.is_(None),
            )
            .values(
                settings=settings,
                updated_at=now,
            )
            .returning(OrganizationModel)
        )
        result = await self._session.execute(stmt)
        model = result.scalar_one_or_none()
        if not model:
            raise NotFoundError(f"Organization {org_id} not found")
        await self._session.flush()
        return _to_entity(model)

    async def has_active_tasks(self, org_id: uuid.UUID) -> bool:
        """Check whether the organization has active tasks."""
        stmt = select(
            exists().where(
                TaskModel.org_id == org_id,
                TaskModel.deleted_at.is_(None),
                TaskModel.status.in_(["queued", "in_progress", "awaiting_input"]),
            )
        )
        return bool((await self._session.execute(stmt)).scalar())

    async def soft_delete(self, org_id: uuid.UUID) -> Organization | None:
        """Idempotently soft delete an active organization."""
        now = datetime.now(UTC)
        stmt = (
            update(OrganizationModel)
            .where(
                OrganizationModel.id == org_id,
                OrganizationModel.deleted_at.is_(None),
            )
            .values(
                deleted_at=now,
                updated_at=now,
            )
            .returning(OrganizationModel)
        )
        model = (await self._session.execute(stmt)).scalar_one_or_none()
        if not model:
            return None
        await self._session.flush()
        return _to_entity(model)
