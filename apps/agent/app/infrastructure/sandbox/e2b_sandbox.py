"""E2B hardware microVM sandbox provider with timeout and network egress controls."""

import logging
import posixpath
import shlex
import time
import uuid
from collections.abc import Sequence
from typing import Any

import httpx

from app.application.ports.sandbox import (
    SandboxExecutionResult,
    SandboxProvider,
    SandboxSession,
)
from app.domain.exceptions import ExternalServiceError, GuardrailBlockedError
from app.infrastructure.sandbox.mock_sandbox import (
    MockSandboxProvider,
    collect_workspace_diff,
)

logger = logging.getLogger(__name__)

E2B_WORKDIR = "/home/user/workspace"
E2B_API_BASE_URL = "https://api.e2b.app"


async def check_e2b_connection(
    api_key: str | None,
    template_id: str | None = None,
    transport: httpx.AsyncBaseTransport | None = None,
) -> tuple[bool, str]:
    """Validate an E2B API key against the E2B control plane."""
    cleaned = (api_key or "").strip()
    if not cleaned:
        return (
            False,
            "No E2B API key configured. Save an E2B API key in Settings "
            "or set E2B_API_KEY.",
        )

    client_kwargs: dict[str, Any] = {"timeout": 10.0}
    if transport is not None:
        client_kwargs["transport"] = transport

    try:
        async with httpx.AsyncClient(**client_kwargs) as client:
            resp = await client.get(
                f"{E2B_API_BASE_URL}/sandboxes",
                headers={"X-API-Key": cleaned},
            )
    except httpx.HTTPError as exc:
        return False, f"Unable to reach E2B API ({E2B_API_BASE_URL}): {exc}"

    if resp.status_code in (401, 403):
        return False, "E2B rejected the configured API key (401 Unauthorized)."
    if resp.status_code >= 400:
        return (
            False,
            f"E2B API returned HTTP {resp.status_code} while verifying API key.",
        )

    suffix = f" (template '{template_id}')" if template_id else ""
    return True, f"E2B API key verified against api.e2b.app{suffix}."


class E2BSandboxSession(SandboxSession):
    """E2B sandbox session supporting live timeout extension and network isolation."""

    def __init__(
        self,
        delegate: SandboxSession,
        e2b_client: Any = None,
        timeout_seconds: int = 600,
        network_egress_mode: str = "off_after_install",
        allowed_egress_domains: Sequence[str] | None = None,
    ) -> None:
        self._delegate = delegate
        self._e2b_client = e2b_client
        self._timeout_seconds = timeout_seconds
        self._timeout_extensions: list[int] = []
        self._network_egress_mode = network_egress_mode
        self._allowed_egress_domains = list(allowed_egress_domains or [])
        self._network_restricted = False

    @property
    def id(self) -> str:
        return self._delegate.id

    @property
    def provider(self) -> str:
        return "e2b" if self._e2b_client is not None else self._delegate.provider

    @property
    def timeout_seconds(self) -> int:
        return self._timeout_seconds

    @property
    def timeout_extensions(self) -> list[int]:
        return list(self._timeout_extensions)

    @property
    def network_egress_mode(self) -> str:
        return self._network_egress_mode

    @property
    def allowed_egress_domains(self) -> list[str]:
        return list(self._allowed_egress_domains)

    @property
    def network_restricted(self) -> bool:
        return self._network_restricted

    async def execute_command(
        self,
        command: str,
        timeout_seconds: float = 120.0,
        env: dict[str, str] | None = None,
    ) -> SandboxExecutionResult:
        return await self._delegate.execute_command(
            command, timeout_seconds=timeout_seconds, env=env
        )

    async def read_file(self, path: str) -> str:
        return await self._delegate.read_file(path)

    async def write_file(self, path: str, content: str) -> None:
        await self._delegate.write_file(path, content)

    async def list_files(self, directory: str = ".") -> list[str]:
        return await self._delegate.list_files(directory)

    async def get_diff(self) -> str:
        return await self._delegate.get_diff()

    async def extend_timeout(self, timeout_seconds: int) -> None:
        """Extend E2B microVM timeout (e.g., to 15 minutes during awaiting_input)."""
        self._timeout_seconds = timeout_seconds
        self._timeout_extensions.append(timeout_seconds)
        if self._e2b_client is not None and hasattr(self._e2b_client, "set_timeout"):
            await self._e2b_client.set_timeout(timeout_seconds)
        await self._delegate.extend_timeout(timeout_seconds)
        logger.info(
            "Extended sandbox %s timeout to %s seconds",
            self.id,
            timeout_seconds,
        )

    async def restrict_network(
        self,
        mode: str,
        allowed_domains: Sequence[str] | None = None,
    ) -> None:
        """Enforce network egress policy on E2B sandbox after workspace setup."""
        domains = list(allowed_domains or [])
        self._network_egress_mode = mode
        self._allowed_egress_domains = domains
        self._network_restricted = mode in ("off_after_install", "allowlist")

        if self._e2b_client is not None and hasattr(
            self._e2b_client, "set_network_rules"
        ):
            if mode == "off_after_install" or (
                mode == "allowlist" and len(domains) == 0
            ):
                await self._e2b_client.set_network_rules(
                    allow_out=[], deny_out=["0.0.0.0/0"]
                )
            elif mode == "allowlist":
                await self._e2b_client.set_network_rules(
                    allow_out=domains, deny_out=["0.0.0.0/0"]
                )
            else:
                await self._e2b_client.set_network_rules(
                    allow_out=["0.0.0.0/0"], deny_out=[]
                )

        await self._delegate.restrict_network(mode, domains)

    async def terminate(self) -> None:
        if self._e2b_client is not None and hasattr(self._e2b_client, "kill"):
            await self._e2b_client.kill()
        await self._delegate.terminate()


