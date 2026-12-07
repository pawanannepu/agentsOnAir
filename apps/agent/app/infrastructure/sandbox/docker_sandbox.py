"""Docker sandbox provider running commands in isolated containers."""

import asyncio
import logging
import os
import posixpath
import shutil
import tempfile
import time
import uuid
from collections.abc import Sequence

from app.application.ports.sandbox import (
    SandboxExecutionResult,
    SandboxProvider,
    SandboxSession,
)
from app.core.config import settings
from app.domain.exceptions import ExternalServiceError, GuardrailBlockedError
from app.infrastructure.sandbox.mock_sandbox import collect_workspace_diff

logger = logging.getLogger(__name__)

DEFAULT_DOCKER_IMAGE = "node:22-bookworm"
CONTAINER_WORKDIR = "/workspace"


def sandbox_container_user() -> str:
    """Return the non-root ``uid:gid`` sandbox containers run as."""
    configured = settings.SANDBOX_DOCKER_USER.strip()
    if configured and configured.split(":", 1)[0] not in ("0", "root"):
        return configured
    uid, gid = os.getuid(), os.getgid()
    return f"{uid}:{gid}" if uid != 0 else "1000:1000"


async def check_docker_daemon(image: str | None = None) -> tuple[bool, str]:
    """Check whether the local Docker daemon is reachable and report status."""
    try:
        proc = await asyncio.create_subprocess_exec(
            "docker",
            "info",
            "--format",
            "{{.ServerVersion}}",
            stdout=asyncio.subprocess.PIPE,
            stderr=asyncio.subprocess.PIPE,
        )
    except FileNotFoundError:
        return False, "Docker CLI binary is not installed or not on PATH."

    try:
        stdout_b, stderr_b = await asyncio.wait_for(proc.communicate(), timeout=8.0)
    except TimeoutError:
        return False, "Timed out checking local Docker daemon (`docker info`)."

    if proc.returncode != 0:
        err = stderr_b.decode("utf-8", errors="replace").strip()
        return False, err or "Local Docker daemon is not running or unreachable."

    version = stdout_b.decode("utf-8", errors="replace").strip() or "unknown"
    target_image = (image or DEFAULT_DOCKER_IMAGE).strip() or DEFAULT_DOCKER_IMAGE
    inspect_proc = await asyncio.create_subprocess_exec(
        "docker",
        "image",
        "inspect",
        target_image,
        stdout=asyncio.subprocess.PIPE,
        stderr=asyncio.subprocess.PIPE,
    )
    _, _ = await inspect_proc.communicate()
    if inspect_proc.returncode == 0:
        return (
            True,
            f"Docker daemon v{version} online; image '{target_image}' cached locally.",
        )
    return (
        True,
        f"Docker daemon v{version} online; image '{target_image}' "
        "will be pulled on first task.",
    )


