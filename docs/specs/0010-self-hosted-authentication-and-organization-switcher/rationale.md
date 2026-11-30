# 0010. Rationale: Self hosted authentication and organization switcher

## Context

agentsOnAir initially integrated Clerk (Spec `0007`, Feature 10) for user sign in, dark themed UI widgets, and organization management, synchronizing organizations into PostgreSQL through Svix webhooks and lazy Backend API lookups. That approach required third party Clerk credentials, outbound network access to `api.clerk.com`, and webhook reconciliation just to establish a tenant `org_id` in PostgreSQL, creating setup friction and vendor dependency for self hosted deployments.

Feature 10 was dropped before shipping in favor of self hosted authentication and local organization management (Feature 11). The repository enforces Clean Architecture with `apps/agent` (Python 3.12 FastAPI, SQLAlchemy 2.0, Alembic) as the sole database schema owner and writer, while `apps/web` (Next.js 16 App Router with `cacheComponents: true` and Drizzle ORM) performs read only database queries and streams live task telemetry directly from FastAPI via `@microsoft/fetch-event-source` (`Authorization: Bearer` headers). Any authentication design must protect both Next.js Server Components and FastAPI endpoints (including SSE streams), support GitHub OAuth, Google OAuth, and username, email, and password accounts, and support team invitations with `org:admin` and `org:member` role enforcement without breaking the single writer boundary.

## Options considered

### Option 1: FastAPI owned authentication core with web origin BFF cookies and asymmetric EdDSA access tokens

`apps/agent` owns all identity, OAuth, session, organization, and invitation writes in PostgreSQL using `pwdlib[argon2]`, `httpx`, `aiosmtplib`, and `PyJWT`. Next.js `/api/auth/*` BFF (Backend for Frontend) route handlers proxy auth mutations and OAuth callbacks on the web origin, storing `aoa_access` (15 minute EdDSA JWT) and `aoa_refresh` (7 day sliding token) in `HttpOnly`, `SameSite=Lax` cookies. Next.js `proxy.ts` and Server Components verify `aoa_access` locally via `jose` using the Ed25519 public key, while browser views fetch a fresh Bearer token from `/api/auth/token` for direct FastAPI and SSE requests.

**Pros**:
- Preserves the repository invariant that `apps/agent` is the sole database writer and Alembic migration owner.
- Keeps Next.js edge checks fast without calling FastAPI on every page request, while allowing FastAPI to verify live `organization_memberships` and Redis session revocations on API calls so role demotions and logouts take effect immediately.
- Avoids cross origin cookie problems when `apps/web` and `apps/agent` run on different ports or subdomains while keeping `refresh_token` inaccessible to browser JavaScript.

**Cons**:
- Requires building and maintaining custom dark themed auth, onboarding, organization switcher, and settings UI screens in Next.js instead of dropping in prebuilt framework widgets.
- Requires thin `/api/auth/*` BFF cookie proxy routes in `apps/web` to bridge web origin cookies and FastAPI endpoints.

### Option 2: Better Auth in Next.js with JWKS verification in FastAPI

Run Better Auth inside `apps/web` using its Drizzle adapter, built in GitHub and Google OAuth, username plugin, Organization plugin, and JWT/JWKS plugin, while `apps/agent` verifies issued JWTs against Next.js `/.well-known/jwks.json`.

**Pros**:
- Provides batteries included TypeScript flows for OAuth, password reset, organizations, and invitations with less custom auth code.
- Reuses FastAPI's existing JWKS verification pattern (`PyJWKClient`).

**Cons**:
- Violates the repository's core rule that `apps/agent` owns all schema migrations and database writes, forcing `apps/web` to become a second database writer with competing Drizzle mutations.
- Couples FastAPI availability and tenant membership resolution to Next.js JWKS availability and JWT refresh lag unless FastAPI also reads Better Auth's membership tables directly.

### Option 3: External self hosted identity container (Keycloak or Authentik)

Deploy Keycloak or Authentik as an additional Docker service alongside PostgreSQL and Redis, using OIDC (OpenID Connect) and admin APIs similar to the prior Clerk integration.

**Pros**:
- Offloads password hashing, OAuth brokering, and MFA policies to a dedicated identity server.

**Cons**:
- Adds a heavy JVM or Python container, separate database schema, and complex realm or organization provisioning to every developer laptop and production deployment.
- Reintroduces external identity synchronization lag between the identity provider and PostgreSQL `organizations` and memberships.

## Rationale

Option 1 is the right fit for agentsOnAir because it honors the project's single database writer architecture (`apps/agent` owns Alembic and all writes), removes every external runtime dependency, and avoids adding a fourth stateful container to local and production deployments. Because `apps/agent` already runs `PyJWT`, `httpx`, PostgreSQL 16, and Redis 5, adding `pwdlib[argon2]` and `aiosmtplib` keeps the entire identity, OAuth, session, and RBAC (role based access control) lifecycle transactional alongside `organizations` and `audit_logs`.

Pairing web origin `HttpOnly` cookies via Next.js `/api/auth/*` BFF routes with EdDSA access tokens solves the two service split cleanly: `proxy.ts` verifies `aoa_access` in memory via `jose`, redirects missing or expired access cookies transparently through `GET /api/auth/refresh` when `aoa_refresh` is valid, and provides `GET /api/auth/token` so `fetchEventSource` streams connect directly to FastAPI without Next.js serverless proxy timeouts. Meanwhile, FastAPI `resolve_caller_org` rechecks `organization_memberships` and `organizations.deleted_at` in PostgreSQL and `get_current_user` checks Redis `revoked_session:{session_id}` on API requests so member removal, `org:admin` demotion, and session logout take effect immediately.

Specific engineering calls made for this design:
- **Password and username rules**: Require 8 to 128 characters (preventing Argon2 memory exhaustion) and lowercase `^[a-z0-9_]{3,32}$` usernames (auto derived for OAuth accounts from GitHub login or Google email prefix with a 4 hex collision suffix). Runner up: requiring 12+ character passwords or prompting OAuth users on an extra screen, both rejected to keep self hosted onboarding friction low while Redis rate limiting blocks brute force attempts.
- **OAuth pre account takeover guard and callback trust**: Store PKCE `code_verifier` and `state` in an HMAC signed `HttpOnly; SameSite=Lax` cookie (`aoa_oauth_state`, 10 minute TTL), authenticate Next.js BFF calls to `/api/v1/auth/oauth/{provider}/callback` with `X-Internal-Auth` (`AUTH_SECRET`), and refuse auto linking onto unverified password accounts (`password_hash IS NOT NULL AND email_verified_at IS NULL`) so an attacker cannot pre register a victim's email. Runner up: storing OAuth state rows in PostgreSQL, rejected to avoid extra table churn for transient 10 minute logins.
- **Session revocation, rotation grace, and nullable `audit_logs.org_id`**: Retain `previous_token_hash` for 30 seconds on refresh rotation so concurrent browser fetches never race `401`, revoke active sessions via a 15 minute Redis key on logout or password changes, and make `audit_logs.org_id` nullable (`ON DELETE RESTRICT` when set) so user level auth events log immutably without leaking into an arbitrary tenant's audit trail.