class RemoteE2BSandboxSession(SandboxSession):
    """Live E2B cloud microVM session backed by e2b.AsyncSandbox."""

    def __init__(
        self,
        sandbox: Any,
        workdir: str = E2B_WORKDIR,
        timeout_seconds: int = 600,
        network_egress_mode: str = "off_after_install",
        allowed_egress_domains: Sequence[str] | None = None,
    ) -> None:
        self._sandbox = sandbox
        self._workdir = workdir
        self._active = True
        self._timeout_seconds = timeout_seconds
        self._timeout_extensions: list[int] = []
        self._network_egress_mode = network_egress_mode
        self._allowed_egress_domains = list(allowed_egress_domains or [])
        self._network_restricted = False

    @property
    def id(self) -> str:
        return str(self._sandbox.sandbox_id)

    @property
    def provider(self) -> str:
        return "e2b"

    @property
    def timeout_seconds(self) -> int:
        return self._timeout_seconds

    @property
    def network_egress_mode(self) -> str:
        return self._network_egress_mode

    @property
    def network_restricted(self) -> bool:
        return self._network_restricted

    def _resolve_path(self, path: str) -> str:
        cleaned = path.lstrip("/")
        joined = posixpath.normpath(posixpath.join(self._workdir, cleaned))
        if joined != self._workdir and not joined.startswith(self._workdir + "/"):
            raise GuardrailBlockedError(
                f"Path '{path}' escapes sandbox workspace",
                reason="path_traversal_blocked",
            )
        rel = posixpath.relpath(joined, self._workdir)
        if rel == ".git/config":
            raise GuardrailBlockedError(
                "Modifying '.git/config' inside sandbox is blocked.",
                reason="protected_git_config",
            )
        return joined

    async def execute_command(
        self,
        command: str,
        timeout_seconds: float = 120.0,
        env: dict[str, str] | None = None,
    ) -> SandboxExecutionResult:
        if not self._active:
            raise RuntimeError("Sandbox session has been terminated")

        from e2b.sandbox.commands.command_handle import CommandExitException

        start = time.monotonic()
        try:
            result = await self._sandbox.commands.run(
                command,
                cwd=self._workdir,
                envs=env,
                timeout=timeout_seconds,
            )
            return SandboxExecutionResult(
                exit_code=int(getattr(result, "exit_code", 0) or 0),
                stdout=str(getattr(result, "stdout", "") or ""),
                stderr=str(getattr(result, "stderr", "") or ""),
                duration_seconds=time.monotonic() - start,
            )
        except CommandExitException as exc:
            return SandboxExecutionResult(
                exit_code=int(exc.exit_code),
                stdout=str(exc.stdout or ""),
                stderr=str(exc.stderr or exc.error or ""),
                duration_seconds=time.monotonic() - start,
            )
        except TimeoutError:
            return SandboxExecutionResult(
                exit_code=124,
                stdout="",
                stderr=f"Command timed out after {timeout_seconds} seconds",
                duration_seconds=time.monotonic() - start,
            )
        except Exception as exc:
            raise ExternalServiceError(
                f"E2B sandbox command execution failed: {exc}"
            ) from exc

    async def read_file(self, path: str) -> str:
        if not self._active:
            raise RuntimeError("Sandbox session has been terminated")
        abs_path = self._resolve_path(path)
        content = await self._sandbox.files.read(abs_path)
        return str(content)

    async def write_file(self, path: str, content: str) -> None:
        if not self._active:
            raise RuntimeError("Sandbox session has been terminated")
        abs_path = self._resolve_path(path)
        parent = posixpath.dirname(abs_path)
        if parent and parent != self._workdir:
            await self.execute_command(f"mkdir -p {shlex.quote(parent)}")
        await self._sandbox.files.write(abs_path, content)

    async def list_files(self, directory: str = ".") -> list[str]:
        if not self._active:
            raise RuntimeError("Sandbox session has been terminated")
        target = self._resolve_path(directory)
        res = await self.execute_command(
            f"find {shlex.quote(target)} -type f -not -path '*/.git/*' | sort"
        )
        if res.exit_code != 0:
            return []
        files: list[str] = []
        for line in res.stdout.splitlines():
            trimmed = line.strip()
            if not trimmed:
                continue
            rel = posixpath.relpath(trimmed, self._workdir)
            files.append(rel)
        return sorted(files)

    async def get_diff(self) -> str:
        if not self._active:
            raise RuntimeError("Sandbox session has been terminated")
        return await collect_workspace_diff(self.execute_command)

    async def extend_timeout(self, timeout_seconds: int) -> None:
        if not self._active:
            raise RuntimeError("Sandbox session has been terminated")
        self._timeout_seconds = timeout_seconds
        self._timeout_extensions.append(timeout_seconds)
        if hasattr(self._sandbox, "set_timeout"):
            await self._sandbox.set_timeout(timeout_seconds)

    async def restrict_network(
        self,
        mode: str,
        allowed_domains: Sequence[str] | None = None,
    ) -> None:
        if not self._active:
            raise RuntimeError("Sandbox session has been terminated")
        domains = list(allowed_domains or [])
        self._network_egress_mode = mode
        self._allowed_egress_domains = domains
        self._network_restricted = mode in ("off_after_install", "allowlist")

        if hasattr(self._sandbox, "update_network"):
            if mode == "off_after_install" or (
                mode == "allowlist" and len(domains) == 0
            ):
                await self._sandbox.update_network(
                    {"allow_out": [], "deny_out": ["0.0.0.0/0"]}
                )
            elif mode == "allowlist":
                await self._sandbox.update_network(
                    {"allow_out": domains, "deny_out": ["0.0.0.0/0"]}
                )
            else:
                await self._sandbox.update_network(
                    {"allow_out": ["0.0.0.0/0"], "deny_out": []}
                )

    async def terminate(self) -> None:
        if self._active:
            self._active = False
            if hasattr(self._sandbox, "kill"):
                await self._sandbox.kill()


