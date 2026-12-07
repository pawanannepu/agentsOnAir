"""An httpx transport that only connects to public internet addresses.

The hostname is resolved when each TCP connection opens and every resolved
address must be public; the connection then goes to that checked address. TLS
still verifies the certificate against the original hostname. This blocks SSRF
to internal services, including through DNS rebinding.
"""

from __future__ import annotations

import socket
from collections.abc import Iterable
from typing import cast

import anyio
import httpcore
import httpx

from app.core.network_safety import is_private_host_allowed, is_public_ip


class BlockedAddressError(httpcore.ConnectError):
    """Raised when a destination resolves to a non-public address."""


class _PublicOnlyBackend(httpcore.AsyncNetworkBackend):
    def __init__(self) -> None:
        # httpcore exports AnyIOBackend behind a fallback that type checkers see.
        self._inner = cast(httpcore.AsyncNetworkBackend, httpcore.AnyIOBackend())

    async def connect_tcp(
        self,
        host: str,
        port: int,
        timeout: float | None = None,
        local_address: str | None = None,
        socket_options: Iterable[httpcore.SOCKET_OPTION] | None = None,
    ) -> httpcore.AsyncNetworkStream:
        allow_private = is_private_host_allowed(host)
        try:
            infos = await anyio.getaddrinfo(host, port, type=socket.SOCK_STREAM)
        except OSError as exc:
            raise httpcore.ConnectError(f"Could not resolve {host}") from exc
        addresses = [str(info[4][0]) for info in infos]
        if not addresses:
            raise httpcore.ConnectError(f"Could not resolve {host}")
        if not allow_private and not all(is_public_ip(a) for a in addresses):
            raise BlockedAddressError(
                f"{host} resolves to a private or reserved address"
            )
        return await self._inner.connect_tcp(
            addresses[0],
            port,
            timeout=timeout,
            local_address=local_address,
            socket_options=socket_options,
        )

    async def connect_unix_socket(
        self,
        path: str,
        timeout: float | None = None,
        socket_options: Iterable[httpcore.SOCKET_OPTION] | None = None,
    ) -> httpcore.AsyncNetworkStream:
        raise BlockedAddressError("Unix sockets are not allowed")

    async def sleep(self, seconds: float) -> None:
        await self._inner.sleep(seconds)


def public_only_transport() -> httpx.AsyncHTTPTransport:
    """Return a transport that refuses private, loopback and metadata addresses.

    Environment proxies are ignored, since a proxy would make the connection
    on our behalf and bypass the address check.
    """
    transport = httpx.AsyncHTTPTransport(trust_env=False)
    # httpx builds its httpcore pool internally; swap in the checking backend.
    pool = transport._pool  # noqa: SLF001
    if not hasattr(pool, "_network_backend"):
        raise RuntimeError("Unsupported httpcore version for public_only_transport")
    pool._network_backend = _PublicOnlyBackend()  # noqa: SLF001
    return transport