class DockerSandboxSession(SandboxSession):
    """Docker container sandbox session with optional isolated container execution."""

    def __init__(
        self,
        sandbox_id: str,
        workspace_dir: str,
        container_name: str | None = None,
        timeout_seconds: int = 600,
        network_egress_mode: str = "off_after_install",
        allowed_egress_domains: Sequence[str] | None = None,
        network_allowed: bool = False,
    ) -> None:
        self._id = sandbox_id
        self._workspace_dir = workspace_dir
        self._network_allowed = network_allowed
        self._network_detached = False
        self._meta_dir = tempfile.mkdtemp(prefix=f"aon_docker_meta_{sandbox_id}_")
        self._system_gitconfig = os.path.join(self._meta_dir, "gitconfig")
        with open(self._system_gitconfig, "a", encoding="utf-8"):
            pass
        self._container_name = container_name
        self._active = True
        self._timeout_seconds = timeout_seconds
        self._timeout_extensions: list[int] = []
        self._network_egress_mode = network_egress_mode
        self._allowed_egress_domains = list(allowed_egress_domains or [])
        self._network_restricted = False

    @property
    def id(self) -> str:
        return self._id

    @property
    def provider(self) -> str:
        return "docker"

    @property
    def container_name(self) -> str | None:
        return self._container_name

    @property
    def network_egress_mode(self) -> str:
        return self._network_egress_mode

    @property
    def allowed_egress_domains(self) -> list[str]:
        return list(self._allowed_egress_domains)

    @property
    def network_restricted(self) -> bool:
        return self._network_restricted

    @property
    def allows_networked_setup(self) -> bool:
        """Whether install commands may run before the network is cut."""
        return self._network_allowed or self._container_name is None

    def _resolve_workspace_path(self, path: str) -> str:
        root = os.path.realpath(self._workspace_dir)
        candidate = os.path.realpath(os.path.join(root, path))
        if candidate != root and not candidate.startswith(root + os.sep):
            raise GuardrailBlockedError(
                f"Path '{path}' escapes sandbox workspace",
                reason="path_traversal_blocked",
            )
        rel = os.path.relpath(candidate, root).replace("\\", "/")
        normalized = posixpath.normpath(rel)
        if normalized == ".git/config" or normalized.startswith(".git/"):
            if normalized == ".git/config":
                raise GuardrailBlockedError(
                    "Modifying '.git/config' inside sandbox is blocked.",
                    reason="protected_git_config",
                )
        return candidate

    async def _execute_in_container(
        self,
        command: str,
        timeout_seconds: float,
        env: dict[str, str] | None,
    ) -> SandboxExecutionResult:
        assert self._container_name is not None
        exec_args = [
            "docker",
            "exec",
            "-w",
            CONTAINER_WORKDIR,
            "-e",
            "GIT_CONFIG_SYSTEM=/dev/null",
        ]
        if env:
            for key, value in env.items():
                if key == "GIT_CONFIG_SYSTEM":
                    continue
                exec_args.extend(["-e", f"{key}={value}"])
        exec_args.extend([self._container_name, "sh", "-lc", command])

        start = time.monotonic()
        try:
            process = await asyncio.create_subprocess_exec(
                *exec_args,
                stdout=asyncio.subprocess.PIPE,
                stderr=asyncio.subprocess.PIPE,
            )
            stdout_bytes, stderr_bytes = await asyncio.wait_for(
                process.communicate(), timeout=float(timeout_seconds)
            )
            return SandboxExecutionResult(
                exit_code=process.returncode or 0,
                stdout=stdout_bytes.decode("utf-8", errors="replace"),
                stderr=stderr_bytes.decode("utf-8", errors="replace"),
                duration_seconds=time.monotonic() - start,
            )
        except TimeoutError:
            return SandboxExecutionResult(
                exit_code=124,
                stdout="",
                stderr=f"Command timed out after {timeout_seconds} seconds",
                duration_seconds=time.monotonic() - start,
            )

    async def execute_command(
        self,
        command: str,
        timeout_seconds: float = 120.0,
        env: dict[str, str] | None = None,
    ) -> SandboxExecutionResult:
        if not self._active:
            raise RuntimeError("Sandbox session has been terminated")

        if self._container_name:
            return await self._execute_in_container(
                command, timeout_seconds=timeout_seconds, env=env
            )

        full_env = os.environ.copy()
        full_env["GIT_CONFIG_SYSTEM"] = self._system_gitconfig
        if env:
            full_env.update(env)

        start = time.monotonic()
        try:
            process = await asyncio.create_subprocess_shell(
                command,
                cwd=self._workspace_dir,
                stdout=asyncio.subprocess.PIPE,
                stderr=asyncio.subprocess.PIPE,
                env=full_env,
            )
            stdout_bytes, stderr_bytes = await asyncio.wait_for(
                process.communicate(), timeout=float(timeout_seconds)
            )
            duration = time.monotonic() - start
            return SandboxExecutionResult(
                exit_code=process.returncode or 0,
                stdout=stdout_bytes.decode("utf-8", errors="replace"),
                stderr=stderr_bytes.decode("utf-8", errors="replace"),
                duration_seconds=duration,
            )
        except TimeoutError:
            duration = time.monotonic() - start
            return SandboxExecutionResult(
                exit_code=124,
                stdout="",
                stderr=f"Command timed out after {timeout_seconds} seconds",
                duration_seconds=duration,
            )

    async def read_file(self, path: str) -> str:
        if not self._active:
            raise RuntimeError("Sandbox session has been terminated")
        full_path = self._resolve_workspace_path(path)
        with open(full_path, encoding="utf-8") as f:
            return f.read()

    async def write_file(self, path: str, content: str) -> None:
        if not self._active:
            raise RuntimeError("Sandbox session has been terminated")
        full_path = self._resolve_workspace_path(path)
        os.makedirs(os.path.dirname(full_path), exist_ok=True)
        with open(full_path, "w", encoding="utf-8") as f:
            f.write(content)

    async def list_files(self, directory: str = ".") -> list[str]:
        if not self._active:
            raise RuntimeError("Sandbox session has been terminated")
        target_dir = self._resolve_workspace_path(directory)
        # Relative to the resolved root: on macOS the temp dir (/var/...) is a
        # symlink to /private/var/..., which os.walk reports in resolved form.
        root_dir = os.path.realpath(self._workspace_dir)
        file_list: list[str] = []
        for root, _, files in os.walk(target_dir):
            if ".git" in root.split(os.sep):
                continue
            for name in files:
                rel = os.path.relpath(os.path.join(root, name), root_dir)
                file_list.append(rel)
        return sorted(file_list)

    async def get_diff(self) -> str:
        if not self._active:
            raise RuntimeError("Sandbox session has been terminated")
        return await collect_workspace_diff(self.execute_command)

    @property
    def timeout_seconds(self) -> int:
        return self._timeout_seconds

    async def extend_timeout(self, timeout_seconds: int) -> None:
        if not self._active:
            raise RuntimeError("Sandbox session has been terminated")
        self._timeout_seconds = timeout_seconds
        self._timeout_extensions.append(timeout_seconds)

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
        if not self._container_name:
            self._network_restricted = mode in ("off_after_install", "allowlist")
            return

        # Docker cannot filter by domain or keep a networked container away from
        # the host, so anything but operator-approved "unrestricted" egress
        # detaches the container from every network, and failure is fatal.
        if mode == "unrestricted" and self._network_allowed:
            self._network_restricted = False
            return
        if mode == "allowlist" and domains:
            logger.warning(
                "Docker sandbox %s cannot enforce a domain allowlist; "
                "disabling all network access instead.",
                self._container_name,
            )
        await self._detach_all_networks()
        self._network_restricted = True

    async def _detach_all_networks(self) -> None:
        assert self._container_name is not None
        if self._network_detached:
            return
        proc = await asyncio.create_subprocess_exec(
            "docker",
            "network",
            "disconnect",
            "--force",
            "bridge",
            self._container_name,
            stdout=asyncio.subprocess.PIPE,
            stderr=asyncio.subprocess.PIPE,
        )
        _, stderr_b = await proc.communicate()
        if proc.returncode != 0:
            err = stderr_b.decode("utf-8", errors="replace").strip()
            raise ExternalServiceError(
                "Could not cut network access for the Docker sandbox; "
                f"stopping for safety. {err[:200]}".strip()
            )
        self._network_detached = True

    async def terminate(self) -> None:
        if self._active:
            self._active = False
            if self._container_name:
                try:
                    proc = await asyncio.create_subprocess_exec(
                        "docker",
                        "rm",
                        "-f",
                        self._container_name,
                        stdout=asyncio.subprocess.PIPE,
                        stderr=asyncio.subprocess.PIPE,
                    )
                    await asyncio.wait_for(proc.communicate(), timeout=10.0)
                except Exception:
                    logger.warning(
                        "Failed to remove Docker container %s during cleanup",
                        self._container_name,
                    )
            shutil.rmtree(self._workspace_dir, ignore_errors=True)
            shutil.rmtree(self._meta_dir, ignore_errors=True)


