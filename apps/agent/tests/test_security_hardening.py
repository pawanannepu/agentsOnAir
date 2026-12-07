"""Regression tests for the cross-tenant, sandbox-network, SSRF fixes."""

from __future__ import annotations

import uuid
from typing import Any

import httpx
import pytest
from httpx import AsyncClient
from pydantic import ValidationError as PydanticValidationError
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.v1.endpoints.repositories import get_repository_lookup_gateway
from app.application.ports.sandbox import SandboxExecutionResult
from app.application.services.github_token_resolver import resolve_org_github_pat
from app.application.services.sandbox_provider_resolver import (
    validate_docker_image,
    validate_remote_sandbox_url,
)
from app.application.services.sandbox_workspace import SandboxWorkspace
from app.core.config import Settings, settings
from app.core.network_safety import is_public_ip
from app.domain.exceptions import ExternalServiceError, NotFoundError, ValidationError
from app.domain.services.policy_evaluator import EffectiveGuardrailPolicy
from app.infrastructure.db.repositories.repository_repository import (
    SqlAlchemyRepositoryRepository,
)
from app.infrastructure.http.public_transport import (
    BlockedAddressError,
    public_only_transport,
)
from app.infrastructure.sandbox.docker_sandbox import DockerSandboxSession
from app.infrastructure.sandbox.remote_http_sandbox import (
    RemoteHttpSandboxProvider,
    check_remote_http_sandbox,
)
from app.main import app
from tests.auth_test_helpers import (
    create_test_user_and_org,
    generate_ed25519_keypair,
    make_auth_jwt,
)

_PRIV_PEM, _PUB_PEM = generate_ed25519_keypair()


