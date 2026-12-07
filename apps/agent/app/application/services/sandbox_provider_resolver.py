"""Org sandbox execution provider configuration and encrypted key resolution."""

from __future__ import annotations

import re
from dataclasses import dataclass
from typing import Literal
from urllib.parse import urlparse

from app.application.ports.credential_repository import CredentialRepository
from app.core.config import settings
from app.core.network_safety import is_obviously_internal_host, is_private_host_allowed
from app.domain.entities.credential import CredentialMetadata
from app.domain.entities.organization import Organization
from app.domain.exceptions import NotFoundError, ValidationError

SandboxProviderType = Literal["docker", "e2b", "remote_http"]

SUPPORTED_SANDBOX_PROVIDERS: tuple[SandboxProviderType, ...] = (
    "docker",
    "e2b",
    "remote_http",
)

SANDBOX_PROVIDER_LABELS: dict[SandboxProviderType, str] = {
    "docker": "Local Docker",
    "e2b": "E2B Firecracker",
    "remote_http": "Custom Remote HTTP",
}

DEFAULT_DOCKER_IMAGE = "node:22-bookworm"
SANDBOX_CREDENTIAL_TYPE = "sandbox_api_key"

_DOCKER_IMAGE_RE = re.compile(r"^[a-zA-Z0-9][a-zA-Z0-9._:/@-]{0,199}$")
_TEMPLATE_ID_RE = re.compile(r"^[a-zA-Z0-9][a-zA-Z0-9._:-]{0,119}$")


@dataclass(frozen=True, slots=True)
class ResolvedSandboxConfig:
    """Active sandbox provider, decrypted secret (if any), and runtime options."""

    provider: SandboxProviderType
    api_key: str | None = None
    docker_image: str = DEFAULT_DOCKER_IMAGE
    e2b_template_id: str | None = None
    remote_endpoint_url: str | None = None


@dataclass(frozen=True, slots=True)
class SandboxProviderStatus:
    """Non-sensitive status of an organization's sandbox execution provider."""

    provider: SandboxProviderType
    label: str
    category: Literal["local", "external"]
    configured: bool
    has_env_fallback: bool
    key_version: int | None
    updated_at: str | None
    docker_image: str | None = None
    template_id: str | None = None
    endpoint_url: str | None = None


def credential_name_for_sandbox_provider(provider: SandboxProviderType) -> str | None:
    """Return canonical credential name for secret-backed sandbox providers."""
    if provider == "docker":
        return None
    return f"sandbox_api_key:{provider}"


def env_fallback_for_sandbox_provider(provider: SandboxProviderType) -> str | None:
    """Return process-level environment key fallback for a sandbox provider."""
    if provider == "e2b":
        raw = (settings.E2B_API_KEY or "").strip()
        return raw or None
    return None


def is_valid_sandbox_provider(value: object) -> bool:
    """Return True when value is a recognized sandbox provider literal."""
    return isinstance(value, str) and value in SUPPORTED_SANDBOX_PROVIDERS


def validate_docker_image(image: str | None) -> str:
    """Validate and normalize an OCI/Docker image reference."""
    cleaned = (image or "").strip()
    if not cleaned:
        return DEFAULT_DOCKER_IMAGE
    if ".." in cleaned or not _DOCKER_IMAGE_RE.match(cleaned):
        raise ValidationError(
            "Docker image must be a valid image tag without spaces or shell characters."
        )
    if not is_docker_image_allowed(cleaned):
        raise ValidationError(
            f"Docker image '{cleaned}' is not on this server's allowed list "
            "(SANDBOX_DOCKER_IMAGE_ALLOWLIST). Ask your operator to allow it."
        )
    return cleaned


def is_docker_image_allowed(image: str) -> bool:
    """Whether the operator's allowlist permits a sandbox image."""
    if image == DEFAULT_DOCKER_IMAGE:
        return True
    # Images from Docker Hub may be written with or without the registry prefix.
    candidates = {image}
    for prefix in ("docker.io/library/", "docker.io/"):
        if image.startswith(prefix):
            candidates.add(image[len(prefix) :])
    for pattern in settings.SANDBOX_DOCKER_IMAGE_ALLOWLIST:
        pattern = pattern.strip()
        if not pattern:
            continue
        for candidate in candidates:
            if pattern.endswith("*"):
                if candidate.startswith(pattern[:-1]):
                    return True
            elif candidate == pattern:
                return True
    return False


def validate_e2b_template_id(template_id: str | None) -> str | None:
    """Validate and normalize an optional E2B template ID."""
    if template_id is None:
        return None
    cleaned = template_id.strip()
    if not cleaned:
        return None
    if not _TEMPLATE_ID_RE.match(cleaned):
        raise ValidationError(
            "E2B template ID may contain only letters, numbers, '.', '_', ':', and '-'."
        )
    return cleaned


def validate_remote_sandbox_url(url: str | None) -> str:
    """Validate and normalize a Custom Remote HTTP sandbox base URL."""
    cleaned = (url or "").strip().rstrip("/")
    if not cleaned:
        raise ValidationError("Remote sandbox endpoint URL is required.")
    if any(ch.isspace() or ord(ch) < 32 for ch in cleaned):
        raise ValidationError(
            "Remote sandbox endpoint URL must not contain whitespace."
        )

    parsed = urlparse(cleaned)
    if parsed.scheme not in ("http", "https"):
        raise ValidationError(
            "Remote sandbox endpoint URL must use http:// or https://."
        )
    if not parsed.netloc or not parsed.hostname:
        raise ValidationError("Remote sandbox endpoint URL must include a valid host.")
    if parsed.username or parsed.password:
        raise ValidationError(
            "Remote sandbox endpoint URL must not embed credentials; "
            "use Bearer Token instead."
        )
    if parsed.query or parsed.fragment or "?" in cleaned or "#" in cleaned:
        raise ValidationError(
            "Remote sandbox endpoint URL must not contain a query string or fragment."
        )
    if is_obviously_internal_host(parsed.hostname) and not is_private_host_allowed(
        parsed.hostname
    ):
        raise ValidationError(
            "Remote sandbox endpoint must be a public host. Operators can allow "
            "on-prem hosts with REMOTE_SANDBOX_PRIVATE_HOST_ALLOWLIST."
        )
    return cleaned