class DockerSandboxProvider(SandboxProvider):
    """Provisions isolated Docker container sandboxes."""

    def __init__(
        self,
        image: str = DEFAULT_DOCKER_IMAGE,
        use_container: bool = False,
        network_allowed: bool | None = None,
    ) -> None:
        self._image = (image or DEFAULT_DOCKER_IMAGE).strip() or DEFAULT_DOCKER_IMAGE
        self._use_container = use_container
        self._network_allowed = (
            settings.sandbox_docker_network_allowed
            if network_allowed is None
            else network_allowed
        )

    @property
    def image(self) -> str:
        return self._image

    @property
    def use_container(self) -> bool:
        return self._use_container

    async def create_sandbox(
        self,
        org_id: uuid.UUID,
        task_id: uuid.UUID,
        memory_limit_mb: int = 2048,
        timeout_seconds: int = 600,
        network_egress_mode: str = "off_after_install",
        allowed_egress_domains: Sequence[str] | None = None,
    ) -> SandboxSession:
        sandbox_id = f"docker_{uuid.uuid4().hex[:12]}"
        temp_dir = tempfile.mkdtemp(prefix=f"aon_docker_{task_id.hex[:6]}_")
        container_name: str | None = None

        if self._use_container:
            candidate_name = f"aon_sbx_{sandbox_id}"
            user = sandbox_container_user()
            if os.getuid() == 0:
                uid, _, gid = user.partition(":")
                if uid.isdigit():
                    os.chown(temp_dir, int(uid), int(gid) if gid.isdigit() else -1)
            try:
                proc = await asyncio.create_subprocess_exec(
                    "docker",
                    "run",
                    "-d",
                    "--rm",
                    "--name",
                    candidate_name,
                    "-w",
                    CONTAINER_WORKDIR,
                    "-v",
                    f"{os.path.realpath(temp_dir)}:{CONTAINER_WORKDIR}",
                    "--memory",
                    f"{memory_limit_mb}m",
                    "--pids-limit",
                    "256",
                    "--cap-drop",
                    "ALL",
                    "--security-opt",
                    "no-new-privileges:true",
                    # Never run the image's own entrypoint, never as root.
                    "--entrypoint",
                    "sleep",
                    "--user",
                    user,
                    "-e",
                    "HOME=/tmp",
                    # Host aliases resolve to the container itself, not the host.
                    "--add-host",
                    "host.docker.internal:127.0.0.1",
                    "--add-host",
                    "gateway.docker.internal:127.0.0.1",
                    "-e",
                    "GIT_CONFIG_SYSTEM=/dev/null",
                    self._image,
                    "infinity",
                    stdout=asyncio.subprocess.PIPE,
                    stderr=asyncio.subprocess.PIPE,
                )
            except FileNotFoundError as exc:
                shutil.rmtree(temp_dir, ignore_errors=True)
                raise ExternalServiceError(
                    "Local Docker CLI is not installed. Install Docker Desktop/Engine "
                    "or configure an External Provider in Settings."
                ) from exc

            stdout_b, stderr_b = await proc.communicate()
            if proc.returncode != 0:
                shutil.rmtree(temp_dir, ignore_errors=True)
                err = stderr_b.decode("utf-8", errors="replace").strip()
                out = stdout_b.decode("utf-8", errors="replace").strip()
                detail = (
                    err or out or f"docker run exited with status {proc.returncode}"
                )
                raise ExternalServiceError(
                    f"Failed to start local Docker sandbox ({self._image}): {detail}"
                )
            container_name = candidate_name

        session = DockerSandboxSession(
            sandbox_id,
            temp_dir,
            container_name=container_name,
            timeout_seconds=timeout_seconds,
            network_egress_mode=network_egress_mode,
            allowed_egress_domains=allowed_egress_domains,
            network_allowed=self._network_allowed,
        )
        try:
            if container_name:
                await session.execute_command(
                    f"git config --global --add safe.directory {CONTAINER_WORKDIR}"
                )
            await session.execute_command("git init")
            await session.execute_command("git config user.name 'agentsonair[bot]'")
            await session.execute_command("git config user.email 'bot@agentsonair.dev'")
        except Exception:
            await session.terminate()
            raise

        return session
