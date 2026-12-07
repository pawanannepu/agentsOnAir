"""Verify an organization's access to a GitHub repository before connecting it.

A repository row's ``github_repo_id`` routes GitHub App webhooks to an
organization, and its ``github_installation_id`` decides which App installation
mints tokens for it. Both are bound only after the organization proves, with its
own GitHub credential, that it can push to the repository. Clients can never
supply them.
"""

from __future__ import annotations

from dataclasses import dataclass
from typing import Any, Protocol

from app.domain.exceptions import ExternalServiceError, ValidationError


class RepositoryLookupGateway(Protocol):
    """The GitHub lookups repository verification needs."""

    async def get_repository(
        self, repo_full_name: str, token: str | None
    ) -> dict[str, Any] | None: ...

    async def find_repository_installation(self, repo_full_name: str) -> int | None: ...


@dataclass(frozen=True)
class RepositoryAccess:
    """What the organization proved about a repository."""

    verified: bool
    github_repo_id: int | None = None
    installation_id: int = 0
    is_private: bool | None = None


async def verify_repository_access(
    gateway: RepositoryLookupGateway,
    repo_full_name: str,
    org_token: str | None,
) -> RepositoryAccess:
    """Check ``repo_full_name`` with the organization's own token.

    Raises ValidationError when the repository does not exist or the token
    cannot see it. When GitHub cannot answer, the repository is connected
    unverified: no webhook routing and no App installation are bound.
    """
    try:
        data = await gateway.get_repository(repo_full_name, org_token)
    except ExternalServiceError:
        return RepositoryAccess(verified=False)

    if data is None:
        if org_token:
            raise ValidationError(
                f"Repository {repo_full_name} was not found, or this organization's "
                "GitHub token cannot access it."
            )
        raise ValidationError(
            f"Repository {repo_full_name} was not found. Private repositories need "
            "a GitHub token in Settings -> GitHub Access."
        )

    is_private = bool(data.get("private"))
    permissions = data.get("permissions") or {}
    can_push = bool(org_token) and any(
        bool(permissions.get(level)) for level in ("push", "maintain", "admin")
    )
    repo_id = data.get("id")
    if not can_push or not isinstance(repo_id, int):
        return RepositoryAccess(verified=False, is_private=is_private)

    installation_id = await gateway.find_repository_installation(repo_full_name)
    return RepositoryAccess(
        verified=True,
        github_repo_id=repo_id,
        installation_id=installation_id or 0,
        is_private=is_private,
    )
