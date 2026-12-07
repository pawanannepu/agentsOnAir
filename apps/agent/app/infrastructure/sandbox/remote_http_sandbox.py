"""Custom Remote HTTP sandbox execution provider."""

from __future__ import annotations

import logging
import posixpath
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
from app.infrastructure.http.public_transport import (
    BlockedAddressError,
    public_only_transport,
)

logger = logging.getLogger(__name__)


async def check_remote_http_sandbox(
    endpoint_url: str | None,
    bearer_token: str | None,
    transport: httpx.AsyncBaseTransport | None = None,
) -> tuple[bool, str]:
    """Verify connectivity and authentication against a Custom Remote HTTP sandbox."""
    base = (endpoint_url or "").strip().rstrip("/")
    token = (bearer_token or "").strip()
    if not base:
        return False, "No Remote Sandbox Endpoint URL is configured."
    if not token:
        return False, "No Remote Sandbox Bearer Token is configured."

    client_kwargs: dict[str, Any] = {
        "timeout": 10.0,
        "transport": transport or public_only_transport(),
    }

    try:
        async with httpx.AsyncClient(**client_kwargs) as client:
            resp = await client.get(
                f"{base}/health",
                headers={"Authorization": f"Bearer {token}"},
            )
    except httpx.HTTPError as exc:
        if isinstance(exc.__cause__, BlockedAddressError):
            return (
                False,
                "Remote sandbox host resolves to a private or reserved address.",
            )
        # Report the failure class only; error text can leak internal details.
        logger.info("Remote sandbox health check to %s failed: %s", base, exc)
        return False, f"Unable to connect to remote sandbox {base}."

    if resp.status_code in (401, 403):
        return False, "Remote sandbox rejected Bearer Token (401/403)."
    if resp.status_code >= 400:
        return (
            False,
            f"Remote sandbox /health returned HTTP {resp.status_code}.",
        )
    return True, f"Connected to remote sandbox endpoint at {base}."


class RemoteHttpSandboxSession(SandboxSession):
    """SandboxSession adapter communicating with a Custom Remote HTTP sandbox server."""

    def __init__(
        self,
        sandbox_id: str,
        endpoint_url: str,
        bearer_token: str,
        timeout_seconds: int = 600,
        network_egress_mode: str = "off_after_install",
        allowed_egress_domains: Sequence[str] | None = None,
        client: httpx.AsyncClient | None = None,
    ) -> None:
        self._id = sandbox_id
        self._endpoint_url = endpoint_url.rstrip("/")
        self._bearer_token = bearer_token
        self._active = True
        self._timeout_seconds = timeout_seconds
        self._network_egress_mode = network_egress_mode
        self._allowed_egress_domains = list(allowed_egress_domains or [])
        self._network_restricted = False
        self._owns_client = client is None
        self._client = client or httpx.AsyncClient(
            base_url=self._endpoint_url,
            headers={"Authorization": f"Bearer {self._bearer_token}"},
            timeout=130.0,
            transport=public_only_transport(),
        )

    @property
    def id(self) -> str:
        return self._id

    @property
    def provider(self) -> str:
        return "remote_http"

    @property
    def timeout_seconds(self) -> int:
        return self._timeout_seconds

    @property
    def network_egress_mode(self) -> str:
        return self._network_egress_mode

    @property
    def network_restricted(self) -> bool:
        return self._network_restricted

    def _sanitize_rel_path(self, path: str) -> str:
        normalized = posixpath.normpath(path.replace("\\", "/").lstrip("/"))
        if normalized.startswith("..") or normalized == ".git/config":
            reason = (
                "protected_git_config"
                if normalized == ".git/config"
                else "path_traversal_blocked"
            )
            raise GuardrailBlockedError(
                f"Access to path '{path}' is blocked inside sandbox.",
                reason=reason,
            )
        return normalized

    async def _request(
        self,
        method: str,
        path: str,
        json_body: dict[str, Any] | None = None,
        params: dict[str, str] | None = None,
    ) -> dict[str, Any]:
        if not self._active:
            raise RuntimeError("Sandbox session has been terminated")
        headers = {"Authorization": f"Bearer {self._bearer_token}"}
        try:
            resp = await self._client.request(
                method,
                path,
                json=json_body,
                params=params,
                headers=headers,
            )
        except httpx.HTTPError as exc:
            logger.info("Remote sandbox request %s %s failed: %s", method, path, exc)
            raise ExternalServiceError(
                f"Remote sandbox request {method} {path} failed ({type(exc).__name__})."
            ) from exc

        if resp.status_code >= 400:
            # The response body is not echoed back to users.
            raise ExternalServiceError(
                f"Remote sandbox returned HTTP {resp.status_code} on {method} {path}."
            )
        if not resp.content:
            return {}
        data = resp.json()
        return data if isinstance(data, dict) else {"data": data}

    async def execute_command(
        self,
        command: str,
        timeout_seconds: float = 120.0,
        env: dict[str, str] | None = None,
    ) -> SandboxExecutionResult:
        start = time.monotonic()
        data = await self._request(
            "POST",
            f"/sandboxes/{self._id}/exec",
            json_body={
                "command": command,
                "timeout_seconds": timeout_seconds,
                "env": env or {},
            },
        )
        return SandboxExecutionResult(
            exit_code=int(data.get("exit_code", 0)),
            stdout=str(data.get("stdout", "")),
            stderr=str(data.get("stderr", "")),
            duration_seconds=float(
                data.get("duration_seconds", time.monotonic() - start)
            ),
        )

    async def read_file(self, path: str) -> str:
        rel = self._sanitize_rel_path(path)
        data = await self._request(
            "POST",
            f"/sandboxes/{self._id}/files/read",
            json_body={"path": rel},
        )
        return str(data.get("content", ""))

    async def write_file(self, path: str, content: str) -> None:
        rel = self._sanitize_rel_path(path)
        await self._request(
            "POST",
            f"/sandboxes/{self._id}/files/write",
            json_body={"path": rel, "content": content},
        )

    async def list_files(self, directory: str = ".") -> list[str]:
        rel = self._sanitize_rel_path(directory)
        data = await self._request(
            "GET",
            f"/sandboxes/{self._id}/files",
            params={"directory": rel},
        )
        raw_files = data.get("files")
        if isinstance(raw_files, list):
            return sorted(str(item) for item in raw_files)
        return []

    async def get_diff(self) -> str:
        data = await self._request("GET", f"/sandboxes/{self._id}/diff")
        return str(data.get("diff", ""))

    async def extend_timeout(self, timeout_seconds: int) -> None:
        self._timeout_seconds = timeout_seconds
        await self._request(
            "POST",
            f"/sandboxes/{self._id}/timeout",
            json_body={"timeout_seconds": timeout_seconds},
        )

    async def restrict_network(
        self,
        mode: str,
        allowed_domains: Sequence[str] | None = None,
    ) -> None:
        domains = list(allowed_domains or [])
        self._network_egress_mode = mode
        self._allowed_egress_domains = domains
        self._network_restricted = mode in ("off_after_install", "allowlist")
        await self._request(
            "POST",
            f"/sandboxes/{self._id}/network",
            json_body={"mode": mode, "allowed_domains": domains},
        )

    async def terminate(self) -> None:
        if not self._active:
            return
        try:
            headers = {"Authorization": f"Bearer {self._bearer_token}"}
            await self._client.delete(
                f"/sandboxes/{self._id}",
                headers=headers,
            )
        except Exception:
            logger.warning("Failed to terminate remote sandbox %s", self._id)
        finally:
            self._active = False
            if self._owns_client:
                await self._client.aclose()


