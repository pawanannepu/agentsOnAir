"""Organization membership and invitation domain entities."""

import uuid
from dataclasses import dataclass
from datetime import datetime


@dataclass(slots=True)
class OrganizationMembership:
    """Tenant organization membership with role ('org:admin' or 'org:member')."""

    id: uuid.UUID
    org_id: uuid.UUID
    user_id: uuid.UUID
    role: str
    created_at: datetime | None = None
    updated_at: datetime | None = None


@dataclass(slots=True)
class OrganizationInvitation:
    """Shareable and email-deliverable organization invitation."""

    id: uuid.UUID
    org_id: uuid.UUID
    email: str
    role: str
    token_hash: str
    expires_at: datetime
    invited_by_user_id: uuid.UUID | None = None
    accepted_at: datetime | None = None
    revoked_at: datetime | None = None
    created_at: datetime | None = None
    updated_at: datetime | None = None
