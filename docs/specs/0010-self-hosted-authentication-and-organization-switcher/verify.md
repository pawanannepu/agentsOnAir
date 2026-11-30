# Verification Steps: Self hosted authentication and organization switcher

Manual and automated checks for [index.md](index.md) (Spec 0010, Feature 11).

## 1. Automated suite, production build, and Clerk removal (AC-1, AC-4, AC-7)

- Run the web check and build pipeline:
  ```bash
  pnpm --filter web typecheck && pnpm --filter web lint && pnpm --filter web test && pnpm --filter web build
  ```
- Confirm `proxy.ts`, `requireConsoleOrg()`, `OrgRecoveryDialog`, `SettingsView`, and `/api/health` pass, and confirm `next build` succeeds with `cacheComponents: true`.
- Run the backend lint, typecheck, and auth integration suite:
  ```bash
  uv run --directory apps/agent ruff check app tests && uv run --directory apps/agent pyright app tests
  uv run --directory apps/agent pytest tests/test_self_hosted_auth.py -v
  ```
- Confirm `rg -n -i clerk apps/agent/app apps/web/src apps/agent/pyproject.toml apps/web/package.json .env.example` returns no matches.

## 2. Sign up, sign in, email flows, OAuth, and rate limits (AC-2, AC-3)

- Start the stack (`pnpm dev`) with `GITHUB_OAUTH_CLIENT_ID`/`SECRET` and `GOOGLE_OAUTH_CLIENT_ID`/`SECRET` unset and open `/sign-in` and `/sign-up`.
- Confirm `GET /api/v1/auth/providers` returns `github_enabled: false` and `google_enabled: false` and the social login buttons stay hidden.
- Configure GitHub or Google OAuth credentials and confirm the matching button renders on `/sign-in` and `/sign-up`. Complete PKCE sign in and confirm first time OAuth users receive a unique sanitized `^[a-z0-9_]{3,32}$` username derived from verified `GET /user` + `GET /user/emails` or `GET /v1/userinfo`.
- Test open sign up (`AUTH_ALLOW_SIGNUP=true`) and invite only mode (`AUTH_ALLOW_SIGNUP=false`):
  - Open sign up rejects with `403 signup_disabled` when `AUTH_ALLOW_SIGNUP=false`.
  - Sign up using a valid `invite_token` succeeds even when `AUTH_ALLOW_SIGNUP=false` and sets `email_verified_at`.
- Create an unverified password account (`email_verified_at IS NULL`) and try signing in via OAuth (`mode=login`) with the same email; confirm the backend rejects with `409 oauth_account_link_required`.
- Leave `SMTP_HOST` empty and trigger email verification and `/forgot-password`: confirm raw verification and reset URLs (`/verify-email?token=...` and `/reset-password?token=...`) log cleanly in the agent console while PostgreSQL stores only `SHA 256` token hashes. Reset the password and confirm prior active sessions are revoked.
- Fail 10 login attempts and confirm attempt 11 returns `429 rate_limited`.

## 3. Proxy routing, sessions, token minting, and sidebar switcher (AC-1, AC-4, AC-5)

- Visit `/tasks` while logged out and confirm a `307` redirect to `/sign-in?redirect_url=%2Ftasks`.
- Visit `GET /api/health` without cookies and confirm HTTP `200` `{"status": "ok"}`.
- Verify `NODE_ENV=production` without `AUTH_JWT_PUBLIC_KEY` returns HTTP `500` on console routes and `/api/v1/auth/me`.
- After signing in, verify `aoa_access` and `aoa_refresh` are `HttpOnly` cookies (never exposed to `document.cookie`), and confirm `GET /api/auth/token` returns `{access_token, expires_at}` containing `sub`, `session_id`, `org_id`, `org_role`, `email`, `username`, and 15 minute `exp`.
- Delete `aoa_access` while keeping `aoa_refresh` and visit `/tasks`: confirm `proxy.ts` bounces through `GET /api/auth/refresh`, rotates `aoa_refresh` (retaining `previous_token_hash` for 30 seconds), and loads `/tasks`.
- Sign in as a user with zero organizations and confirm redirect to `/onboarding/organization`. Create your first organization (`slug` `^[a-z0-9][a-z0-9-]{1,62}[a-z0-9]$`) and confirm you land on `/tasks` as `org:admin`.
- Create a second organization via the sidebar `OrganizationSwitcher`, switch between workspaces, reload the page, and confirm the `<Suspense>` server loader restores your selected active organization.
- Open the Profile and Security modal from the sidebar footer, update your display name, username, password, or linked GitHub or Google account, and confirm `is_current` identifies your current session.
- Click Sign out and confirm any previously captured `Authorization: Bearer` token immediately returns `401`.
- Soft delete an organization from a second session while a first session still holds an unexpired JWT pointing to that org, navigate or trigger an API call in the first session, and confirm `OrgRecoveryDialog` opens on `403 org_inactive` without a redirect loop.

## 4. Permissions, invitations, last admin protection, and audit trail (AC-6)

- Open `/settings` as `org:admin` and confirm `General`, `Members`, and `Invitations` tabs render alongside Sandbox, Guardrails and Budgets, and Review Guidelines panels.
- Attempt to demote yourself or leave as the sole remaining `org:admin` and confirm `409 last_admin_required`.
- Create an invitation in the `Invitations` tab (`invite_url` copied to clipboard), accept it as a second verified user on `/invite/[token]`, promote the second user to `org:admin`, and then demote that user back to `org:member`: confirm the demoted user receives `403` immediately on their next `PATCH` without waiting for token expiry.
- Visit `/settings` as `org:member` and confirm the read only organization summary and Leave Organization button render while admin mutations stay blocked (`isAdmin` false).
- Attempt to soft delete an organization that owns a `queued`, `in_progress`, or `awaiting_input` task and confirm `409 org_has_active_tasks`; complete or cancel the task, retry delete, and confirm soft delete succeeds and switches to your next active organization (or clears `active_org_id`).
- Query `audit_logs` in PostgreSQL and confirm user auth events record with `org_id IS NULL` while organization, membership, and invitation mutations record with non null `org_id`.
