"""Tests for Local Docker, E2B BYOK, Custom Remote HTTP sandboxes & API endpoints."""

from __future__ import annotations

import json
import uuid
from types import SimpleNamespace
from typing import Any

import httpx
import pytest
from e2b.sandbox.commands.command_handle import CommandExitException
from httpx import AsyncClient
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.application.services.sandbox_provider_resolver import (
    resolve_org_sandbox_config,
    validate_docker_image,
    validate_remote_sandbox_url,
)
from app.core.config import settings
from app.domain.exceptions import (
    ExternalServiceError,
    GuardrailBlockedError,
    ValidationError,
)
from app.infrastructure.db.models.credential import CredentialModel
from app.infrastructure.db.repositories.credential_repository import (
    SqlAlchemyCredentialRepository,
)
from app.infrastructure.db.repositories.organization_repository import (
    SqlAlchemyOrganizationRepository,
)
from app.infrastructure.sandbox.docker_sandbox import (
    DockerSandboxProvider,
    check_docker_daemon,
)
from app.infrastructure.sandbox.e2b_sandbox import (
    E2BSandboxProvider,
    check_e2b_connection,
)
from app.infrastructure.sandbox.factory import get_sandbox_provider
from app.infrastructure.sandbox.remote_http_sandbox import (
    RemoteHttpSandboxProvider,
    check_remote_http_sandbox,
)
from tests.auth_test_helpers import (
    add_test_member,
    create_test_user_and_org,
    generate_ed25519_keypair,
    make_auth_jwt,
)

_PRIV_PEM, _PUB_PEM = generate_ed25519_keypair()