async def _retrieve_sandbox_secret(
    cred_repo: CredentialRepository,
    org: Organization,
    provider: SandboxProviderType,
) -> str | None:
    cred_name = credential_name_for_sandbox_provider(provider)
    if cred_name is None:
        return None
    try:
        secret = await cred_repo.retrieve_secret(org.id, cred_name)
        cleaned = (secret or "").strip()
        return cleaned or env_fallback_for_sandbox_provider(provider)
    except NotFoundError:
        return env_fallback_for_sandbox_provider(provider)


def resolve_active_sandbox_provider_name(
    org: Organization | None,
) -> SandboxProviderType:
    """Resolve active sandbox provider from org settings or environment default."""
    if org is not None:
        raw = org.settings.get("sandbox_provider")
        if is_valid_sandbox_provider(raw):
            return raw  # type: ignore[return-value]
    env_default = (settings.SANDBOX_PROVIDER or "docker").strip().lower()
    if is_valid_sandbox_provider(env_default):
        return env_default  # type: ignore[return-value]
    return "docker"


async def resolve_org_sandbox_config(
    cred_repo: CredentialRepository,
    org: Organization | None,
) -> ResolvedSandboxConfig:
    """Resolve active sandbox runtime configuration and decrypted secret for an org."""
    provider = resolve_active_sandbox_provider_name(org)
    org_settings = org.settings if org is not None else {}

    raw_image = org_settings.get("docker_image")
    docker_image = (
        str(raw_image).strip()
        if isinstance(raw_image, str) and raw_image.strip()
        else DEFAULT_DOCKER_IMAGE
    )
    if provider == "docker":
        # Re-check saved images: the operator's allowlist may have changed.
        docker_image = validate_docker_image(docker_image)

    raw_template = org_settings.get("e2b_template_id")
    e2b_template_id = (
        str(raw_template).strip()
        if isinstance(raw_template, str) and raw_template.strip()
        else None
    )

    raw_url = org_settings.get("remote_sandbox_url")
    remote_url = (
        str(raw_url).strip().rstrip("/")
        if isinstance(raw_url, str) and raw_url.strip()
        else None
    )
    if provider == "remote_http" and remote_url:
        remote_url = validate_remote_sandbox_url(remote_url)

    if org is None:
        return ResolvedSandboxConfig(
            provider=provider,
            api_key=env_fallback_for_sandbox_provider(provider),
            docker_image=docker_image,
            e2b_template_id=e2b_template_id,
            remote_endpoint_url=remote_url,
        )

    api_key = await _retrieve_sandbox_secret(cred_repo, org, provider)
    return ResolvedSandboxConfig(
        provider=provider,
        api_key=api_key,
        docker_image=docker_image,
        e2b_template_id=e2b_template_id,
        remote_endpoint_url=remote_url,
    )


async def build_sandbox_provider_statuses(
    cred_repo: CredentialRepository,
    org: Organization,
) -> tuple[SandboxProviderType, list[SandboxProviderStatus]]:
    """Build non-sensitive status metadata for all supported sandbox runtimes."""
    creds = await cred_repo.list_by_org(org.id)
    by_name: dict[str, CredentialMetadata] = {
        c.name: c for c in creds if c.repo_id is None
    }

    org_settings = org.settings or {}
    docker_image = (
        str(org_settings.get("docker_image")).strip()
        if isinstance(org_settings.get("docker_image"), str)
        and str(org_settings.get("docker_image")).strip()
        else DEFAULT_DOCKER_IMAGE
    )
    template_id = (
        str(org_settings.get("e2b_template_id")).strip()
        if isinstance(org_settings.get("e2b_template_id"), str)
        and str(org_settings.get("e2b_template_id")).strip()
        else None
    )
    endpoint_url = (
        str(org_settings.get("remote_sandbox_url")).strip().rstrip("/")
        if isinstance(org_settings.get("remote_sandbox_url"), str)
        and str(org_settings.get("remote_sandbox_url")).strip()
        else None
    )

    statuses: list[SandboxProviderStatus] = []
    for provider in SUPPORTED_SANDBOX_PROVIDERS:
        cred_name = credential_name_for_sandbox_provider(provider)
        cred_meta = by_name.get(cred_name) if cred_name else None
        has_env = bool(env_fallback_for_sandbox_provider(provider))
        if provider == "docker":
            configured = True
        elif provider == "e2b":
            configured = cred_meta is not None
        else:
            configured = cred_meta is not None and bool(endpoint_url)

        statuses.append(
            SandboxProviderStatus(
                provider=provider,
                label=SANDBOX_PROVIDER_LABELS[provider],
                category="local" if provider == "docker" else "external",
                configured=configured,
                has_env_fallback=has_env,
                key_version=cred_meta.key_version if cred_meta else None,
                updated_at=(
                    cred_meta.updated_at.isoformat()
                    if cred_meta and cred_meta.updated_at
                    else None
                ),
                docker_image=docker_image if provider == "docker" else None,
                template_id=template_id if provider == "e2b" else None,
                endpoint_url=endpoint_url if provider == "remote_http" else None,
            )
        )

    active = resolve_active_sandbox_provider_name(org)
    return active, statuses
