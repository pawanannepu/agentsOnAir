"""Tests for ARQ worker timeout/cancellation handling and LLM HTTP timeouts."""

from __future__ import annotations

import asyncio
import uuid

import httpx
import pytest
from sqlalchemy import delete, select
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker, create_async_engine
from sqlalchemy.pool import NullPool

from app.core.config import settings
from app.domain.exceptions import ExternalServiceError
from app.infrastructure.db.models.organization import OrganizationModel
from app.infrastructure.db.models.sandbox_run import SandboxRunModel
from app.infrastructure.db.models.task import TaskModel
from app.infrastructure.db.models.task_run import TaskRunModel
from app.infrastructure.db.repositories.repository_repository import (
    SqlAlchemyRepositoryRepository,
)
from app.infrastructure.events.redis_streamer import InMemoryOrRedisEventStreamer
from app.infrastructure.llm.client import LLMChatClient
from app.infrastructure.queue import worker
from tests.auth_test_helpers import create_test_user_and_org


def test_worker_settings_job_timeout_exceeds_max_guardrail():
    """ARQ job_timeout must exceed the 60-minute max org timeout setting."""
    assert worker.WorkerSettings.job_timeout >= 3900


@pytest.mark.asyncio
async def test_execute_task_job_cancelled_marks_pending_run_failed_and_cleans_sandbox(
    db_session: AsyncSession,
    monkeypatch: pytest.MonkeyPatch,
):
    """ARQ cancellation of a hung job finalizes task/run/step/sandbox cleanly."""
    _user, org, _membership, _session = await create_test_user_and_org(
        db_session,
        org_name="Worker Cancel Test Org",
        org_slug=f"worker-cancel-{uuid.uuid4().hex[:8]}",
    )
    repo_repo = SqlAlchemyRepositoryRepository(db_session)
    repo = await repo_repo.create(
        org_id=org.id,
        github_repo_id=int(uuid.uuid4().int % 1_000_000_000),
        github_installation_id=43210,
        name="cancel-repo",
        full_name="org/cancel-repo",
        default_branch="main",
    )
    task = TaskModel(
        org_id=org.id,
        repo_id=repo.id,
        title="Task interrupted by ARQ timeout",
        description="Simulates a stalled LLM call cancelled by ARQ.",
        trigger_type="manual",
        base_branch="main",
        status="in_progress",
    )
    db_session.add(task)
    await db_session.flush()
    run = TaskRunModel(
        org_id=org.id,
        task_id=task.id,
        run_number=1,
        status="pending",
    )
    db_session.add(run)
    await db_session.flush()
    sbx = SandboxRunModel(
        org_id=org.id,
        task_run_id=run.id,
        provider="docker",
        sandbox_id="docker-hang-1",
        status="active",
    )
    db_session.add(sbx)
    await db_session.commit()

    isolated_engine = create_async_engine(settings.DATABASE_URL, poolclass=NullPool)
    isolated_factory = async_sessionmaker(
        bind=isolated_engine,
        class_=AsyncSession,
        expire_on_commit=False,
        autocommit=False,
        autoflush=False,
    )
    streamer = InMemoryOrRedisEventStreamer()
    await streamer.append_event(
        task.id,
        "task.step",
        {"node": "forge_react_loop", "status": "running", "cycle": 1},
    )

    terminated_ids: list[str] = []

    class FakeRegistry:
        async def terminate_if_present(self, sandbox_id: str) -> None:
            terminated_ids.append(sandbox_id)

    class CancelledUseCase:
        async def execute(self, **_kwargs):
            raise asyncio.CancelledError()

    async def fake_build(_db, _org_id):
        return CancelledUseCase()

    monkeypatch.setattr(worker, "async_session_factory", isolated_factory)
    monkeypatch.setattr(worker, "get_event_streamer", lambda: streamer)
    monkeypatch.setattr(worker, "get_sandbox_registry", lambda: FakeRegistry())
    monkeypatch.setattr(worker, "_build_autonomous_loop_use_case", fake_build)

    try:
        with pytest.raises(asyncio.CancelledError):
            await worker.execute_task_job({}, str(org.id), str(task.id))

        async with isolated_factory() as verify_db:
            updated_task = (
                await verify_db.execute(
                    select(TaskModel).where(TaskModel.id == task.id)
                )
            ).scalar_one()
            updated_run = (
                await verify_db.execute(
                    select(TaskRunModel).where(TaskRunModel.id == run.id)
                )
            ).scalar_one()
            updated_sbx = (
                await verify_db.execute(
                    select(SandboxRunModel).where(SandboxRunModel.id == sbx.id)
                )
            ).scalar_one()

        assert updated_task.status == "failed"
        assert updated_run.status == "failed"
        assert updated_run.failure_reason is not None
        assert "timed out or was cancelled" in updated_run.failure_reason
        assert updated_sbx.status == "terminated"
        assert terminated_ids == ["docker-hang-1"]

        transcript_text, events, _ = await streamer.get_stream_transcript(task.id)
        assert "[worker:error] Execution failed:" in transcript_text
        assert any(
            e["event_type"] == "task.step"
            and e["data"].get("node") == "forge_react_loop"
            and e["data"].get("status") == "failed"
            for e in events
        )
        assert any(
            e["event_type"] == "task.status" and e["data"].get("status") == "failed"
            for e in events
        )
    finally:
        await streamer.clear_stream(task.id)
        async with isolated_factory() as cleanup_db:
            await cleanup_db.execute(
                delete(OrganizationModel).where(OrganizationModel.id == org.id)
            )
            await cleanup_db.commit()
        await isolated_engine.dispose()