@pytest.fixture(autouse=True)
def _configure_auth_and_env(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(settings, "AUTH_JWT_PUBLIC_KEY", _PUB_PEM)
    monkeypatch.setattr(settings, "E2B_API_KEY", None)
    monkeypatch.setattr(settings, "SANDBOX_PROVIDER", "docker")


def _auth_headers(
    org_id: uuid.UUID,
    *,
    user_id: uuid.UUID,
    session_id: uuid.UUID,
    org_role: str = "org:admin",
) -> dict[str, str]:
    token = make_auth_jwt(
        _PRIV_PEM,
        user_id=user_id,
        session_id=session_id,
        org_id=org_id,
        org_role=org_role,
    )
    return {"Authorization": f"Bearer {token}"}


@pytest.mark.asyncio
async def test_docker_container_mode_lifecycle(monkeypatch: pytest.MonkeyPatch):
    """DockerSandboxProvider(use_container=True) uses isolated docker run/exec/rm."""
    calls: list[tuple[str, ...]] = []

    class FakeProc:
        def __init__(self, returncode: int = 0, stdout: bytes = b"ok\n") -> None:
            self.returncode = returncode
            self._stdout = stdout

        async def communicate(self) -> tuple[bytes, bytes]:
            return self._stdout, b""

    async def fake_exec(*args: str, **_kwargs: Any) -> FakeProc:
        calls.append(tuple(args))
        return FakeProc(returncode=0, stdout=b"container-ok\n")

    monkeypatch.setattr("asyncio.create_subprocess_exec", fake_exec)

    provider = DockerSandboxProvider(image="python:3.12-slim", use_container=True)
    session = await provider.create_sandbox(
        uuid.uuid4(),
        uuid.uuid4(),
        memory_limit_mb=1024,
    )
    try:
        assert session.provider == "docker"
        res = await session.execute_command("pytest -q")
        assert res.exit_code == 0
        assert "container-ok" in res.stdout

        await session.restrict_network("off_after_install")
    finally:
        await session.terminate()

    flat_cmds = [" ".join(cmd) for cmd in calls]
    assert any(
        "docker run -d --rm --name" in cmd
        and "--entrypoint sleep" in cmd
        and "--user " in cmd
        and "python:3.12-slim infinity" in cmd
        for cmd in flat_cmds
    )
    assert any("docker exec" in cmd and "pytest -q" in cmd for cmd in flat_cmds)
    assert any("docker network disconnect --force bridge" in cmd for cmd in flat_cmds)
    assert any("docker rm -f" in cmd for cmd in flat_cmds)


@pytest.mark.asyncio
async def test_docker_container_mode_fails_closed_when_daemon_missing(
    monkeypatch: pytest.MonkeyPatch,
):
    """Container mode raises ExternalServiceError instead of silent host execution."""

    async def missing_docker(*_args: str, **_kwargs: Any):
        raise FileNotFoundError("docker not found")

    monkeypatch.setattr("asyncio.create_subprocess_exec", missing_docker)

    provider = DockerSandboxProvider(use_container=True)
    with pytest.raises(ExternalServiceError, match="Local Docker CLI is not installed"):
        await provider.create_sandbox(uuid.uuid4(), uuid.uuid4())

    ok, msg = await check_docker_daemon()
    assert ok is False
    assert "not installed" in msg


@pytest.mark.asyncio
async def test_e2b_remote_session_handles_exec_files_network_and_failures():
    """E2BSandboxProvider uses RemoteE2BSandboxSession and fails closed cleanly."""
    with pytest.raises(ExternalServiceError, match="no E2B API key is configured"):
        await E2BSandboxProvider(api_key=None, require_api_key=True).create_sandbox(
            uuid.uuid4(), uuid.uuid4()
        )

    written: dict[str, str] = {}
    commands_run: list[str] = []
    network_updates: list[dict[str, Any]] = []
    timeouts: list[int] = []
    killed = {"flag": False}

    class FakeFiles:
        async def write(self, path: str, content: str) -> None:
            written[path] = content

        async def read(self, path: str) -> str:
            return written[path]

    class FakeCommands:
        async def run(self, cmd: str, **_kwargs: Any) -> Any:
            commands_run.append(cmd)
            if cmd == "pytest fail":
                raise CommandExitException(
                    stdout="1 failed", stderr="assertion", exit_code=1, error=""
                )
            if cmd.startswith("find "):
                return SimpleNamespace(
                    exit_code=0,
                    stdout="/home/user/workspace/src/app.py\n",
                    stderr="",
                )
            return SimpleNamespace(exit_code=0, stdout="passed", stderr="")

    class FakeAsyncSandbox:
        sandbox_id = "e2b_live_vm_42"
        files = FakeFiles()
        commands = FakeCommands()

        async def set_timeout(self, timeout: int) -> None:
            timeouts.append(timeout)

        async def update_network(self, network: dict[str, Any]) -> None:
            network_updates.append(network)

        async def kill(self) -> None:
            killed["flag"] = True

    async def fake_factory(**kwargs: Any) -> FakeAsyncSandbox:
        assert kwargs["api_key"] == "e2b_real_key_123"
        assert kwargs["template"] == "custom-node-22"
        return FakeAsyncSandbox()

    provider = E2BSandboxProvider(
        api_key="e2b_real_key_123",
        template_id="custom-node-22",
        sandbox_factory=fake_factory,
    )
    session = await provider.create_sandbox(uuid.uuid4(), uuid.uuid4())
    try:
        assert session.id == "e2b_live_vm_42"
        assert session.provider == "e2b"

        await session.write_file("src/app.py", "print('hi')\n")
        assert await session.read_file("src/app.py") == "print('hi')\n"

        with pytest.raises(GuardrailBlockedError):
            await session.write_file("../escape.txt", "bad")

        fail_res = await session.execute_command("pytest fail")
        assert fail_res.exit_code == 1
        assert fail_res.stdout == "1 failed"

        await session.extend_timeout(900)
        assert timeouts == [900]

        await session.restrict_network("allowlist", ["registry.npmjs.org"])
        assert network_updates == [
            {"allow_out": ["registry.npmjs.org"], "deny_out": ["0.0.0.0/0"]}
        ]
    finally:
        await session.terminate()

    assert killed["flag"] is True


@pytest.mark.asyncio
async def test_e2b_connection_check_with_mock_transport():
    """check_e2b_connection validates key against E2B API."""

    def handler(request: httpx.Request) -> httpx.Response:
        assert request.url.path == "/sandboxes"
        if request.headers.get("X-API-Key") == "valid_e2b_key":
            return httpx.Response(200, json=[])
        return httpx.Response(401, json={"message": "Unauthorized"})

    transport = httpx.MockTransport(handler)
    ok, msg = await check_e2b_connection("valid_e2b_key", transport=transport)
    assert ok is True
    assert "verified" in msg

    bad_ok, bad_msg = await check_e2b_connection("bad_key", transport=transport)
    assert bad_ok is False
    assert "401" in bad_msg


@pytest.mark.asyncio
async def test_remote_http_sandbox_provider_full_lifecycle():
    """RemoteHttpSandboxProvider executes lifecycle via HTTP sandbox API contract."""
    seen: list[tuple[str, str, str]] = []
    files: dict[str, str] = {}

    def handler(request: httpx.Request) -> httpx.Response:
        auth = request.headers.get("Authorization")
        if auth != "Bearer super_secret_token_99":
            return httpx.Response(401, json={"detail": "unauthorized"})

        path = request.url.path
        seen.append((request.method, path, auth))
        body = json.loads(request.content.decode("utf-8")) if request.content else {}

        if request.method == "GET" and path == "/health":
            return httpx.Response(200, json={"status": "ok"})
        if request.method == "POST" and path == "/sandboxes":
            return httpx.Response(201, json={"sandbox_id": "remote_vm_777"})
        if request.method == "POST" and path == "/sandboxes/remote_vm_777/exec":
            return httpx.Response(
                200,
                json={
                    "exit_code": 0,
                    "stdout": f"ran:{body['command']}",
                    "stderr": "",
                    "duration_seconds": 0.05,
                },
            )
        if request.method == "POST" and path == "/sandboxes/remote_vm_777/files/write":
            files[body["path"]] = body["content"]
            return httpx.Response(200, json={"ok": True})
        if request.method == "POST" and path == "/sandboxes/remote_vm_777/files/read":
            return httpx.Response(200, json={"content": files.get(body["path"], "")})
        if request.method == "GET" and path == "/sandboxes/remote_vm_777/files":
            return httpx.Response(200, json={"files": sorted(files.keys())})
        if request.method == "GET" and path == "/sandboxes/remote_vm_777/diff":
            return httpx.Response(200, json={"diff": "--- a/x\n+++ b/x\n+1\n"})
        if request.method == "POST" and path in (
            "/sandboxes/remote_vm_777/timeout",
            "/sandboxes/remote_vm_777/network",
        ):
            return httpx.Response(200, json={"ok": True})
        if request.method == "DELETE" and path == "/sandboxes/remote_vm_777":
            return httpx.Response(204)
        return httpx.Response(404)

    transport = httpx.MockTransport(handler)
    ok, _ = await check_remote_http_sandbox(
        "https://sandbox.example.com", "super_secret_token_99", transport=transport
    )
    assert ok is True

    provider = RemoteHttpSandboxProvider(
        endpoint_url="https://sandbox.example.com",
        bearer_token="super_secret_token_99",
        transport=transport,
    )
    session = await provider.create_sandbox(uuid.uuid4(), uuid.uuid4())
    try:
        assert session.id == "remote_vm_777"
        assert session.provider == "remote_http"
        await session.write_file("hello.py", "print(1)\n")
        assert await session.read_file("hello.py") == "print(1)\n"
        assert await session.list_files() == ["hello.py"]
        exec_res = await session.execute_command("npm test")
        assert exec_res.stdout == "ran:npm test"
        assert "+1" in await session.get_diff()
        await session.extend_timeout(900)
        await session.restrict_network("off_after_install")
        with pytest.raises(GuardrailBlockedError):
            await session.write_file(".git/config", "[core]\n")
    finally:
        await session.terminate()

    assert any(method == "DELETE" for method, _, _ in seen)


def test_sandbox_validation_helpers(monkeypatch: pytest.MonkeyPatch):
    """Validate Docker image and Remote URL rejection rules."""
    assert validate_docker_image("python:3.12-slim") == "python:3.12-slim"
    with pytest.raises(ValidationError):
        validate_docker_image("node:22; rm -rf /")

    # *.internal hosts are refused unless the operator allowlists them.
    with pytest.raises(ValidationError):
        validate_remote_sandbox_url("https://sandbox.internal:8443/")
    monkeypatch.setattr(
        settings, "REMOTE_SANDBOX_PRIVATE_HOST_ALLOWLIST", ["sandbox.internal"]
    )
    assert (
        validate_remote_sandbox_url("https://sandbox.internal:8443/")
        == "https://sandbox.internal:8443"
    )
    with pytest.raises(ValidationError):
        validate_remote_sandbox_url("ftp://sandbox.internal")
    with pytest.raises(ValidationError):
        validate_remote_sandbox_url("https://user:pass@sandbox.internal")


@pytest.mark.asyncio
async def test_sandbox_providers_api_crud_rbac_and_encryption(
    client: AsyncClient,
    db_session: AsyncSession,
    monkeypatch: pytest.MonkeyPatch,
):
    """Admins can configure Docker, E2B BYOK, and Custom Remote HTTP with encryption."""
    admin_u, org, _am, s_admin = await create_test_user_and_org(
        db_session,
        org_name="Sandbox Config Org",
        org_slug=f"sbx-org-{uuid.uuid4().hex[:8]}",
        role="org:admin",
    )
    member_u, _mm, s_member = await add_test_member(
        db_session, org_id=org.id, role="org:member"
    )
    await db_session.commit()

    admin_hdrs = _auth_headers(
        org.id, user_id=admin_u.id, session_id=s_admin.id, org_role="org:admin"
    )
    member_hdrs = _auth_headers(
        org.id, user_id=member_u.id, session_id=s_member.id, org_role="org:member"
    )

    # Member RBAC check
    assert (
        await client.get("/api/v1/organizations/sandbox-providers", headers=member_hdrs)
    ).status_code == 403

    # Initial state defaults to Local Docker
    init_res = await client.get(
        "/api/v1/organizations/sandbox-providers", headers=admin_hdrs
    )
    assert init_res.status_code == 200
    assert init_res.json()["active_provider"] == "docker"

    # Configure Local Docker custom image
    docker_res = await client.put(
        "/api/v1/organizations/sandbox-providers/docker",
        headers=admin_hdrs,
        json={"docker_image": "python:3.12-slim", "set_active": True},
    )
    assert docker_res.status_code == 200
    assert docker_res.json()["docker_image"] == "python:3.12-slim"

    # Configure E2B with encrypted key & optional template
    e2b_secret = "e2b_live_secret_987654"
    e2b_res = await client.put(
        "/api/v1/organizations/sandbox-providers/e2b",
        headers=admin_hdrs,
        json={
            "api_key": e2b_secret,
            "template_id": "tpl-node22",
            "set_active": True,
        },
    )
    assert e2b_res.status_code == 200
    assert e2b_secret not in e2b_res.text
    assert e2b_res.json()["active_provider"] == "e2b"

    # Configure Custom Remote HTTP Sandbox
    remote_token = "bearer_remote_secret_1234"
    remote_res = await client.put(
        "/api/v1/organizations/sandbox-providers/remote_http",
        headers=admin_hdrs,
        json={
            "endpoint_url": "https://runner.example.com/",
            "api_key": remote_token,
            "set_active": True,
        },
    )
    assert remote_res.status_code == 200
    assert remote_token not in remote_res.text
    assert remote_res.json()["active_provider"] == "remote_http"

    # Verify DB ciphertext does not store plaintext & resolver decrypts it
    cred_rows = (
        (
            await db_session.execute(
                select(CredentialModel).where(CredentialModel.org_id == org.id)
            )
        )
        .scalars()
        .all()
    )
    assert len(cred_rows) == 2
    for row in cred_rows:
        assert remote_token not in row.encrypted_data
        assert e2b_secret not in row.encrypted_data

    updated_org = await SqlAlchemyOrganizationRepository(db_session).get_by_id(org.id)
    cfg = await resolve_org_sandbox_config(
        SqlAlchemyCredentialRepository(db_session), updated_org
    )
    assert cfg.provider == "remote_http"
    assert cfg.remote_endpoint_url == "https://runner.example.com"
    assert cfg.api_key == remote_token
    prov = get_sandbox_provider(sandbox_config=cfg)
    assert isinstance(prov, RemoteHttpSandboxProvider)

    # Test health check endpoint using mocked check
    async def fake_check_remote(endpoint: str | None, token: str | None):
        assert endpoint == "https://runner.example.com"
        assert token == remote_token
        return True, "Remote endpoint healthy"

    monkeypatch.setattr(
        "app.api.v1.endpoints.organizations.check_remote_http_sandbox",
        fake_check_remote,
    )
    test_res = await client.post(
        "/api/v1/organizations/sandbox-providers/test",
        headers=admin_hdrs,
        json={"provider": "remote_http"},
    )
    assert test_res.status_code == 200
    assert test_res.json() == {
        "provider": "remote_http",
        "ok": True,
        "message": "Remote endpoint healthy",
    }

    # Deleting active remote_http credential reverts active_provider to docker
    del_res = await client.delete(
        "/api/v1/organizations/sandbox-providers/remote_http",
        headers=admin_hdrs,
    )
    assert del_res.status_code == 200
    assert del_res.json()["active_provider"] == "docker"