class RemoteHttpSandboxProvider(SandboxProvider):
    """Provisions sandboxes from a user-configured external HTTP execution server."""

    def __init__(
        self,
        endpoint_url: str | None,
        bearer_token: str | None,
        transport: httpx.AsyncBaseTransport | None = None,
    ) -> None:
        self._endpoint_url = (endpoint_url or "").strip().rstrip("/")
        self._bearer_token = (bearer_token or "").strip()
        self._transport = transport

    @property
    def endpoint_url(self) -> str:
        return self._endpoint_url

    async def create_sandbox(
        self,
        org_id: uuid.UUID,
        task_id: uuid.UUID,
        memory_limit_mb: int = 2048,
        timeout_seconds: int = 600,
        network_egress_mode: str = "off_after_install",
        allowed_egress_domains: Sequence[str] | None = None,
    ) -> SandboxSession:
        if not self._endpoint_url or not self._bearer_token:
            raise ExternalServiceError(
                "Custom Remote HTTP sandbox requires both Endpoint URL and "
                "Bearer Token in Settings."
            )

        client_kwargs: dict[str, Any] = {
            "base_url": self._endpoint_url,
            "headers": {"Authorization": f"Bearer {self._bearer_token}"},
            "timeout": 130.0,
        }
        client_kwargs["transport"] = self._transport or public_only_transport()

        client = httpx.AsyncClient(**client_kwargs)
        try:
            resp = await client.post(
                "/sandboxes",
                json={
                    "org_id": str(org_id),
                    "task_id": str(task_id),
                    "memory_limit_mb": memory_limit_mb,
                    "timeout_seconds": timeout_seconds,
                    "network_egress_mode": network_egress_mode,
                    "allowed_egress_domains": list(allowed_egress_domains or []),
                },
            )
            if resp.status_code >= 400:
                raise ExternalServiceError(
                    f"Remote sandbox /sandboxes returned HTTP {resp.status_code}."
                )
            data = resp.json()
            sandbox_id = str(data.get("sandbox_id") or data.get("id") or "").strip()
            if not sandbox_id:
                raise ExternalServiceError(
                    "Remote sandbox response missing required 'sandbox_id' field."
                )
        except httpx.HTTPError as exc:
            await client.aclose()
            logger.info("Remote sandbox create failed: %s", exc)
            raise ExternalServiceError(
                f"Could not reach remote sandbox ({type(exc).__name__})."
            ) from exc
        except Exception:
            await client.aclose()
            raise

        return RemoteHttpSandboxSession(
            sandbox_id=sandbox_id,
            endpoint_url=self._endpoint_url,
            bearer_token=self._bearer_token,
            timeout_seconds=timeout_seconds,
            network_egress_mode=network_egress_mode,
            allowed_egress_domains=allowed_egress_domains,
            client=client,
        )