@pytest.mark.asyncio
async def test_llm_client_post_json_converts_httpx_timeout_into_external_error():
    """HTTP timeouts from OpenRouter/OpenAI raise clear ExternalServiceError."""

    def handler(_request: httpx.Request) -> httpx.Response:
        raise httpx.ReadTimeout("timed out reading stream")

    mock_client = httpx.AsyncClient(transport=httpx.MockTransport(handler))
    llm = LLMChatClient(http_client=mock_client)
    try:
        with pytest.raises(ExternalServiceError) as exc_info:
            await llm._post_json(
                "https://openrouter.ai/api/v1/chat/completions",
                {"Authorization": "Bearer test"},
                {"model": "nvidia/nemotron-3-ultra:free", "messages": []},
            )
        assert "timed out after 90s" in str(exc_info.value)
        assert "nvidia/nemotron-3-ultra:free" in str(exc_info.value)

        with pytest.raises(ExternalServiceError) as get_exc_info:
            await llm._get_json(
                "https://openrouter.ai/api/v1/key",
                {"Authorization": "Bearer test"},
            )
        assert "timed out after 30s" in str(get_exc_info.value)
    finally:
        await mock_client.aclose()


@pytest.mark.asyncio
async def test_free_model_skips_budget_exceeded_on_empty_diff_or_zero_cap():
    """Free models bypass internal budget_exceeded in reviewer empty-diff & tracker."""
    from datetime import UTC, datetime

    from app.application.services.usage_tracker import UsageTracker
    from app.domain.entities.task_run import TaskRun
    from app.domain.entities.usage import (
        OrgMonthlyUsage,
        UsageEvent,
        UsageRecordResult,
    )
    from app.domain.services.policy_evaluator import EffectiveGuardrailPolicy
    from app.infrastructure.llm.agents import ReviewerCriticAgent
    from app.infrastructure.llm.reviewer_node import CodeReviewAnalyzerNode

    # 1. Empty diff shortcut on ReviewerCriticAgent with :free model
    critic = ReviewerCriticAgent(
        api_key="sk-or-test-key",
        model="nvidia/nemotron-3-ultra-550b-a55b:free",
        provider="openrouter",
        default_is_free=True,
    )
    review_res = await critic.evaluate(
        {"title": "Redesign"},
        diff="",
        test_output="",
    )
    assert review_res.is_free_model is True
    assert review_res.blocking_count == 1

    # 2. PR analyzer fallback with :free model
    analyzer = CodeReviewAnalyzerNode(
        api_key=None,
        model="nvidia/nemotron-3-ultra-550b-a55b:free",
        provider="openrouter",
        default_is_free=False,
    )
    pr_res = await analyzer.analyze("diff", "symbols")
    assert pr_res.is_free_model is True

    # 3. UsageTracker against $0.00 caps + 197c existing monthly paid spend
    class FakeUsageRepo:
        async def get_task_run_usage(
            self, _org_id: uuid.UUID, _task_run_id: uuid.UUID
        ) -> tuple[int, int]:
            return (0, 0)

        async def get_org_monthly_usage(
            self, org_id: uuid.UUID, billing_month: str
        ) -> OrgMonthlyUsage:
            return OrgMonthlyUsage(
                org_id=org_id,
                billing_month=billing_month,
                total_tokens=600000,
                total_cost_cents=197,
            )

        async def record_usage_isolated(self, **kwargs) -> UsageRecordResult:
            return UsageRecordResult(
                event=UsageEvent(
                    id=uuid.uuid4(),
                    org_id=kwargs["org_id"],
                    provider=kwargs["provider"],
                    model=kwargs["model"],
                    operation_type=kwargs["operation_type"],
                    prompt_tokens=kwargs["prompt_tokens"],
                    completion_tokens=kwargs["completion_tokens"],
                    estimated_cost_cents=kwargs["estimated_cost_cents"],
                ),
                task_run_tokens_used=114625,
                task_run_cost_cents=0,
                org_month_tokens=600280,
                org_month_cost_cents=197,
            )

    tracker = UsageTracker(FakeUsageRepo())  # type: ignore[arg-type]
    zero_policy = EffectiveGuardrailPolicy(
        max_task_cost_cents=0, max_monthly_org_cost_cents=0
    )
    run = TaskRun(
        id=uuid.uuid4(),
        org_id=uuid.uuid4(),
        task_id=uuid.uuid4(),
        run_number=1,
        started_at=datetime.now(UTC),
    )

    assert (
        await tracker.check_preflight(
            run.org_id,
            zero_policy,
            task_run=run,
            is_free_model=False,
            model="nvidia/nemotron-3-ultra-550b-a55b:free",
        )
        is None
    )

    _res, halt = await tracker.record_call_and_check(
        org_id=run.org_id,
        provider="openrouter",
        model="nvidia/nemotron-3-ultra-550b-a55b:free",
        operation_type="reviewer",
        prompt_tokens=review_res.prompt_tokens,
        completion_tokens=review_res.completion_tokens,
        policy=zero_policy,
        task_id=run.task_id,
        task_run=run,
        is_free_model=review_res.is_free_model,
    )
    assert halt is None

    # Non-free paid call still triggers budget_exceeded cleanly
    _paid_res, paid_halt = await tracker.record_call_and_check(
        org_id=run.org_id,
        provider="openrouter",
        model="openai/gpt-4o",
        operation_type="forge",
        prompt_tokens=1000,
        completion_tokens=500,
        policy=zero_policy,
        task_id=run.task_id,
        task_run=run,
        provider_cost_usd=0.05,
        is_free_model=False,
    )
    assert paid_halt == "budget_exceeded"


