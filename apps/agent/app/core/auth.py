"""Self-hosted authentication cryptography, JWT, and validation helpers."""

from __future__ import annotations

import hashlib
import hmac
import re
import secrets
import uuid
from dataclasses import dataclass
from datetime import UTC, datetime, timedelta
from typing import Any

import jwt
from jwt import InvalidTokenError
from pwdlib import PasswordHash
from pwdlib.hashers.argon2 import Argon2Hasher

from app.core.config import settings
from app.domain.exceptions import AuthenticationError, ConfigurationError

ACCESS_TOKEN_TTL_SECONDS = 15 * 60
REFRESH_TOKEN_TTL_DAYS = 7
REFRESH_ROTATION_GRACE_SECONDS = 30
EMAIL_VERIFY_TOKEN_TTL_HOURS = 24
PASSWORD_RESET_TOKEN_TTL_HOURS = 1
INVITATION_TOKEN_TTL_DAYS = 7

USERNAME_RE = re.compile(r"^[a-z0-9_]{3,32}$")
ORG_SLUG_RE = re.compile(r"^[a-z0-9][a-z0-9-]{1,62}[a-z0-9]$")

_password_hasher = PasswordHash((Argon2Hasher(),))


@dataclass(frozen=True, slots=True)
class AuthUserContext:
    """Verified caller identity and session context extracted from an access JWT."""

    user_id: uuid.UUID
    session_id: uuid.UUID
    org_id: uuid.UUID | None
    org_role: str | None
    email: str | None
    username: str | None
    claims: dict[str, Any]

    @property
    def user_id_str(self) -> str:
        """Return string representation of user UUID for legacy string actor columns."""
        return str(self.user_id)


def is_production_env() -> bool:
    """Return True when running in production environment."""
    return settings.ENVIRONMENT.strip().lower() == "production"


def hash_password(password: str) -> str:
    """Hash a plaintext password using Argon2id."""
    return _password_hasher.hash(password)


def verify_password(password: str, password_hash: str) -> bool:
    """Verify a plaintext password against a stored Argon2id hash."""
    try:
        return _password_hasher.verify(password, password_hash)
    except Exception:
        return False


def generate_raw_token(nbytes: int = 32) -> str:
    """Generate a URL-safe cryptographically random raw token."""
    return secrets.token_urlsafe(nbytes)


def hash_token(raw_token: str) -> str:
    """Return the lowercase SHA-256 hex digest for a raw secret token."""
    return hashlib.sha256(raw_token.encode("utf-8")).hexdigest()


def verify_internal_auth_secret(header_value: str | None) -> bool:
    """Verify X-Internal-Auth header using constant-time HMAC comparison."""
    secret = (settings.AUTH_SECRET or "").strip()
    if not secret or not header_value:
        return False
    return hmac.compare_digest(header_value.strip(), secret)


def normalize_username_seed(seed: str) -> str:
    """Sanitize a seed string (GitHub login or email prefix) into a base username."""
    cleaned = re.sub(r"[^a-z0-9_]+", "_", seed.strip().lower()).strip("_")
    if len(cleaned) < 3:
        cleaned = f"user_{cleaned}" if cleaned else "user"
    return cleaned[:24]


def slugify_org_name(name: str) -> str:
    """Convert an organization display name into a valid slug base."""
    slug = re.sub(r"[^a-z0-9]+", "-", name.strip().lower()).strip("-")
    slug = re.sub(r"-{2,}", "-", slug)
    if len(slug) < 3:
        slug = f"org-{slug}" if slug else "org-workspace"
    slug = slug[:56].strip("-")
    if len(slug) < 3 or not ORG_SLUG_RE.fullmatch(slug):
        slug = f"{slug[:50]}-ws" if slug else "org-workspace"
    return slug


def _normalize_pem(raw: str | None) -> str | None:
    if not raw:
        return None
    stripped = raw.strip()
    if not stripped:
        return None
    return stripped.replace("\\n", "\n")


def mint_access_jwt(
    *,
    user_id: uuid.UUID,
    session_id: uuid.UUID,
    email: str,
    username: str,
    org_id: uuid.UUID | None = None,
    org_role: str | None = None,
    expires_delta: timedelta | None = None,
) -> tuple[str, datetime]:
    """Mint a 15-minute EdDSA (or non-prod HS256 fallback) access JWT."""
    now = datetime.now(UTC)
    exp = now + (expires_delta or timedelta(seconds=ACCESS_TOKEN_TTL_SECONDS))
    payload: dict[str, Any] = {
        "sub": str(user_id),
        "session_id": str(session_id),
        "org_id": str(org_id) if org_id else None,
        "org_role": org_role,
        "email": email,
        "username": username,
        "iat": int(now.timestamp()),
        "exp": int(exp.timestamp()),
    }

    private_pem = _normalize_pem(settings.AUTH_JWT_PRIVATE_KEY)
    if private_pem:
        token = jwt.encode(payload, private_pem, algorithm="EdDSA")
        return token, exp

    if is_production_env():
        raise ConfigurationError(
            "AUTH_JWT_PRIVATE_KEY must be configured when ENVIRONMENT=production"
        )

    secret = (settings.AUTH_SECRET or "").strip()
    if not secret:
        raise ConfigurationError("AUTH_SECRET is required to sign development JWTs")
    token = jwt.encode(payload, secret, algorithm="HS256")
    return token, exp


def verify_access_jwt(token: str) -> AuthUserContext:
    """Verify an access JWT via Ed25519 public key (or non-prod HS256 fallback)."""
    if not token:
        raise AuthenticationError("Missing authentication token")

    public_pem = _normalize_pem(settings.AUTH_JWT_PUBLIC_KEY)
    try:
        if public_pem:
            claims = jwt.decode(
                token,
                public_pem,
                algorithms=["EdDSA"],
                options={"require": ["exp", "sub", "session_id"]},
            )
        elif is_production_env():
            raise ConfigurationError(
                "AUTH_JWT_PUBLIC_KEY must be configured when ENVIRONMENT=production"
            )
        else:
            secret = (settings.AUTH_SECRET or "").strip()
            if not secret:
                raise AuthenticationError("JWT verification key is not configured")
            claims = jwt.decode(
                token,
                secret,
                algorithms=["HS256"],
                options={"require": ["exp", "sub", "session_id"]},
            )
    except (AuthenticationError, ConfigurationError):
        raise
    except InvalidTokenError as exc:
        raise AuthenticationError(f"Invalid or expired token: {exc}") from exc
    except Exception as exc:
        raise AuthenticationError(f"Token verification failed: {exc}") from exc

    try:
        user_id = uuid.UUID(str(claims["sub"]))
        session_id = uuid.UUID(str(claims["session_id"]))
    except (KeyError, ValueError, TypeError) as exc:
        raise AuthenticationError(
            "Token contains invalid subject or session identifier"
        ) from exc

    raw_org_id = claims.get("org_id")
    org_id: uuid.UUID | None = None
    if raw_org_id:
        try:
            org_id = uuid.UUID(str(raw_org_id))
        except ValueError as exc:
            raise AuthenticationError("Token contains invalid org_id claim") from exc

    raw_role = claims.get("org_role")
    org_role = str(raw_role) if raw_role else None

    return AuthUserContext(
        user_id=user_id,
        session_id=session_id,
        org_id=org_id,
        org_role=org_role,
        email=str(claims["email"]) if claims.get("email") else None,
        username=str(claims["username"]) if claims.get("username") else None,
        claims=dict(claims),
    )
