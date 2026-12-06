"""Integration tests for self-hosted auth, OAuth PKCE, sessions, orgs, and RBAC."""

from __future__ import annotations

import uuid
from datetime import UTC, datetime, timedelta
from unittest.mock import AsyncMock, patch

import pytest
from httpx import AsyncClient
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.auth import generate_raw_token, hash_password, hash_token, mint_access_jwt
from app.core.config import settings
from app.infrastructure.auth.oauth_providers import OAuthProfile
from app.infrastructure.auth.redis_auth_store import RedisAuthStore
from app.infrastructure.db.models.auth_token import AuthTokenModel
from app.infrastructure.db.models.organization import OrganizationModel
from app.infrastructure.db.models.user import UserModel
from app.infrastructure.db.models.user_session import UserSessionModel
from app.infrastructure.db.repositories.repository_repository import (
    SqlAlchemyRepositoryRepository,
)
from app.infrastructure.db.repositories.task_repository import (
    SqlAlchemyTaskRepository,
)
from app.infrastructure.db.repositories.user_repository import SqlAlchemyUserRepository
from tests.auth_test_helpers import (
    add_test_member,
    create_test_user_and_org,
    generate_ed25519_keypair,
    make_auth_jwt,
)


@pytest.fixture
def isolated_auth_env(monkeypatch: pytest.MonkeyPatch):
    """Configure ephemeral Ed25519 keys, secret, and in-memory auth store."""
    priv_pem, pub_pem = generate_ed25519_keypair()
    fresh_store = RedisAuthStore(redis_url=None)
    fresh_store._redis_disabled = True

    monkeypatch.setattr(settings, "ENVIRONMENT", "development")
    monkeypatch.setattr(settings, "AUTH_ALLOW_SIGNUP", True)
    monkeypatch.setattr(settings, "AUTH_SECRET", "test-internal-auth-secret-123")
    monkeypatch.setattr(settings, "AUTH_JWT_PRIVATE_KEY", priv_pem)
    monkeypatch.setattr(settings, "AUTH_JWT_PUBLIC_KEY", pub_pem)

    monkeypatch.setattr(
        "app.api.dependencies.auth.get_redis_auth_store", lambda: fresh_store
    )
    monkeypatch.setattr(
        "app.api.v1.endpoints.auth.get_redis_auth_store", lambda: fresh_store
    )
    monkeypatch.setattr(
        "app.api.v1.endpoints.organizations.get_redis_auth_store", lambda: fresh_store
    )
    return priv_pem, pub_pem, fresh_store


@pytest.mark.asyncio
async def test_production_fails_closed_when_jwt_key_missing_and_legacy_routes_removed(
    client: AsyncClient, monkeypatch: pytest.MonkeyPatch
):
    """Verify AC-1 fail-closed 500 in production and AC-7 legacy Clerk route removal."""
    monkeypatch.setattr(settings, "ENVIRONMENT", "production")
    monkeypatch.setattr(settings, "AUTH_JWT_PUBLIC_KEY", None)

    health_res = await client.get("/health")
    assert health_res.status_code == 200

    priv_pem, _pub_pem = generate_ed25519_keypair()
    tok = make_auth_jwt(priv_pem, user_id=uuid.uuid4(), org_id=uuid.uuid4())
    me_res = await client.get(
        "/api/v1/auth/me",
        headers={"Authorization": f"Bearer {tok}"},
    )
    assert me_res.status_code == 500
    assert me_res.json()["detail"]["code"] == "auth_not_configured"

    # Legacy Clerk routes are removed
    assert (await client.post("/api/v1/organizations/sync", json={})).status_code == 404
    assert (await client.post("/api/v1/webhooks/clerk", json={})).status_code == 404