@pytest.mark.asyncio
async def test_json_mode_requests_json_object_and_falls_back_when_unsupported():
    """JSON mode asks for response_format, retrying without it if rejected."""
    import json as _json

    sent: list[dict] = []

    def handler(request: httpx.Request) -> httpx.Response:
        body = _json.loads(request.content)
        sent.append(body)
        if body.get("model") == "legacy/no-json-mode" and "response_format" in body:
            return httpx.Response(
                400, json={"error": {"message": "response_format is not supported"}}
            )
        return httpx.Response(
            200,
            json={
                "model": body["model"],
                "choices": [{"message": {"content": '{"action": "finish"}'}}],
                "usage": {"prompt_tokens": 3, "completion_tokens": 2},
            },
        )

    mock_client = httpx.AsyncClient(transport=httpx.MockTransport(handler))
    llm = LLMChatClient(http_client=mock_client)
    try:
        res = await llm.complete(
            provider="openrouter",
            model="amazon/ergo-1.0",
            api_key="sk-or-v1-test",
            messages=[{"role": "user", "content": "go"}],
            json_mode=True,
        )
        assert res.content == '{"action": "finish"}'
        assert sent[-1]["response_format"] == {"type": "json_object"}

        await llm.complete(
            provider="openai",
            model="gpt-test",
            api_key="sk-test",
            messages=[{"role": "user", "content": "go"}],
        )
        assert "response_format" not in sent[-1]

        sent.clear()
        res = await llm.complete(
            provider="openrouter",
            model="legacy/no-json-mode",
            api_key="sk-or-v1-test",
            messages=[{"role": "user", "content": "go"}],
            json_mode=True,
        )
        assert res.content == '{"action": "finish"}'
        assert len(sent) == 2
        assert "response_format" in sent[0]
        assert "response_format" not in sent[1]
    finally:
        await mock_client.aclose()
