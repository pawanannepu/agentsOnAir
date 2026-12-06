"""Sandbox provider factory routing configuration to concrete providers."""

from app.application.ports.sandbox import SandboxProvider
from app.application.services.sandbox_provider_resolver import ResolvedSandboxConfig
from app.core.config import settings
from app.infrastructure.sandbox.docker_sandbox import (
    DEFAULT_DOCKER_IMAGE,
    DockerSandboxProvider,
)
from app.infrastructure.sandbox.e2b_sandbox import E2BSandboxProvider
from app.infrastructure.sandbox.mock_sandbox import MockSandboxProvider
from app.infrastructure.sandbox.remote_http_sandbox import RemoteHttpSandboxProvider


def get_sandbox_provider(
    provider_name: str | None = None,
    *,
    sandbox_config: ResolvedSandboxConfig | None = None,
) -> SandboxProvider:
    """Return configured sandbox provider based on org config or process settings."""
    if sandbox_config is not None:
        if sandbox_config.provider == "e2b":
            return E2BSandboxProvider(
                api_key=sandbox_config.api_key,
                template_id=sandbox_config.e2b_template_id,
                require_api_key=True,
            )
        if sandbox_config.provider == "remote_http":
            return RemoteHttpSandboxProvider(
                endpoint_url=sandbox_config.remote_endpoint_url,
                bearer_token=sandbox_config.api_key,
            )
        return DockerSandboxProvider(
            image=sandbox_config.docker_image or DEFAULT_DOCKER_IMAGE,
            use_container=True,
        )

    chosen = (provider_name or settings.SANDBOX_PROVIDER).lower()
    if chosen == "e2b":
        return E2BSandboxProvider(api_key=settings.E2B_API_KEY)
    if chosen == "docker":
        return DockerSandboxProvider()
    if chosen == "remote_http":
        return RemoteHttpSandboxProvider(endpoint_url=None, bearer_token=None)
    return MockSandboxProvider()