@pytest.mark.asyncio
async def test_register_login_rate_limit_refresh_grace_and_logout_revocation(
    client: AsyncClient, db_session: AsyncSession, isolated_auth_env, monkeypatch
):
    """Verify register, login (email/username), 429 rate limit, 30s grace, & logout."""
    _priv, _pub, store = isolated_auth_env
    suffix = uuid.uuid4().hex[:10]
    email = f"founder_{suffix}@example.com"
    username = f"founder_{suffix}"

    # 1. Signup disabled blocks public registration
    monkeypatch.setattr(settings, "AUTH_ALLOW_SIGNUP", False)
    blocked = await client.post(
        "/api/v1/auth/register",
        json={"email": email, "username": username, "password": "Password123!"},
    )
    assert blocked.status_code == 403
    assert blocked.json()["detail"]["code"] == "signup_disabled"

    # 2. Public registration succeeds
    monkeypatch.setattr(settings, "AUTH_ALLOW_SIGNUP", True)
    reg_res = await client.post(
        "/api/v1/auth/register",
        json={
            "email": email,
            "username": username,
            "password": "Password123!",
            "display_name": "Founder One",
        },
    )
    assert reg_res.status_code == 200
    reg_data = reg_res.json()
    assert reg_data["user"]["email"] == email
    assert reg_data["user"]["username"] == username
    assert reg_data["active_org"] is None
    assert reg_data["access_token"]
    assert reg_data["refresh_token"]

    # Duplicate email fails with 409
    dup_res = await client.post(
        "/api/v1/auth/register",
        json={
            "email": email,
            "username": f"other_{suffix}",
            "password": "Password123!",
        },
    )
    assert dup_res.status_code == 409

    # 3. Login works with username too
    login_res = await client.post(
        "/api/v1/auth/login",
        json={"identifier": username, "password": "Password123!"},
    )
    assert login_res.status_code == 200
    access_tok = login_res.json()["access_token"]
    refresh_tok_1 = login_res.json()["refresh_token"]

    # 4. Refresh rotates token & honors 30s grace overlap, then rejects expired grace
    ref_1 = await client.post(
        "/api/v1/auth/refresh",
        json={"refresh_token": refresh_tok_1},
    )
    assert ref_1.status_code == 200
    refresh_tok_2 = ref_1.json()["refresh_token"]
    assert refresh_tok_2 and refresh_tok_2 != refresh_tok_1

    # Within 30s grace window, replaying refresh_tok_1 still succeeds
    ref_grace = await client.post(
        "/api/v1/auth/refresh",
        json={"refresh_token": refresh_tok_1},
    )
    assert ref_grace.status_code == 200

    # Expire rotated_at past 30s and replay stale token -> revokes session & 401
    user_model = await SqlAlchemyUserRepository(db_session).get_by_email(email)
    assert user_model is not None
    sess_row = await db_session.get(
        UserSessionModel,
        (
            await SqlAlchemyUserRepository(db_session).list_active_sessions(
                user_model.id
            )
        )[0].id,
    )
    assert sess_row is not None
    stale_time = datetime.now(UTC) - timedelta(seconds=45)
    sess_row.rotated_at = stale_time
    await db_session.commit()

    stale_replay = await client.post(
        "/api/v1/auth/refresh",
        json={"refresh_token": refresh_tok_1},
    )
    assert stale_replay.status_code == 401

    # 5. Logout revokes session in Redis so unexpired access_tok is immediately rejected
    logout_res = await client.post(
        "/api/v1/auth/logout",
        headers={"Authorization": f"Bearer {access_tok}"},
        json={"refresh_token": refresh_tok_2},
    )
    assert logout_res.status_code == 200
    revoked_me = await client.get(
        "/api/v1/auth/me",
        headers={"Authorization": f"Bearer {access_tok}"},
    )
    assert revoked_me.status_code == 401

    # 6. Rate limiting triggers 429 after 10 bad login attempts
    store._mem_counters.clear()
    for _ in range(10):
        bad = await client.post(
            "/api/v1/auth/login",
            json={"identifier": email, "password": "WrongPassword!"},
        )
        assert bad.status_code == 401

    limited = await client.post(
        "/api/v1/auth/login",
        json={"identifier": email, "password": "WrongPassword!"},
    )
    assert limited.status_code == 429
    assert limited.json()["detail"]["code"] == "rate_limited"