@pytest.fixture(autouse=True)
def _auth_env(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(settings, "AUTH_JWT_PRIVATE_KEY", _PRIV_PEM)
    monkeypatch.setattr(settings, "AUTH_JWT_PUBLIC_KEY", _PUB_PEM)


# --- Operator GitHub token is not shared with arbitrary organizations ---------


class _NoSavedToken:
    async def retrieve_secret(self, org_id: uuid.UUID, name: str) -> str:
        raise NotFoundError("no credential")


class _SavedToken:
    async def retrieve_secret(self, org_id: uuid.UUID, name: str) -> str:
        return "org-own-token"


@pytest.mark.asyncio
async def test_env_github_token_only_for_listed_orgs(monkeypatch: pytest.MonkeyPatch):
    org_id = uuid.uuid4()
    monkeypatch.setattr(settings, "GITHUB_TOKEN", "operator-token")

    monkeypatch.setattr(settings, "GITHUB_TOKEN_ORG_IDS", [])
    assert await resolve_org_github_pat(_NoSavedToken(), org_id) is None  # type: ignore[arg-type]

    monkeypatch.setattr(settings, "GITHUB_TOKEN_ORG_IDS", [str(uuid.uuid4())])
    assert await resolve_org_github_pat(_NoSavedToken(), org_id) is None  # type: ignore[arg-type]

    monkeypatch.setattr(settings, "GITHUB_TOKEN_ORG_IDS", [str(org_id)])
    assert (
        await resolve_org_github_pat(_NoSavedToken(), org_id)  # type: ignore[arg-type]
        == "operator-token"
    )

    # An organization's own token always wins.
    monkeypatch.setattr(settings, "GITHUB_TOKEN_ORG_IDS", [])
    assert (
        await resolve_org_github_pat(_SavedToken(), org_id)  # type: ignore[arg-type]
        == "org-own-token"
    )


def test_settings_refuse_unsafe_combinations():
    with pytest.raises(PydanticValidationError, match="AUTH_ALLOW_SIGNUP"):
        Settings(GITHUB_TOKEN_ORG_IDS=["*"], AUTH_ALLOW_SIGNUP=True)
    Settings(GITHUB_TOKEN_ORG_IDS=["*"], AUTH_ALLOW_SIGNUP=False)
    with pytest.raises(PydanticValidationError, match="not an organization UUID"):
        Settings(GITHUB_TOKEN_ORG_IDS=["acme"])
    with pytest.raises(PydanticValidationError, match="GITHUB_WEBHOOK_SECRET"):
        Settings(
            ENVIRONMENT="production",
            AUTH_SECRET="a-real-secret",
            CREDENTIALS_ENCRYPTION_KEY="cmVhbC1rZXk=",
        )


# --- Repository connect binds GitHub ids only after verified push access ------


class _FakeLookup:
    def __init__(
        self,
        repo: dict[str, Any] | None,
        installation: int | None = 555,
        error: bool = False,
    ) -> None:
        self.repo = repo
        self.installation = installation
        self.error = error
        self.tokens: list[str | None] = []

    async def get_repository(
        self, repo_full_name: str, token: str | None
    ) -> dict[str, Any] | None:
        self.tokens.append(token)
        if self.error:
            raise ExternalServiceError("GitHub is unreachable")
        return self.repo

    async def find_repository_installation(self, repo_full_name: str) -> int | None:
        return self.installation


async def _admin(db_session: AsyncSession) -> tuple[Any, dict[str, str]]:
    user, org, _m, sess = await create_test_user_and_org(
        db_session,
        org_name="Connect Org",
        org_slug=f"connect-{uuid.uuid4().hex[:8]}",
    )
    await db_session.commit()
    token = make_auth_jwt(
        _PRIV_PEM,
        user_id=user.id,
        session_id=sess.id,
        org_id=org.id,
        org_role="org:admin",
    )
    return org, {"Authorization": f"Bearer {token}"}


async def _connect(
    client: AsyncClient,
    headers: dict[str, str],
    lookup: _FakeLookup,
    body: dict[str, Any],
) -> httpx.Response:
    app.dependency_overrides[get_repository_lookup_gateway] = lambda: lookup
    try:
        return await client.post("/api/v1/repositories", headers=headers, json=body)
    finally:
        app.dependency_overrides.pop(get_repository_lookup_gateway, None)


@pytest.mark.asyncio
async def test_connect_ignores_client_ids_and_rejects_unknown_repos(
    client: AsyncClient,
    db_session: AsyncSession,
    monkeypatch: pytest.MonkeyPatch,
):
    monkeypatch.setattr(settings, "GITHUB_TOKEN", "operator-token")
    monkeypatch.setattr(settings, "GITHUB_TOKEN_ORG_IDS", [])
    org, headers = await _admin(db_session)

    missing = await _connect(
        client, headers, _FakeLookup(None), {"full_name": "victim/private-repo"}
    )
    assert missing.status_code == 422

    # Public repo, no org token: connected, but no webhook routing or App binding,
    # whatever ids the client sends, and the operator token is never used.
    lookup = _FakeLookup({"id": 4242, "private": False}, installation=999)
    resp = await _connect(
        client,
        headers,
        lookup,
        {
            "full_name": "victim/public-repo",
            "github_installation_id": 999,
            "github_repo_id": 4242,
        },
    )
    assert resp.status_code == 201, resp.text
    assert lookup.tokens == [None]
    repo = await SqlAlchemyRepositoryRepository(db_session).get_by_id(
        org.id, uuid.UUID(resp.json()["id"])
    )
    assert repo.github_installation_id == 0
    assert repo.github_repo_id != 4242
    assert repo.is_private is False


@pytest.mark.asyncio
async def test_connect_binds_installation_after_push_access(
    client: AsyncClient,
    db_session: AsyncSession,
    monkeypatch: pytest.MonkeyPatch,
):
    monkeypatch.setattr(settings, "GITHUB_TOKEN", "operator-token")
    org, headers = await _admin(db_session)
    monkeypatch.setattr(settings, "GITHUB_TOKEN_ORG_IDS", [str(org.id)])

    lookup = _FakeLookup(
        {"id": 7777, "private": True, "permissions": {"push": True}}, installation=31
    )
    resp = await _connect(client, headers, lookup, {"full_name": "acme/widgets"})
    assert resp.status_code == 201, resp.text
    assert lookup.tokens == ["operator-token"]
    repo = await SqlAlchemyRepositoryRepository(db_session).get_by_id(
        org.id, uuid.UUID(resp.json()["id"])
    )
    assert (repo.github_repo_id, repo.github_installation_id) == (7777, 31)


# --- Docker sandbox network is cut fail-closed ---------------------------------


class _Proc:
    def __init__(self, returncode: int) -> None:
        self.returncode = returncode

    async def communicate(self) -> tuple[bytes, bytes]:
        return b"", b"boom" if self.returncode else b""


def _docker_session(tmp_path: Any, *, network_allowed: bool) -> DockerSandboxSession:
    return DockerSandboxSession(
        "sbx",
        str(tmp_path),
        container_name="aon_sbx_x",
        network_allowed=network_allowed,
    )


@pytest.mark.asyncio
@pytest.mark.parametrize(
    ("mode", "domains", "network_allowed", "expect_disconnect"),
    [
        ("off_after_install", [], True, True),
        ("allowlist", [], True, True),
        ("allowlist", ["registry.npmjs.org"], True, True),
        ("unrestricted", [], False, True),
        ("unrestricted", [], True, False),
    ],
)
async def test_docker_restrict_network_modes(
    tmp_path: Any,
    monkeypatch: pytest.MonkeyPatch,
    mode: str,
    domains: list[str],
    network_allowed: bool,
    expect_disconnect: bool,
):
    calls: list[tuple[str, ...]] = []

    async def fake_exec(*args: str, **_kw: Any) -> _Proc:
        calls.append(args)
        return _Proc(0)

    monkeypatch.setattr("asyncio.create_subprocess_exec", fake_exec)
    session = _docker_session(tmp_path, network_allowed=network_allowed)
    await session.restrict_network(mode, domains)
    disconnects = [c for c in calls if c[:3] == ("docker", "network", "disconnect")]
    assert bool(disconnects) is expect_disconnect
    assert session.network_restricted is expect_disconnect


@pytest.mark.asyncio
async def test_docker_restrict_network_fails_closed(
    tmp_path: Any, monkeypatch: pytest.MonkeyPatch
):
    async def failing_exec(*_args: str, **_kw: Any) -> _Proc:
        return _Proc(1)

    monkeypatch.setattr("asyncio.create_subprocess_exec", failing_exec)
    session = _docker_session(tmp_path, network_allowed=True)
    with pytest.raises(ExternalServiceError, match="network"):
        await session.restrict_network("off_after_install", [])


class _RecordingSession:
    """Sandbox session stub that records the order of network and commands."""

    allows_networked_setup = False

    def __init__(self) -> None:
        self.events: list[str] = []

    async def execute_command(
        self, command: str, timeout_seconds: float = 120.0, env: Any = None
    ) -> SandboxExecutionResult:
        self.events.append(f"exec:{command}")
        return SandboxExecutionResult(exit_code=0, stdout="", stderr="")

    async def restrict_network(self, mode: str, allowed_domains: Any = None) -> None:
        self.events.append(f"restrict:{mode}")


@pytest.mark.asyncio
async def test_install_runs_offline_when_provider_cannot_isolate_network():
    session = _RecordingSession()
    workspace = SandboxWorkspace(
        session,  # type: ignore[arg-type]
        uuid.uuid4(),
        policy=EffectiveGuardrailPolicy(network_egress_mode="unrestricted"),
    )
    await workspace.init_workspace(None, install_command="npm install")
    first_restrict = session.events.index("restrict:off_after_install")
    install = session.events.index("exec:npm install")
    assert first_restrict < install


def test_docker_image_allowlist(monkeypatch: pytest.MonkeyPatch):
    monkeypatch.setattr(settings, "SANDBOX_DOCKER_IMAGE_ALLOWLIST", ["python:*"])
    assert validate_docker_image("python:3.12-slim") == "python:3.12-slim"
    assert validate_docker_image("docker.io/library/python:3.12") == (
        "docker.io/library/python:3.12"
    )
    assert validate_docker_image(None) == "node:22-bookworm"
    with pytest.raises(ValidationError, match="allowed list"):
        validate_docker_image("attacker/entrypoint-image:latest")


# --- Custom Remote HTTP sandbox URL cannot target internal hosts ---------------


@pytest.mark.parametrize(
    "url",
    [
        "http://127.0.0.1:8080",
        "http://localhost:8080",
        "http://169.254.169.254/latest",
        "http://10.0.0.5:8080/admin",
        "http://[::1]:8080",
        "http://[::ffff:127.0.0.1]",
        "http://100.64.0.1",
        "http://redis:6379",
        "http://metadata.google.internal",
        "https://sandbox.example.com/run?x=",
        "https://sandbox.example.com/run#frag",
    ],
)
def test_remote_sandbox_url_rejects_internal_targets(url: str):
    with pytest.raises(ValidationError):
        validate_remote_sandbox_url(url)


def test_remote_sandbox_url_allows_public_and_allowlisted_hosts(
    monkeypatch: pytest.MonkeyPatch,
):
    assert validate_remote_sandbox_url("https://sandbox.example.com/api/") == (
        "https://sandbox.example.com/api"
    )
    monkeypatch.setattr(settings, "REMOTE_SANDBOX_PRIVATE_HOST_ALLOWLIST", ["10.0.0.5"])
    assert validate_remote_sandbox_url("http://10.0.0.5:8080") == (
        "http://10.0.0.5:8080"
    )


def test_public_ip_classification():
    for ip in (
        "127.0.0.1",
        "10.1.2.3",
        "172.17.0.1",
        "192.168.1.1",
        "169.254.169.254",
        "100.64.0.1",
        "0.0.0.0",
        "::1",
        "fe80::1",
        "fd00::1",
        "::ffff:10.0.0.1",
        "224.0.0.1",
    ):
        assert not is_public_ip(ip), ip
    assert is_public_ip("1.1.1.1")
    assert is_public_ip("2606:4700:4700::1111")


@pytest.mark.asyncio
async def test_public_transport_blocks_hostnames_resolving_to_loopback():
    async with httpx.AsyncClient(transport=public_only_transport()) as client:
        with pytest.raises(httpx.ConnectError) as info:
            await client.get("http://localhost:9/health")
    assert isinstance(info.value.__cause__, BlockedAddressError)

    ok, message = await check_remote_http_sandbox("http://localhost:9", "token")
    assert not ok
    assert "private or reserved" in message


@pytest.mark.asyncio
async def test_remote_sandbox_errors_do_not_echo_response_bodies():
    def handler(request: httpx.Request) -> httpx.Response:
        return httpx.Response(500, text="internal-secret-banner v1.2.3")

    provider = RemoteHttpSandboxProvider(
        "https://sandbox.example.com", "token", transport=httpx.MockTransport(handler)
    )
    with pytest.raises(ExternalServiceError) as info:
        await provider.create_sandbox(uuid.uuid4(), uuid.uuid4())
    assert "internal-secret-banner" not in info.value.message