class E2BSandboxProvider(SandboxProvider):
    """E2B hardware microVM provider with live AsyncSandbox or local test fallback."""

    def __init__(
        self,
        api_key: str | None = None,
        template_id: str | None = None,
        sandbox_factory: Any = None,
        require_api_key: bool = False,
    ) -> None:
        self._api_key = (api_key or "").strip() or None
        self._template_id = (template_id or "").strip() or None
        self._sandbox_factory = sandbox_factory
        self._require_api_key = require_api_key
        self._mock_fallback = MockSandboxProvider()

    @property
    def api_key(self) -> str | None:
        return self._api_key

    @property
    def template_id(self) -> str | None:
        return self._template_id

    async def create_sandbox(
        self,
        org_id: uuid.UUID,
        task_id: uuid.UUID,
        memory_limit_mb: int = 2048,
        timeout_seconds: int = 600,
        network_egress_mode: str = "off_after_install",
        allowed_egress_domains: Sequence[str] | None = None,
    ) -> SandboxSession:
        if self._api_key is None and self._sandbox_factory is None:
            if self._require_api_key:
                raise ExternalServiceError(
                    "E2B sandbox provider is selected, but no E2B API key is "
                    "configured. Save your E2B key in Settings or switch to "
                    "Local Docker."
                )
            delegate = await self._mock_fallback.create_sandbox(
                org_id=org_id,
                task_id=task_id,
                memory_limit_mb=memory_limit_mb,
                timeout_seconds=timeout_seconds,
                network_egress_mode=network_egress_mode,
                allowed_egress_domains=allowed_egress_domains,
            )
            return E2BSandboxSession(
                delegate=delegate,
                e2b_client=None,
                timeout_seconds=timeout_seconds,
                network_egress_mode=network_egress_mode,
                allowed_egress_domains=allowed_egress_domains,
            )

        factory_fn = self._sandbox_factory
        if factory_fn is None:
            from e2b import AsyncSandbox

            factory_fn = AsyncSandbox.create

        create_kwargs: dict[str, Any] = {
            "timeout": timeout_seconds,
            "metadata": {"org_id": str(org_id), "task_id": str(task_id)},
        }
        if self._api_key:
            create_kwargs["api_key"] = self._api_key
        if self._template_id:
            create_kwargs["template"] = self._template_id
        if memory_limit_mb > 0:
            create_kwargs["memory_mb"] = memory_limit_mb

        try:
            sandbox = await factory_fn(**create_kwargs)
        except Exception as exc:
            raise ExternalServiceError(
                f"Failed to provision E2B microVM sandbox: {exc}"
            ) from exc

        session = RemoteE2BSandboxSession(
            sandbox=sandbox,
            timeout_seconds=timeout_seconds,
            network_egress_mode=network_egress_mode,
            allowed_egress_domains=allowed_egress_domains,
        )
        try:
            await session.execute_command(f"mkdir -p {shlex.quote(E2B_WORKDIR)}")
            await session.execute_command("git init")
            await session.execute_command("git config user.name 'agentsonair[bot]'")
            await session.execute_command("git config user.email 'bot@agentsonair.dev'")
        except Exception:
            await session.terminate()
            raise

        return session