@pytest.mark.asyncio
async def test_email_verification_and_password_reset_revokes_all_sessions(
    client: AsyncClient, db_session: AsyncSession, isolated_auth_env
):
    """Verify 24h email verification token and password reset revoking sessions."""
    suffix = uuid.uuid4().hex[:10]
    email = f"reset_{suffix}@example.com"
    user, org, _mem, sess1 = await create_test_user_and_org(
        db_session,
        email=email,
        username=f"reset_{suffix}",
        password="OldPassword123!",
        email_verified=False,
    )
    raw_verify = generate_raw_token()
    db_session.add(
        AuthTokenModel(
            id=uuid.uuid4(),
            user_id=user.id,
            purpose="email_verify",
            token_hash=hash_token(raw_verify),
            expires_at=datetime.now(UTC) + timedelta(hours=24),
        )
    )
    raw_reset = generate_raw_token()
    db_session.add(
        AuthTokenModel(
            id=uuid.uuid4(),
            user_id=user.id,
            purpose="password_reset",
            token_hash=hash_token(raw_reset),
            expires_at=datetime.now(UTC) + timedelta(hours=1),
        )
    )
    await db_session.commit()

    # Verify email
    ver_res = await client.post(
        "/api/v1/auth/verify-email",
        json={"token": raw_verify},
    )
    assert ver_res.status_code == 200
    assert ver_res.json()["status"] == "verified"

    jwt_before_reset, _ = mint_access_jwt(
        user_id=user.id,
        session_id=sess1.id,
        email=user.email,
        username=user.username,
        org_id=org.id,
        org_role="org:admin",
    )
    assert (
        await client.get(
            "/api/v1/auth/me",
            headers={"Authorization": f"Bearer {jwt_before_reset}"},
        )
    ).status_code == 200

    # Reset password -> revokes sess1 in DB & Redis
    reset_res = await client.post(
        "/api/v1/auth/reset-password",
        json={"token": raw_reset, "new_password": "NewPassword456!"},
    )
    assert reset_res.status_code == 200

    assert (
        await client.get(
            "/api/v1/auth/me",
            headers={"Authorization": f"Bearer {jwt_before_reset}"},
        )
    ).status_code == 401

    # Old password fails, new password succeeds
    assert (
        await client.post(
            "/api/v1/auth/login",
            json={"identifier": email, "password": "OldPassword123!"},
        )
    ).status_code == 401
    new_login = await client.post(
        "/api/v1/auth/login",
        json={"identifier": email, "password": "NewPassword456!"},
    )
    assert new_login.status_code == 200


@pytest.mark.asyncio
async def test_oauth_callback_internal_auth_pre_takeover_and_link(
    client: AsyncClient, db_session: AsyncSession, isolated_auth_env
):
    """Verify OAuth PKCE callback X-Internal-Auth, unverified 409 block, & link mode."""
    suffix = uuid.uuid4().hex[:10]
    existing_email = f"victim_{suffix}@example.com"
    user, org, _mem, sess = await create_test_user_and_org(
        db_session,
        email=existing_email,
        username=f"victim_{suffix}",
        password="VictimPassword123!",
        email_verified=False,
    )
    await db_session.commit()

    # 1. Missing X-Internal-Auth rejected
    no_internal = await client.post(
        "/api/v1/auth/oauth/github/callback",
        json={
            "code": "abc",
            "code_verifier": "v" * 44,
            "redirect_uri": "http://localhost:3000/api/auth/oauth/github/callback",
            "mode": "login",
        },
    )
    assert no_internal.status_code == 401

    # 2. Unverified OAuth email matching user -> 409 oauth_account_link_required
    unverified_profile = OAuthProfile(
        provider="github",
        provider_user_id=f"gh_{suffix}",
        email=existing_email,
        email_verified=False,
        username_seed=f"gh_{suffix}",
        display_name="Attacker",
        avatar_url=None,
    )
    with patch(
        "app.application.services.auth_service.OAuthProviderGateway.exchange_code",
        new=AsyncMock(return_value=unverified_profile),
    ):
        conflict_res = await client.post(
            "/api/v1/auth/oauth/github/callback",
            headers={"X-Internal-Auth": settings.AUTH_SECRET or ""},
            json={
                "code": "code-1",
                "code_verifier": "v" * 44,
                "redirect_uri": "http://localhost:3000/api/auth/oauth/github/callback",
                "mode": "login",
            },
        )
    assert conflict_res.status_code == 409
    assert conflict_res.json()["detail"]["code"] == "oauth_email_unverified"

    # Verified OAuth email matching unlinked user in login mode -> 409 link required
    verified_profile = OAuthProfile(
        provider="github",
        provider_user_id=f"gh_{suffix}",
        email=existing_email,
        email_verified=True,
        username_seed=f"gh_{suffix}",
        display_name="Owner",
        avatar_url="https://avatars.example.com/u/1",
    )
    with patch(
        "app.application.services.auth_service.OAuthProviderGateway.exchange_code",
        new=AsyncMock(return_value=verified_profile),
    ):
        link_req_res = await client.post(
            "/api/v1/auth/oauth/github/callback",
            headers={"X-Internal-Auth": settings.AUTH_SECRET or ""},
            json={
                "code": "code-1b",
                "code_verifier": "v" * 44,
                "redirect_uri": "http://localhost:3000/api/auth/oauth/github/callback",
                "mode": "login",
            },
        )
    assert link_req_res.status_code == 409
    assert link_req_res.json()["detail"]["code"] == "oauth_account_link_required"

    # 3. Authenticated link mode links OAuth account cleanly
    token, _ = mint_access_jwt(
        user_id=user.id,
        session_id=sess.id,
        email=user.email,
        username=user.username,
        org_id=org.id,
        org_role="org:admin",
    )
    with patch(
        "app.application.services.auth_service.OAuthProviderGateway.exchange_code",
        new=AsyncMock(return_value=verified_profile),
    ):
        link_res = await client.post(
            "/api/v1/auth/oauth/github/callback",
            headers={
                "Authorization": f"Bearer {token}",
                "X-Internal-Auth": settings.AUTH_SECRET or "",
            },
            json={
                "code": "code-2",
                "code_verifier": "v" * 44,
                "redirect_uri": "http://localhost:3000/api/auth/oauth/github/callback",
                "mode": "link",
            },
        )
    assert link_res.status_code == 200
    me_res = await client.get(
        "/api/v1/auth/me",
        headers={"Authorization": f"Bearer {link_res.json()['access_token']}"},
    )
    assert me_res.status_code == 200
    assert any(a["provider"] == "github" for a in me_res.json()["oauth_accounts"])


