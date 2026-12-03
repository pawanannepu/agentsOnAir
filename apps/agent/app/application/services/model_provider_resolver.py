"""Organization AI model provider configuration and encrypted key resolution."""

from __future__ import annotations

from dataclasses import dataclass
from typing import Literal

from app.application.ports.credential_repository import CredentialRepository
from app.core.config import settings
from app.domain.entities.credential import CredentialMetadata
from app.domain.entities.organization import Organization
from app.domain.exceptions import NotFoundError

AIProvider = Literal["openai", "anthropic", "openrouter"]

SUPPORTED_AI_PROVIDERS: tuple[AIProvider, ...] = (
    "openai",
    "anthropic",
    "openrouter",
)

PROVIDER_LABELS: dict[AIProvider, str] = {
    "openai": "OpenAI",
    "anthropic": "Anthropic",
    "openrouter": "OpenRouter",
}

DEFAULT_MODELS_BY_PROVIDER: dict[AIProvider, str] = {
    "openai": "gpt-4o",
    "anthropic": "claude-sonnet-4",
    "openrouter": "anthropic/claude-sonnet-4",
}

LLM_CREDENTIAL_TYPE = "llm_api_key"


@dataclass(frozen=True, slots=True)
class ResolvedModelConfig:
    """Active provider, model identifier, and decrypted API key for an org."""

    provider: AIProvider
    model: str
    api_key: str | None


@dataclass(frozen=True, slots=True)
class ProviderKeyStatus:
    """Non-sensitive status of an organization's AI provider key."""

    provider: AIProvider
    label: str
    configured: bool
    has_env_fallback: bool
    key_version: int | None
    updated_at: str | None
    default_model: str


def credential_name_for_provider(provider: AIProvider) -> str:
    """Return canonical credential name for an AI provider."""
    return f"llm_api_key:{provider}"


def env_fallback_for_provider(provider: AIProvider) -> str | None:
    """Return process-level environment API key fallback for a provider."""
    if provider == "openai":
        return settings.OPENAI_API_KEY
    if provider == "anthropic":
        return settings.ANTHROPIC_API_KEY
    if provider == "openrouter":
        return settings.OPENROUTER_API_KEY
    return None


def _is_valid_provider(value: object) -> bool:
    return isinstance(value, str) and value in SUPPORTED_AI_PROVIDERS


async def resolve_org_model_config(
    cred_repo: CredentialRepository,
    org: Organization | None,
) -> ResolvedModelConfig:
    """Resolve active AI provider, model, and decrypted API key for an organization."""
    org_settings = org.settings if org is not None else {}
    configured_provider = org_settings.get("llm_provider")
    configured_model = org_settings.get("llm_model")

    if org is None:
        return ResolvedModelConfig(
            provider="anthropic",
            model=DEFAULT_MODELS_BY_PROVIDER["anthropic"],
            api_key=settings.ANTHROPIC_API_KEY,
        )

    if _is_valid_provider(configured_provider):
        provider: AIProvider = configured_provider  # type: ignore[assignment]
        api_key = await _retrieve_key_or_env(cred_repo, org, provider)
        model = (
            str(configured_model).strip()
            if isinstance(configured_model, str) and configured_model.strip()
            else DEFAULT_MODELS_BY_PROVIDER[provider]
        )
        return ResolvedModelConfig(provider=provider, model=model, api_key=api_key)

    # Auto-detect first configured DB key (or env key) when no provider was pinned
    for candidate in ("anthropic", "openai", "openrouter"):
        cand_provider: AIProvider = candidate  # type: ignore[assignment]
        try:
            secret = await cred_repo.retrieve_secret(
                org.id, credential_name_for_provider(cand_provider)
            )
            if secret:
                return ResolvedModelConfig(
                    provider=cand_provider,
                    model=DEFAULT_MODELS_BY_PROVIDER[cand_provider],
                    api_key=secret,
                )
        except NotFoundError:
            continue

    for candidate in ("anthropic", "openai", "openrouter"):
        cand_provider = candidate  # type: ignore[assignment]
        env_key = env_fallback_for_provider(cand_provider)
        if env_key:
            return ResolvedModelConfig(
                provider=cand_provider,
                model=DEFAULT_MODELS_BY_PROVIDER[cand_provider],
                api_key=env_key,
            )

    return ResolvedModelConfig(
        provider="anthropic",
        model=DEFAULT_MODELS_BY_PROVIDER["anthropic"],
        api_key=None,
    )


async def resolve_provider_api_key(
    cred_repo: CredentialRepository,
    org: Organization,
    provider: AIProvider,
) -> str | None:
    """Resolve stored encrypted API key or env fallback for a provider."""
    return await _retrieve_key_or_env(cred_repo, org, provider)


async def _retrieve_key_or_env(
    cred_repo: CredentialRepository,
    org: Organization,
    provider: AIProvider,
) -> str | None:
    try:
        return await cred_repo.retrieve_secret(
            org.id, credential_name_for_provider(provider)
        )
    except NotFoundError:
        return env_fallback_for_provider(provider)


async def build_provider_statuses(
    cred_repo: CredentialRepository,
    org: Organization,
) -> tuple[AIProvider, str, list[ProviderKeyStatus]]:
    """Build safe metadata summary for all supported AI providers."""
    creds = await cred_repo.list_by_org(org.id)
    by_name: dict[str, CredentialMetadata] = {
        c.name: c for c in creds if c.repo_id is None
    }

    statuses: list[ProviderKeyStatus] = []
    for provider in SUPPORTED_AI_PROVIDERS:
        cred_meta = by_name.get(credential_name_for_provider(provider))
        statuses.append(
            ProviderKeyStatus(
                provider=provider,
                label=PROVIDER_LABELS[provider],
                configured=cred_meta is not None,
                has_env_fallback=bool(env_fallback_for_provider(provider)),
                key_version=cred_meta.key_version if cred_meta else None,
                updated_at=(
                    cred_meta.updated_at.isoformat()
                    if cred_meta and cred_meta.updated_at
                    else None
                ),
                default_model="",
            )
        )

    raw_active = org.settings.get("llm_provider")
    if _is_valid_provider(raw_active):
        active_provider: AIProvider = raw_active  # type: ignore[assignment]
    else:
        first_configured: AIProvider | None = next(
            (s.provider for s in statuses if s.configured), None
        )
        first_env: AIProvider | None = next(
            (s.provider for s in statuses if s.has_env_fallback), None
        )
        active_provider = first_configured or first_env or "anthropic"

    raw_model = org.settings.get("llm_model")
    active_model = (
        str(raw_model).strip()
        if isinstance(raw_model, str) and raw_model.strip()
        else ""
    )

    return active_provider, active_model, statuses
