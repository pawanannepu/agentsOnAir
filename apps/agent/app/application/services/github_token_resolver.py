"""Organization GitHub Personal Access Token credential resolution."""

from __future__ import annotations

import uuid

from app.application.ports.credential_repository import CredentialRepository
from app.core.config import settings
from app.domain.exceptions import NotFoundError

GITHUB_PAT_CREDENTIAL_NAME = "github_pat"


async def resolve_org_github_pat(
    cred_repo: CredentialRepository,
    org_id: uuid.UUID,
) -> str | None:
    """Resolve an organization's GitHub PAT with environment fallback."""
    pat_token: str | None = settings.GITHUB_TOKEN
    try:
        pat_token = await cred_repo.retrieve_secret(org_id, GITHUB_PAT_CREDENTIAL_NAME)
    except NotFoundError:
        pass
    if pat_token and pat_token.strip():
        return pat_token.strip()
    return None
