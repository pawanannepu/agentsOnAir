import uuid
from urllib.parse import parse_qsl, urlencode, urlparse, urlunparse

from pydantic import Field, field_validator, model_validator
from pydantic_settings import BaseSettings, SettingsConfigDict

# Public development defaults; refused when ENVIRONMENT=production.
_DEFAULT_AUTH_SECRET = "dev-insecure-auth-secret-change-in-production"
_DEFAULT_CREDENTIALS_KEY = "MDEyMzQ1Njc4OWFiY2RlZjAxMjM0NTY3ODlhYmNkZWY="
_DEFAULT_WEBHOOK_SECRET = "dev_webhook_secret"


class Settings(BaseSettings):
    model_config = SettingsConfigDict(
        env_file=".env",
        env_file_encoding="utf-8",
        extra="ignore",
    )

    PROJECT_NAME: str = "agentsOnAir Agent Engine"
    API_V1_STR: str = "/api/v1"
    DEBUG: bool = False
    SQL_ECHO: bool = False
    ENVIRONMENT: str = "development"
    ALLOWED_ORIGINS: list[str] = [
        "http://localhost:3000",
        "http://127.0.0.1:3000",
    ]

    DATABASE_URL: str = "postgresql+asyncpg://localhost:5432/agentsonair"

    @field_validator("DATABASE_URL", mode="before")
    @classmethod
    def _normalize_database_url(cls, value: str) -> str:
        """Ensure PostgreSQL URLs use the asyncpg driver and compatible query args."""
        if not isinstance(value, str):
            return value
        parsed = urlparse(value)
        scheme = parsed.scheme
        if scheme in ("postgres", "postgresql"):
            scheme = "postgresql+asyncpg"
        elif scheme != "postgresql+asyncpg":
            return value

        raw_params = parse_qsl(parsed.query, keep_blank_values=True)
        has_ssl = any(k == "ssl" for k, _ in raw_params)
        sslmode = next((v for k, v in raw_params if k == "sslmode"), None)
        filtered = [
            (k, v) for k, v in raw_params if k not in ("sslmode", "channel_binding")
        ]
        if not has_ssl and sslmode in (
            "require",
            "verify-ca",
            "verify-full",
            "prefer",
        ):
            filtered.append(("ssl", "require"))

        return urlunparse(
            (
                scheme,
                parsed.netloc,
                parsed.path,
                parsed.params,
                urlencode(filtered),
                parsed.fragment,
            )
        )

    # Connection pool. Each new connection to a remote database costs a TLS
    # handshake (often a second or more), so keep enough warm connections for a
    # page's parallel requests and only re-check ones that sat idle.
    DB_POOL_SIZE: int = Field(default=20, ge=1, le=200)
    DB_MAX_OVERFLOW: int = Field(default=10, ge=0, le=200)
    DB_POOL_RECYCLE_SECONDS: int = Field(default=1800, ge=60)
    DB_IDLE_PING_AFTER_SECONDS: int = Field(default=60, ge=0)
    DB_POOL_WARM_CONNECTIONS: int = Field(default=4, ge=0, le=50)

    # Seconds a live org membership check is reused (0 disables the cache).
    MEMBERSHIP_CACHE_TTL_SECONDS: float = Field(default=10, ge=0, le=300)

    # Default 32-byte key base64-encoded for development/testing
    CREDENTIALS_ENCRYPTION_KEY: str = _DEFAULT_CREDENTIALS_KEY

    # GitHub integration
    GITHUB_APP_ID: str | None = None
    GITHUB_APP_PRIVATE_KEY: str | None = None
    GITHUB_TOKEN: str | None = None
    # Organizations allowed to use the server-wide GITHUB_TOKEN when they have
    # not saved their own: a JSON list of organization UUIDs, or ["*"] for every
    # organization (only allowed when AUTH_ALLOW_SIGNUP=false, so strangers
    # cannot sign up and borrow the operator's token).
    GITHUB_TOKEN_ORG_IDS: list[str] = []
    GITHUB_WEBHOOK_SECRET: str = _DEFAULT_WEBHOOK_SECRET

    # Sandbox & Runner
    SANDBOX_PROVIDER: str = "docker"  # "e2b" or "docker"
    E2B_API_KEY: str | None = None
    SANDBOX_TIMEOUT_SECONDS: int = 600
    SANDBOX_COMMAND_TIMEOUT_SECONDS: int = 120
    # Docker images organizations may pick for the Docker sandbox. Entries ending
    # in "*" match by prefix (e.g. "node:*"). The built-in default is always allowed.
    SANDBOX_DOCKER_IMAGE_ALLOWLIST: list[str] = [
        "python:*",
        "node:*",
        "golang:*",
        "rust:*",
        "ruby:*",
        "eclipse-temurin:*",
        "mcr.microsoft.com/devcontainers/*",
    ]
    # Linux user the Docker sandbox runs as ("uid:gid"). Empty: the worker's own
    # uid:gid (so the bind-mounted workspace stays writable), or 1000:1000 when
    # the worker runs as root. Sandboxes never run as root.
    SANDBOX_DOCKER_USER: str = ""
    # Whether code in a Docker sandbox (install commands, "unrestricted" egress)
    # may use the network. Docker cannot stop a networked container reaching the
    # host or private addresses, so unset means "only when AUTH_ALLOW_SIGNUP is
    # false" (a single-tenant install). The repository clone always has network.
    SANDBOX_DOCKER_ALLOW_NETWORK: bool | None = None
    # Custom Remote HTTP sandbox hosts allowed to resolve to private, loopback or
    # link-local addresses (for on-prem sandbox runners). Hostnames or IPs.
    REMOTE_SANDBOX_PRIVATE_HOST_ALLOWLIST: list[str] = []

    # Model providers
    ANTHROPIC_API_KEY: str | None = None
    OPENAI_API_KEY: str | None = None
    OPENROUTER_API_KEY: str | None = None

    # Self-hosted authentication
    AUTH_SECRET: str = _DEFAULT_AUTH_SECRET
    AUTH_JWT_PRIVATE_KEY: str | None = None
    AUTH_JWT_PUBLIC_KEY: str | None = None
    AUTH_ALLOW_SIGNUP: bool = True
    APP_BASE_URL: str = "http://localhost:3000"

    # Optional OAuth providers
    GITHUB_OAUTH_CLIENT_ID: str | None = None
    GITHUB_OAUTH_CLIENT_SECRET: str | None = None
    GOOGLE_OAUTH_CLIENT_ID: str | None = None
    GOOGLE_OAUTH_CLIENT_SECRET: str | None = None

    # Optional SMTP mailer
    SMTP_HOST: str | None = None
    SMTP_PORT: int = 587
    SMTP_USER: str | None = None
    SMTP_PASSWORD: str | None = None
    SMTP_FROM: str = "noreply@agentsonair.local"
    SMTP_TLS: bool = True

    # Interruption watchdog timeout (15 minutes)
    INTERRUPTION_TIMEOUT_SECONDS: int = 900
    DEFAULT_APPROVAL_TIMEOUT_SECONDS: int | None = None

    # Model pricing overrides JSON: model_name -> {input, output}_cents_per_million
    MODEL_PRICING_OVERRIDES_JSON: str | None = None

    # Redis telemetry and pubsub
    REDIS_URL: str = "redis://localhost:6379/0"
    ANALYTICS_CACHE_TTL_SECONDS: int = 60

    @model_validator(mode="after")
    def _validate_security_settings(self) -> "Settings":
        """Refuse unsafe combinations at startup."""
        for entry in self.GITHUB_TOKEN_ORG_IDS:
            if entry.strip() == "*":
                if self.AUTH_ALLOW_SIGNUP:
                    raise ValueError(
                        'GITHUB_TOKEN_ORG_IDS=["*"] shares GITHUB_TOKEN with every '
                        "organization and requires AUTH_ALLOW_SIGNUP=false."
                    )
                continue
            try:
                uuid.UUID(entry.strip())
            except ValueError as exc:
                raise ValueError(
                    f"GITHUB_TOKEN_ORG_IDS entry {entry!r} is not an organization UUID."
                ) from exc

        if self.ENVIRONMENT.strip().lower() == "production":
            insecure = [
                name
                for name, value, default in (
                    ("AUTH_SECRET", self.AUTH_SECRET, _DEFAULT_AUTH_SECRET),
                    (
                        "CREDENTIALS_ENCRYPTION_KEY",
                        self.CREDENTIALS_ENCRYPTION_KEY,
                        _DEFAULT_CREDENTIALS_KEY,
                    ),
                    (
                        "GITHUB_WEBHOOK_SECRET",
                        self.GITHUB_WEBHOOK_SECRET,
                        _DEFAULT_WEBHOOK_SECRET,
                    ),
                )
                if value == default
            ]
            if insecure:
                raise ValueError(
                    "These settings still use their public development defaults "
                    "and must be changed when ENVIRONMENT=production: "
                    + ", ".join(insecure)
                )
        return self

    @property
    def sandbox_docker_network_allowed(self) -> bool:
        """Whether tenant code in Docker sandboxes may keep network access."""
        if self.SANDBOX_DOCKER_ALLOW_NETWORK is not None:
            return self.SANDBOX_DOCKER_ALLOW_NETWORK
        return not self.AUTH_ALLOW_SIGNUP

    def github_token_allowed_for(self, org_id: uuid.UUID) -> bool:
        """Whether an organization may fall back to the server-wide GITHUB_TOKEN."""
        allowed = {e.strip().lower() for e in self.GITHUB_TOKEN_ORG_IDS}
        return "*" in allowed or str(org_id).lower() in allowed

    @property
    def approval_timeout_seconds(self) -> int:
        """Return configured approval watchdog timeout in seconds."""
        return (
            self.DEFAULT_APPROVAL_TIMEOUT_SECONDS or self.INTERRUPTION_TIMEOUT_SECONDS
        )


settings = Settings()
