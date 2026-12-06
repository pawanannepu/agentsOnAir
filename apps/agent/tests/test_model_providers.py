"""Tests for organization AI model provider keys (OpenAI, Anthropic, OpenRouter)."""

import uuid

import pytest
from httpx import AsyncClient
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.application.services.model_provider_resolver import (
    resolve_org_model_config,
)
from app.core.config import settings
from app.core.pricing import get_model_rate
from app.infrastructure.db.models.audit_log import AuditLogModel
from app.infrastructure.db.models.credential import CredentialModel
from app.infrastructure.db.repositories.credential_repository import (
    SqlAlchemyCredentialRepository,
)
from app.infrastructure.db.repositories.organization_repository import (
    SqlAlchemyOrganizationRepository,
)
from tests.auth_test_helpers import (
    add_test_member,
    create_test_user_and_org,
    generate_ed25519_keypair,
    make_auth_jwt,
)

_PRIV_PEM, _PUB_PEM = generate_ed25519_keypair()


@pytest.fixture(autouse=True)
def _configure_auth_key(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(settings, "AUTH_JWT_PUBLIC_KEY", _PUB_PEM)
    monkeypatch.setattr(settings, "OPENAI_API_KEY", None)
    monkeypatch.setattr(settings, "ANTHROPIC_API_KEY", None)
    monkeypatch.setattr(settings, "OPENROUTER_API_KEY", None)


def _auth_headers(
    org_id: uuid.UUID,
    *,
    user_id: uuid.UUID,
    session_id: uuid.UUID,
    org_role: str = "org:admin",
) -> dict[str, str]:
    token = make_auth_jwt(
        _PRIV_PEM,
        user_id=user_id,
        session_id=session_id,
        org_id=org_id,
        org_role=org_role,
    )
    return {"Authorization": f"Bearer {token}"}


@pytest.mark.asyncio
async def test_model_providers_crud_encryption_and_resolution(
    client: AsyncClient, db_session: AsyncSession
):
    """Admins can configure OpenAI, Anthropic, and OpenRouter keys encrypted at rest."""
    admin_u, org, _am, s_admin = await create_test_user_and_org(
        db_session,
        org_name="Model Providers Org",
        org_slug=f"mp-org-{uuid.uuid4().hex[:8]}",
        role="org:admin",
    )
    member_u, _mm, s_member = await add_test_member(
        db_session, org_id=org.id, role="org:member"
    )
    await db_session.commit()

    admin_hdrs = _auth_headers(
        org.id, user_id=admin_u.id, session_id=s_admin.id, org_role="org:admin"
    )
    member_hdrs = _auth_headers(
        org.id, user_id=member_u.id, session_id=s_member.id, org_role="org:member"
    )

    # Non-admin cannot read or mutate model provider keys
    mem_res = await client.get(
        "/api/v1/organizations/model-providers", headers=member_hdrs
    )
    assert mem_res.status_code == 403

    # Initial GET shows all 3 providers unconfigured
    init_res = await client.get(
        "/api/v1/organizations/model-providers", headers=admin_hdrs
    )
    assert init_res.status_code == 200
    init_data = init_res.json()
    assert [p["provider"] for p in init_data["providers"]] == [
        "openai",
        "anthropic",
        "openrouter",
    ]
    assert all(not p["configured"] for p in init_data["providers"])

    # Invalid short key rejected with 422
    bad_res = await client.put(
        "/api/v1/organizations/model-providers/openai",
        headers=admin_hdrs,
        json={"api_key": "short"},
    )
    assert bad_res.status_code == 422

    # Unknown provider rejected with 422
    unknown_res = await client.put(
        "/api/v1/organizations/model-providers/invalid_provider",
        headers=admin_hdrs,
        json={"api_key": "sk-valid-secret-key-1234"},
    )
    assert unknown_res.status_code == 422

    # Store OpenAI key
    openai_secret = "sk-proj-test-openai-secret-987654"
    put_openai = await client.put(
        "/api/v1/organizations/model-providers/openai",
        headers=admin_hdrs,
        json={"api_key": openai_secret},
    )
    assert put_openai.status_code == 200
    openai_body = put_openai.json()
    assert openai_body["active_provider"] == "openai"
    assert openai_body["active_model"] == ""
    assert openai_secret not in put_openai.text

    # Store Anthropic and OpenRouter keys too
    anthropic_secret = "sk-ant-test-anthropic-secret-123456"
    put_ant = await client.put(
        "/api/v1/organizations/model-providers/anthropic",
        headers=admin_hdrs,
        json={"api_key": anthropic_secret, "set_active": False},
    )
    assert put_ant.status_code == 200
    assert put_ant.json()["active_provider"] == "openai"

    openrouter_secret = "sk-or-v1-test-openrouter-secret-7777"
    put_or = await client.put(
        "/api/v1/organizations/model-providers/openrouter",
        headers=admin_hdrs,
        json={"api_key": openrouter_secret, "set_active": True},
    )
    assert put_or.status_code == 200
    or_body = put_or.json()
    assert or_body["active_provider"] == "openrouter"
    assert or_body["active_model"] == ""
    assert all(p["configured"] for p in or_body["providers"])
    assert openrouter_secret not in put_or.text

    # Verify DB stores ciphertext, never plaintext, and audit logs omit secrets
    cred_rows = (
        (
            await db_session.execute(
                select(CredentialModel).where(CredentialModel.org_id == org.id)
            )
        )
        .scalars()
        .all()
    )
    assert len(cred_rows) == 3
    for row in cred_rows:
        assert openai_secret not in row.encrypted_data
        assert anthropic_secret not in row.encrypted_data
        assert openrouter_secret not in row.encrypted_data

    audit_rows = (
        (
            await db_session.execute(
                select(AuditLogModel).where(
                    AuditLogModel.org_id == org.id,
                    AuditLogModel.action == "model_provider_key.updated",
                )
            )
        )
        .scalars()
        .all()
    )
    assert len(audit_rows) == 3
    for a in audit_rows:
        assert openai_secret not in str(a.payload_after)
        assert openrouter_secret not in str(a.payload_after)

    # Verify resolver decrypts active OpenRouter key
    org_repo = SqlAlchemyOrganizationRepository(db_session)
    cred_repo = SqlAlchemyCredentialRepository(db_session)
    loaded_org = await org_repo.get_by_id(org.id)
    resolved = await resolve_org_model_config(cred_repo, loaded_org)
    assert resolved.provider == "openrouter"
    assert resolved.model == "anthropic/claude-sonnet-4"
    assert resolved.api_key == openrouter_secret

    # Switch active provider via PATCH /organizations/settings
    patch_res = await client.patch(
        "/api/v1/organizations/settings",
        headers=admin_hdrs,
        json={"llm_provider": "openai", "llm_model": "o3-mini"},
    )
    assert patch_res.status_code == 200
    loaded_org = await org_repo.get_by_id(org.id)
    resolved_openai = await resolve_org_model_config(cred_repo, loaded_org)
    assert resolved_openai.provider == "openai"
    assert resolved_openai.model == "o3-mini"
    assert resolved_openai.api_key == openai_secret

    # Delete active OpenAI key -> falls back cleanly to remaining configured provider
    del_res = await client.delete(
        "/api/v1/organizations/model-providers/openai",
        headers=admin_hdrs,
    )
    assert del_res.status_code == 200
    del_body = del_res.json()
    assert del_body["active_provider"] in ("anthropic", "openrouter")
    openai_status = next(p for p in del_body["providers"] if p["provider"] == "openai")
    assert openai_status["configured"] is False


def test_openrouter_prefixed_model_pricing():
    """Verify OpenRouter 'provider/model' slugs resolve to base pricing rates."""
    direct = get_model_rate("claude-sonnet-4")
    prefixed = get_model_rate("anthropic/claude-sonnet-4")
    assert prefixed == direct
    assert get_model_rate("openai/gpt-4o") == get_model_rate("gpt-4o")


@pytest.mark.asyncio
async def test_list_organization_provider_models_live(
    client: AsyncClient,
    db_session: AsyncSession,
    monkeypatch: pytest.MonkeyPatch,
):
    """Verify /model-providers/{provider}/models fetches live models via key."""
    monkeypatch.setattr(settings, "OPENROUTER_API_KEY", None)
    admin_u, org, _am, s_admin = await create_test_user_and_org(
        db_session,
        org_name="Live Models Org",
        org_slug=f"live-models-{uuid.uuid4().hex[:8]}",
        role="org:admin",
    )
    await db_session.commit()
    admin_hdrs = _auth_headers(
        org.id, user_id=admin_u.id, session_id=s_admin.id, org_role="org:admin"
    )

    # Unconfigured provider -> 404
    missing_res = await client.get(
        "/api/v1/organizations/model-providers/openrouter/models",
        headers=admin_hdrs,
    )
    assert missing_res.status_code == 404

    secret_key = "sk-or-v1-live-models-999999"
    save_res = await client.put(
        "/api/v1/organizations/model-providers/openrouter",
        headers=admin_hdrs,
        json={"api_key": secret_key, "set_active": True},
    )
    assert save_res.status_code == 200

    seen: list[tuple[str, str, float | None]] = []

    async def fake_list_models_catalog(
        _self, *, provider: str, api_key: str, budget_usd: float | None = None
    ) -> dict:
        seen.append((provider, api_key, budget_usd))
        models = [
            {
                "id": "qwen/qwen3-coder:free",
                "name": "Qwen 3 Coder",
                "is_free": True,
                "input_cost_per_million_usd": 0.0,
                "output_cost_per_million_usd": 0.0,
            },
        ]
        if budget_usd is None or budget_usd > 0:
            models.append(
                {
                    "id": "google/gemini-2.5-pro",
                    "name": "Gemini 2.5 Pro",
                    "is_free": False,
                    "input_cost_per_million_usd": 1.25,
                    "output_cost_per_million_usd": 10.0,
                }
            )
        return {
            "models": models,
            "total_models": 2,
            "detected_budget_usd": 0.0 if budget_usd == 0 else None,
            "applied_budget_usd": budget_usd,
            "is_free_tier": budget_usd == 0,
        }

    from app.core.pricing import estimate_cost_cents
    from app.infrastructure.llm.client import LLMChatClient

    monkeypatch.setattr(LLMChatClient, "list_models_catalog", fake_list_models_catalog)

    assert estimate_cost_cents("google/gemma-4-31b-it:free", 50000, 10000) == 0

    models_res = await client.get(
        "/api/v1/organizations/model-providers/openrouter/models?budget_usd=0",
        headers=admin_hdrs,
    )
    assert models_res.status_code == 200
    body = models_res.json()
    assert body["provider"] == "openrouter"
    assert body["total_models"] == 2
    assert body["applied_budget_usd"] == 0.0
    assert [m["id"] for m in body["models"]] == ["qwen/qwen3-coder:free"]
    assert seen == [("openrouter", secret_key, 0.0)]


@pytest.mark.asyncio
async def test_openrouter_key_budget_sync_10_vs_100_and_zero_budget_free_nemotron(
    client: AsyncClient,
    db_session: AsyncSession,
    monkeypatch: pytest.MonkeyPatch,
):
    """Verify $10 key on $100 account shows $10 cap & $0 key + nemotron charges $0."""
    from app.application.services.usage_tracker import UsageTracker
    from app.core.pricing import estimate_cost_cents
    from app.domain.services.policy_evaluator import EffectiveGuardrailPolicy
    from app.infrastructure.db.repositories.usage_repository import (
        SqlAlchemyUsageRepository,
    )
    from app.infrastructure.llm.client import LLMChatClient, ProviderKeyBudget

    monkeypatch.setattr(settings, "OPENROUTER_API_KEY", None)
    admin_u, org, _am, s_admin = await create_test_user_and_org(
        db_session,
        org_name="Key Budget Org",
        org_slug=f"key-budget-{uuid.uuid4().hex[:8]}",
        role="org:admin",
    )
    await db_session.commit()
    admin_hdrs = _auth_headers(
        org.id, user_id=admin_u.id, session_id=s_admin.id, org_role="org:admin"
    )

    # Case 1: $100 OpenRouter account credits with an API key capped at $10.00
    current_budget = ProviderKeyBudget(
        provider="openrouter",
        key_limit_usd=10.0,
        key_usage_usd=0.0,
        key_remaining_usd=10.0,
        account_credits_usd=100.0,
        account_usage_usd=0.0,
        account_remaining_usd=100.0,
        detected_budget_usd=10.0,
        effective_budget_limit_usd=10.0,
        is_free_tier=False,
    )

    async def fake_fetch_key_budget(_self, *, provider: str, api_key: str):
        return current_budget if provider == "openrouter" else None

    monkeypatch.setattr(LLMChatClient, "fetch_key_budget", fake_fetch_key_budget)

    save_res = await client.put(
        "/api/v1/organizations/model-providers/openrouter",
        headers=admin_hdrs,
        json={"api_key": "sk-or-v1-ten-dollar-key", "set_active": True},
    )
    assert save_res.status_code == 200
    save_body = save_res.json()
    assert save_body["active_provider_budget"]["key_limit_usd"] == 10.0
    assert save_body["active_provider_budget"]["account_credits_usd"] == 100.0

    usage_res = await client.get("/api/v1/organizations/usage", headers=admin_hdrs)
    assert usage_res.status_code == 200
    usage_body = usage_res.json()
    assert usage_body["max_monthly_org_cost_cents"] == 1000
    assert usage_body["remaining_cents"] == 1000
    assert usage_body["total_cost_cents"] == 0
    assert usage_body["budget_source"] == "provider_key"
    assert usage_body["provider_key_limit_usd"] == 10.0
    assert usage_body["provider_account_credits_usd"] == 100.0

    # Case 2: $0.00 API key budget + free NVIDIA Nemotron model
    current_budget = ProviderKeyBudget(
        provider="openrouter",
        key_limit_usd=0.0,
        key_usage_usd=0.0,
        key_remaining_usd=0.0,
        account_credits_usd=0.0,
        account_usage_usd=0.0,
        account_remaining_usd=0.0,
        detected_budget_usd=0.0,
        effective_budget_limit_usd=0.0,
        is_free_tier=True,
    )

    usage_zero_res = await client.get("/api/v1/organizations/usage", headers=admin_hdrs)
    assert usage_zero_res.status_code == 200
    zero_body = usage_zero_res.json()
    assert zero_body["max_monthly_org_cost_cents"] == 0
    assert zero_body["max_task_cost_cents"] == 0
    assert zero_body["total_cost_cents"] == 0
    assert zero_body["remaining_cents"] == 0
    assert zero_body["is_free_tier"] is True

    # Verify free nvidia-nemotron model costs $0 even if response slug drops ':free'
    assert (
        estimate_cost_cents(
            "nvidia/nemotron-3-nano-30b-a3b",
            12000,
            4000,
            provider_cost_usd=0.0,
            requested_model="nvidia/nemotron-3-nano-30b-a3b:free",
        )
        == 0
    )
    assert (
        estimate_cost_cents(
            "nvidia/nemotron-3-nano-30b-a3b",
            12000,
            4000,
            requested_model="nvidia/nemotron-3-nano-30b-a3b:free",
        )
        == 0
    )

    # Verify UsageTracker permits $0 calls against $0 cap and blocks paid charges
    from app.infrastructure.db.repositories.repository_repository import (
        SqlAlchemyRepositoryRepository,
    )
    from app.infrastructure.db.repositories.task_repository import (
        SqlAlchemyTaskRepository,
    )
    from app.infrastructure.db.repositories.task_run_repository import (
        SqlAlchemyTaskRunRepository,
    )

    repo = await SqlAlchemyRepositoryRepository(db_session).create(
        org_id=org.id,
        github_repo_id=int(uuid.uuid4().int % 1_000_000_000),
        github_installation_id=4242,
        name="free-budget-repo",
        full_name="budget/free-budget-repo",
    )
    task = await SqlAlchemyTaskRepository(db_session).create_task(
        org_id=org.id,
        repo_id=repo.id,
        title="Run with free model",
        description="Verify $0 budget shows $0.00 everywhere",
        trigger_type="manual_console",
        branch_name="feat/free-budget",
    )
    task_run = await SqlAlchemyTaskRunRepository(db_session).create_run(
        org_id=org.id, task_id=task.id
    )
    await db_session.commit()

    tracker = UsageTracker(SqlAlchemyUsageRepository(session=db_session))
    zero_policy = EffectiveGuardrailPolicy(
        max_task_cost_cents=0,
        max_monthly_org_cost_cents=0,
    )
    assert await tracker.check_preflight(org.id, zero_policy, task_run=task_run) is None
    record_res, halt = await tracker.record_call_and_check(
        org_id=org.id,
        provider="openrouter",
        model="nvidia/nemotron-3-nano-30b-a3b",
        operation_type="forge",
        prompt_tokens=8000,
        completion_tokens=2000,
        policy=zero_policy,
        task_id=task.id,
        task_run=task_run,
        provider_cost_usd=0.0,
        requested_model="nvidia/nemotron-3-nano-30b-a3b:free",
        is_free_model=True,
    )
    assert halt is None
    assert record_res.org_month_cost_cents == 0
    assert record_res.task_run_cost_cents == 0
    await db_session.commit()

    # Verify /api/v1/tasks/{task_id} also reports $0.00 / $0.00 instead of $5.00
    task_detail_res = await client.get(f"/api/v1/tasks/{task.id}", headers=admin_hdrs)
    assert task_detail_res.status_code == 200
    detail_budget = task_detail_res.json()["budget_summary"]
    assert detail_budget["task_cost_cents"] == 0
    assert detail_budget["max_task_cost_cents"] == 0

    _paid_res, paid_halt = await tracker.record_call_and_check(
        org_id=org.id,
        provider="openrouter",
        model="openai/gpt-4o",
        operation_type="forge",
        prompt_tokens=1000,
        completion_tokens=500,
        policy=zero_policy,
        task_id=task.id,
        task_run=task_run,
        provider_cost_usd=0.02,
    )
    assert paid_halt == "budget_exceeded"

    # Even after prior monthly paid spend exists, free models must still run unblocked
    free_rerun = await SqlAlchemyTaskRunRepository(db_session).create_run(
        org_id=org.id, task_id=task.id
    )
    await db_session.commit()
    assert (
        await tracker.check_preflight(
            org.id, zero_policy, task_run=free_rerun, is_free_model=True
        )
        is None
    )
    free_res_after_paid, free_halt = await tracker.record_call_and_check(
        org_id=org.id,
        provider="openrouter",
        model="nvidia/nemotron-3-nano-30b-a3b:free",
        operation_type="forge",
        prompt_tokens=6000,
        completion_tokens=1500,
        policy=zero_policy,
        task_id=task.id,
        task_run=free_rerun,
        provider_cost_usd=0.0,
        requested_model="nvidia/nemotron-3-nano-30b-a3b:free",
        is_free_model=True,
    )
    assert free_halt is None
    assert free_res_after_paid.task_run_cost_cents == 0
