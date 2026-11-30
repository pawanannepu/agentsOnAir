"""Organization repository port protocol."""

import uuid
from typing import Protocol

from app.domain.entities.organization import Organization


class OrganizationRepository(Protocol):
    """Repository port for local organization management."""

    async def create(
        self,
        *,
        name: str,
        slug: str,
        github_installation_id: int | None = None,
        settings: dict | None = None,
    ) -> Organization:
        """Create a new active organization."""
        ...

    async def get_by_id(self, org_id: uuid.UUID) -> Organization:
        """Retrieve an active organization by internal UUID."""
        ...

    async def get_by_slug(self, slug: str) -> Organization | None:
        """Retrieve an active organization by slug, or None."""
        ...

    async def update_org(
        self,
        org_id: uuid.UUID,
        *,
        name: str | None = None,
        slug: str | None = None,
    ) -> Organization:
        """Update name and/or slug on an active organization."""
        ...

    async def update_settings(
        self,
        org_id: uuid.UUID,
        settings: dict,
    ) -> Organization:
        """Update settings JSONB for an active organization."""
        ...

    async def has_active_tasks(self, org_id: uuid.UUID) -> bool:
        """Return True if any active task is queued, in_progress, or awaiting_input."""
        ...

    async def soft_delete(self, org_id: uuid.UUID) -> Organization | None:
        """Idempotently soft delete an active organization."""
        ...