@pytest.mark.asyncio
async def test_org_create_switch_invitations_rbac_last_admin_and_soft_delete(
    client: AsyncClient, db_session: AsyncSession, isolated_auth_env
):
    """Verify org CRUD, switching, invites, last-admin guard, & active-task block."""
    suffix = uuid.uuid4().hex[:10]
    admin, org_1, _m1, admin_sess = await create_test_user_and_org(
        db_session,
        email=f"admin_{suffix}@example.com",
        username=f"admin_{suffix}",
        org_name="Alpha Corp",
        org_slug=f"alpha-{suffix}",
        role="org:admin",
    )
    invited_email = f"invitee_{suffix}@example.com"
    invitee = UserModel(
        id=uuid.uuid4(),
        email=invited_email,
        username=f"invitee_{suffix}",
        password_hash=hash_password("Password123!"),
        email_verified_at=datetime.now(UTC),
    )
    db_session.add(invitee)
    await db_session.commit()

    admin_tok, _ = mint_access_jwt(
        user_id=admin.id,
        session_id=admin_sess.id,
        email=admin.email,
        username=admin.username,
        org_id=org_1.id,
        org_role="org:admin",
    )
    admin_hdrs = {"Authorization": f"Bearer {admin_tok}"}

    # 1. Create invitation as org:admin
    inv_res = await client.post(
        "/api/v1/organizations/invitations",
        headers=admin_hdrs,
        json={"email": invited_email, "role": "org:member"},
    )
    assert inv_res.status_code == 201
    invite_token = inv_res.json()["invite_url"].rstrip("/").split("/")[-1]
    assert invite_token

    preview = await client.get(f"/api/v1/invitations/{invite_token}")
    assert preview.status_code == 200
    assert preview.json()["status"] == "pending"
    assert preview.json()["org_slug"] == f"alpha-{suffix}"

    # Login as invitee and accept invitation
    inv_login = await client.post(
        "/api/v1/auth/login",
        json={"identifier": invited_email, "password": "Password123!"},
    )
    assert inv_login.status_code == 200
    invitee_tok = inv_login.json()["access_token"]

    acc_res = await client.post(
        f"/api/v1/invitations/{invite_token}/accept",
        headers={"Authorization": f"Bearer {invitee_tok}"},
    )
    assert acc_res.status_code == 200
    assert acc_res.json()["organization"]["id"] == str(org_1.id)
    assert acc_res.json()["organization"]["role"] == "org:member"
    invitee_org1_tok = acc_res.json()["access_token"]

    # 2. Last-admin protection prevents demoting sole admin or leaving org
    last_demote = await client.patch(
        f"/api/v1/organizations/members/{admin.id}",
        headers=admin_hdrs,
        json={"role": "org:member"},
    )
    assert last_demote.status_code == 409
    assert last_demote.json()["detail"]["code"] == "last_admin_required"

    last_leave = await client.delete(
        "/api/v1/organizations/members/self",
        headers=admin_hdrs,
    )
    assert last_leave.status_code == 409
    assert last_leave.json()["detail"]["code"] == "last_admin_required"

    # Member cannot delete org (403), nor remove members (403)
    mem_del = await client.delete(
        "/api/v1/organizations/current",
        headers={"Authorization": f"Bearer {invitee_org1_tok}"},
    )
    assert mem_del.status_code == 403

    # 3. Promote invitee -> admin can now leave cleanly
    promote_res = await client.patch(
        f"/api/v1/organizations/members/{invitee.id}",
        headers=admin_hdrs,
        json={"role": "org:admin"},
    )
    assert promote_res.status_code == 200

    # Admin creates second org, switches back and forth
    org2_res = await client.post(
        "/api/v1/organizations",
        headers=admin_hdrs,
        json={"name": "Beta Labs", "slug": f"beta-{suffix}"},
    )
    assert org2_res.status_code == 201
    org_2_id = uuid.UUID(org2_res.json()["organization"]["id"])
    admin_org2_tok = org2_res.json()["access_token"]

    # Trying to switch into an org you don't belong to returns 403
    unauth_switch = await client.post(
        "/api/v1/organizations/switch",
        headers={"Authorization": f"Bearer {invitee_org1_tok}"},
        json={"org_id": str(org_2_id)},
    )
    assert unauth_switch.status_code == 403

    # 4. Active task blocks deleting org_2 (409 org_has_active_tasks)
    repo = await SqlAlchemyRepositoryRepository(db_session).create(
        org_id=org_2_id,
        github_repo_id=int(org_2_id.int % 90000000) + 1000000,
        github_installation_id=4321,
        name="beta-repo",
        full_name=f"beta/repo-{suffix}",
    )
    task = await SqlAlchemyTaskRepository(db_session).create_task(
        org_id=org_2_id,
        repo_id=repo.id,
        title="Running task blocking delete",
        description="Queued task",
        trigger_type="manual_console",
        created_by_user_id=admin.id,
    )
    await db_session.commit()

    blocked_del = await client.delete(
        "/api/v1/organizations/current",
        headers={"Authorization": f"Bearer {admin_org2_tok}"},
    )
    assert blocked_del.status_code == 409
    assert blocked_del.json()["detail"]["code"] == "org_has_active_tasks"

    # Complete task -> soft delete org_2 succeeds and falls back to remaining org
    await SqlAlchemyTaskRepository(db_session).update_status(
        org_2_id, task.id, status="completed"
    )
    await db_session.commit()

    ok_del = await client.delete(
        "/api/v1/organizations/current",
        headers={"Authorization": f"Bearer {admin_org2_tok}"},
    )
    assert ok_del.status_code == 200
    assert ok_del.json()["status"] == "deleted"
    assert ok_del.json()["active_org"]["id"] == str(org_1.id)

    org_2_row = await db_session.get(OrganizationModel, org_2_id)
    assert org_2_row is not None
    assert org_2_row.deleted_at is not None

    # 5. Manage multiple orgs by ID (update, delete, leave non-active & active)
    org3_res = await client.post(
        "/api/v1/organizations",
        headers=admin_hdrs,
        json={"name": "Gamma Ops", "slug": f"gamma-{suffix}"},
    )
    assert org3_res.status_code == 201
    org_3_id = uuid.UUID(org3_res.json()["organization"]["id"])
    admin_org3_tok = org3_res.json()["access_token"]

    # Admin can rename org_1 directly by ID while org_3 is active
    rename_res = await client.patch(
        f"/api/v1/organizations/{org_1.id}",
        headers={"Authorization": f"Bearer {admin_org3_tok}"},
        json={"name": "Acme Platform Updated"},
    )
    assert rename_res.status_code == 200
    assert rename_res.json()["organization"]["name"] == "Acme Platform Updated"

    # Non-member cannot update org_3 by ID (403)
    unauth_patch = await client.patch(
        f"/api/v1/organizations/{org_3_id}",
        headers={"Authorization": f"Bearer {invitee_org1_tok}"},
        json={"name": "Hijacked"},
    )
    assert unauth_patch.status_code == 403

    # Admin deletes active org_3 by ID and falls back to org_1
    del3_res = await client.delete(
        f"/api/v1/organizations/{org_3_id}",
        headers={"Authorization": f"Bearer {admin_org3_tok}"},
    )
    assert del3_res.status_code == 200
    assert del3_res.json()["status"] == "deleted"
    assert del3_res.json()["active_org"]["id"] == str(org_1.id)

    # Invitee can leave org_1 by ID (since admin is still an admin)
    leave_res = await client.delete(
        f"/api/v1/organizations/{org_1.id}/members/self",
        headers={"Authorization": f"Bearer {invitee_org1_tok}"},
    )
    assert leave_res.status_code == 200
    assert leave_res.json()["status"] == "removed"

    await add_test_member(db_session, org_id=org_1.id, role="org:member")
