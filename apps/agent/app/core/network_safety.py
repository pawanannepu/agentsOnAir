"""Outbound address checks that keep user-supplied URLs off internal networks."""

from __future__ import annotations

import ipaddress

from app.core.config import settings

_BLOCKED_HOST_SUFFIXES = (".localhost", ".local", ".internal", ".home.arpa")


def is_public_ip(value: str) -> bool:
    """Return True only for globally routable unicast addresses.

    Rejects loopback, private (RFC 1918, ULA), link-local (including cloud
    metadata at 169.254.169.254), CGNAT, reserved, unspecified and multicast
    addresses, and IPv4 addresses wrapped in IPv6.
    """
    try:
        ip = ipaddress.ip_address(value.split("%", 1)[0])
    except ValueError:
        return False
    if isinstance(ip, ipaddress.IPv6Address):
        embedded = ip.ipv4_mapped or ip.sixtofour
        if embedded is not None:
            ip = embedded
    return ip.is_global and not ip.is_multicast


def is_private_host_allowed(host: str) -> bool:
    """Whether the operator allowed this host to resolve to a private address."""
    allowed = {
        h.strip().lower().strip("[]")
        for h in settings.REMOTE_SANDBOX_PRIVATE_HOST_ALLOWLIST
        if h.strip()
    }
    return host.strip().lower().strip("[]") in allowed


def is_obviously_internal_host(host: str) -> bool:
    """Static check for hostnames and IP literals that name internal targets."""
    name = host.strip().lower().strip("[]").rstrip(".")
    if not name:
        return True
    if name == "localhost" or name.endswith(_BLOCKED_HOST_SUFFIXES):
        return True
    try:
        ipaddress.ip_address(name.split("%", 1)[0])
    except ValueError:
        # A hostname; checked again after DNS resolution at connect time.
        return "." not in name
    return not is_public_ip(name)
