"""ARQ background worker functions for task resumption and interruption watchdogs."""

import asyncio
import gzip
import logging
import tempfile
import uuid
from datetime import UTC, datetime
from typing import Any

from arq.connections import RedisSettings
from sqlalchemy import select, update
from sqlalchemy.exc import DBAPIError
from sqlalchemy.ext.asyncio import AsyncSession

from app.application.ports.event_streamer import EventStreamer
from app.core.config import settings
from app.infrastructure.db import session as db_session_module
from app.infrastructure.db.models.sandbox_run import SandboxRunModel
from app.infrastructure.db.models.task import TaskModel
from app.infrastructure.db.models.task_approval import TaskApprovalModel
from app.infrastructure.db.models.task_run import TaskRunModel
from app.infrastructure.db.repositories.audit_log_repository import (
    SqlAlchemyAuditLogRepository,
)
from app.infrastructure.db.repositories.task_transcript_repository import (
    SqlAlchemyTaskTranscriptRepository,
)
from app.infrastructure.db.session import async_session_factory
from app.infrastructure.events.redis_streamer import get_event_streamer
from app.infrastructure.sandbox.factory import get_sandbox_provider
from app.infrastructure.sandbox.registry import SandboxRegistry, get_sandbox_registry

logger = logging.getLogger(__name__)


async def handle_interruption_timeout(
    db: AsyncSession,
    org_id: uuid.UUID,
    task_id: uuid.UUID,
    expected_expires_at: datetime | None = None,
    *,
    event_streamer: EventStreamer | None = None,
    sandbox_registry: SandboxRegistry | None = None,
) -> bool:
    """Expire an awaiting_input task (approval or clarification) atomically."""
    stmt = (
        select(TaskModel)
        .where(
            TaskModel.id == task_id,
            TaskModel.org_id == org_id,
            TaskModel.deleted_at.is_(None),
        )
        .with_for_update()
    )
    task_model = (await db.execute(stmt)).scalar_one_or_none()
    if not task_model or task_model.status != "awaiting_input":
        return False

    if (
        expected_expires_at is not None
        and task_model.interruption_expires_at is not None
        and abs(
            (task_model.interruption_expires_at - expected_expires_at).total_seconds()
        )
        > 5
    ):
        return False

    now = datetime.now(UTC)
    is_approval = task_model.interruption_type == "approval"
    failure_reason = "approval_expired" if is_approval else "interruption_timeout"

    # Atomically claim any pending approval row before failing the task
    if is_approval:
        exp_stmt = (
            update(TaskApprovalModel)
            .where(
                TaskApprovalModel.task_id == task_id,
                TaskApprovalModel.org_id == org_id,
                TaskApprovalModel.status == "pending",
            )
            .values(status="expired", decided_at=now)
            .returning(TaskApprovalModel.id)
        )
        expired_approval_id = (await db.execute(exp_stmt)).scalar_one_or_none()
        if expired_approval_id is None:
            return False

    task_model.status = "failed"
    task_model.interruption_prompt = None
    task_model.interruption_type = None
    task_model.interruption_options = None
    task_model.interruption_expires_at = None
    task_model.updated_at = now

    run_stmt = (
        select(TaskRunModel)
        .where(
            TaskRunModel.task_id == task_id,
            TaskRunModel.org_id == org_id,
        )
        .order_by(TaskRunModel.run_number.desc())
    )
    run_model = (await db.execute(run_stmt)).scalars().first()
    if run_model and run_model.status not in ("completed", "failed", "cancelled"):
        run_model.status = "failed"
        run_model.failure_reason = failure_reason
        run_model.version += 1
        run_model.completed_at = now
        run_model.updated_at = now

        sbx_stmt = select(SandboxRunModel).where(
            SandboxRunModel.task_run_id == run_model.id,
            SandboxRunModel.org_id == org_id,
        )
        sbx_model = (await db.execute(sbx_stmt)).scalar_one_or_none()
        if sbx_model and sbx_model.status == "active":
            sbx_model.status = "terminated"
            sbx_model.exit_code = 124
            sbx_model.terminated_at = now
            sbx_model.updated_at = now
            reg = sandbox_registry or get_sandbox_registry()
            await reg.terminate_if_present(sbx_model.sandbox_id)

    audit_repo = SqlAlchemyAuditLogRepository(db)
    await audit_repo.record_event(
        org_id=org_id,
        actor_type="system",
        actor_id="arq_watchdog",
        action="task_approval_expired" if is_approval else "task_interruption_expired",
        target_type="task",
        target_id=task_id,
        payload_after={"failure_reason": failure_reason, "reason": failure_reason},
    )

    streamer = event_streamer or get_event_streamer()
    await streamer.append_event(
        task_id,
        "task.status",
        {
            "status": "failed",
            "failure_reason": failure_reason,
            "reason": failure_reason,
        },
    )

    if run_model is not None:
        terminal_text, events_json, total_lines = await streamer.get_stream_transcript(
            task_id
        )
        compressed = gzip.compress(terminal_text.encode("utf-8"))
        transcript_repo = SqlAlchemyTaskTranscriptRepository(db)
        await transcript_repo.create_or_update(
            org_id=org_id,
            task_id=task_id,
            task_run_id=run_model.id,
            terminal_log=compressed,
            events_json=events_json,
            total_lines=total_lines,
        )

    await db.flush()
    return True


async def interruption_timeout_watchdog(
    ctx: dict[str, Any],
    org_id_str: str,
    task_id_str: str,
    expected_expires_at_iso: str | None = None,
) -> bool:
    """ARQ delayed job expiring unanswered interrupts."""
    org_id = uuid.UUID(org_id_str)
    task_id = uuid.UUID(task_id_str)
    expected_dt = (
        datetime.fromisoformat(expected_expires_at_iso)
        if expected_expires_at_iso
        else None
    )
    async with async_session_factory() as db:
        expired = await handle_interruption_timeout(
            db,
            org_id,
            task_id,
            expected_expires_at=expected_dt,
        )
        await db.commit()
        return expired


async def _build_autonomous_loop_use_case(
    db: AsyncSession,
    org_id: uuid.UUID,
):
    """Build RunAutonomousLoopUseCase wired with production DB and runtime adapters."""
    from app.application.services.model_provider_resolver import (
        resolve_org_model_config,
    )
    from app.application.services.sandbox_provider_resolver import (
        resolve_org_sandbox_config,
    )
    from app.application.use_cases.run_autonomous_loop import (
        RunAutonomousLoopUseCase,
    )
    from app.infrastructure.db.repositories.credential_repository import (
        SqlAlchemyCredentialRepository,
    )
    from app.infrastructure.db.repositories.organization_repository import (
        SqlAlchemyOrganizationRepository,
    )
    from app.infrastructure.db.repositories.repository_repository import (
        SqlAlchemyRepositoryRepository,
    )
    from app.infrastructure.db.repositories.review_iteration_repository import (
        SqlAlchemyReviewIterationRepository,
    )
    from app.infrastructure.db.repositories.sandbox_run_repository import (
        SqlAlchemySandboxRunRepository,
    )
    from app.infrastructure.db.repositories.task_approval_repository import (
        SqlAlchemyTaskApprovalRepository,
    )
    from app.infrastructure.db.repositories.task_intervention_repository import (
        SqlAlchemyTaskInterventionRepository,
    )
    from app.infrastructure.db.repositories.task_repository import (
        SqlAlchemyTaskRepository,
    )
    from app.infrastructure.db.repositories.task_run_repository import (
        SqlAlchemyTaskRunRepository,
    )
    from app.infrastructure.db.repositories.usage_repository import (
        SqlAlchemyUsageRepository,
    )
    from app.infrastructure.github.github_service import GitHubService
    from app.infrastructure.llm.agents import ForgeCoderAgent, ReviewerCriticAgent

    org_repo = SqlAlchemyOrganizationRepository(db)
    org = await org_repo.get_by_id(org_id)
    cred_repo = SqlAlchemyCredentialRepository(db)
    sandbox_cfg = await resolve_org_sandbox_config(cred_repo, org)
    sandbox_provider = get_sandbox_provider(sandbox_config=sandbox_cfg)
    model_cfg = await resolve_org_model_config(cred_repo, org)

    configured_is_free = (
        bool(org.settings.get("llm_model_is_free"))
        and org.settings.get("llm_model") == model_cfg.model
    )

    from app.application.services.github_token_resolver import resolve_org_github_pat

    pat_token = await resolve_org_github_pat(cred_repo, org.id)

    return RunAutonomousLoopUseCase(
        task_repo=SqlAlchemyTaskRepository(db),
        task_run_repo=SqlAlchemyTaskRunRepository(db),
        sandbox_run_repo=SqlAlchemySandboxRunRepository(db),
        review_iteration_repo=SqlAlchemyReviewIterationRepository(db),
        audit_log_repo=SqlAlchemyAuditLogRepository(db),
        repository_repo=SqlAlchemyRepositoryRepository(db),
        sandbox_provider=sandbox_provider,
        github_gateway=GitHubService(
            app_id=settings.GITHUB_APP_ID,
            private_key=settings.GITHUB_APP_PRIVATE_KEY,
            pat_token=pat_token,
        ),
        forge_agent=ForgeCoderAgent(
            api_key=model_cfg.api_key,
            model=model_cfg.model,
            provider=model_cfg.provider,
            default_is_free=configured_is_free,
        ),
        reviewer_critic=ReviewerCriticAgent(
            api_key=model_cfg.api_key,
            model=model_cfg.model,
            provider=model_cfg.provider,
            default_is_free=configured_is_free,
        ),
        event_streamer=get_event_streamer(),
        task_transcript_repo=SqlAlchemyTaskTranscriptRepository(db),
        task_intervention_repo=SqlAlchemyTaskInterventionRepository(db),
        sandbox_registry=get_sandbox_registry(),
        organization_repo=org_repo,
        task_approval_repo=SqlAlchemyTaskApprovalRepository(db),
        usage_repo=SqlAlchemyUsageRepository(),
    )


def _is_transient_connection_error(exc: BaseException) -> bool:
    if isinstance(exc, DBAPIError) and exc.connection_invalidated:
        return True
    msg = str(exc).lower()
    return (
        "connection is closed" in msg
        or "connection was closed" in msg
        or "cannot switch to state" in msg
        or "connection reset by peer" in msg
    )


async def _record_terminal_worker_failure(
    org_id: uuid.UUID,
    task_id: uuid.UUID,
    failure_msg: str,
    streamer: EventStreamer,
) -> None:
    """Persist failed task/run state, terminate active sandboxes, and notify stream."""
    now = datetime.now(UTC)

    # Mark any active running workflow node as failed before writing terminal error.
    try:
        _text, stream_events, _total = await streamer.get_stream_transcript(task_id)
        last_running_node: str | None = None
        for ev in stream_events:
            if ev.get("event_type") == "task.step":
                ev_data = ev.get("data") or {}
                node_name = ev_data.get("node")
                if ev_data.get("status") == "running" and isinstance(node_name, str):
                    last_running_node = node_name
                elif (
                    ev_data.get("status") in ("completed", "failed")
                    and node_name == last_running_node
                ):
                    last_running_node = None
        if last_running_node:
            await streamer.append_event(
                task_id,
                "task.step",
                {"node": last_running_node, "status": "failed"},
            )
    except Exception:
        pass

    await streamer.append_event(
        task_id,
        "task.log",
        {
            "stream": "stderr",
            "chunk": f"[worker:error] Execution failed: {failure_msg}\n",
        },
    )
    await streamer.append_event(
        task_id,
        "task.status",
        {"status": "failed", "failure_reason": failure_msg},
    )

    async with async_session_factory() as err_db:
        await err_db.execute(
            update(TaskModel)
            .where(
                TaskModel.id == task_id,
                TaskModel.org_id == org_id,
                TaskModel.deleted_at.is_(None),
            )
            .values(status="failed", updated_at=now)
        )
        run_row = (
            await err_db.execute(
                select(TaskRunModel)
                .where(
                    TaskRunModel.task_id == task_id,
                    TaskRunModel.org_id == org_id,
                )
                .order_by(TaskRunModel.run_number.desc())
                .limit(1)
            )
        ).scalar_one_or_none()
        if run_row is not None:
            sbx_row = (
                await err_db.execute(
                    select(SandboxRunModel).where(
                        SandboxRunModel.task_run_id == run_row.id,
                        SandboxRunModel.org_id == org_id,
                    )
                )
            ).scalar_one_or_none()
            if sbx_row is not None and sbx_row.status == "active":
                sbx_row.status = "terminated"
                sbx_row.terminated_at = now
                sbx_row.updated_at = now
                try:
                    await get_sandbox_registry().terminate_if_present(
                        sbx_row.sandbox_id
                    )
                except Exception:
                    pass
        if run_row is not None and run_row.status in ("pending", "queued", "running"):
            run_row.status = "failed"
            run_row.failure_reason = failure_msg
            run_row.completed_at = now
            run_row.updated_at = now
            try:
                from app.infrastructure.db.repositories.task_transcript_repository import (  # noqa: E501
                    SqlAlchemyTaskTranscriptRepository,
                )

                t_text, t_events, t_lines = await streamer.get_stream_transcript(
                    task_id
                )
                await SqlAlchemyTaskTranscriptRepository(err_db).create_or_update(
                    org_id=org_id,
                    task_id=task_id,
                    task_run_id=run_row.id,
                    terminal_log=gzip.compress(t_text.encode("utf-8")),
                    events_json=t_events,
                    total_lines=t_lines,
                )
            except Exception:
                pass
        await err_db.commit()


async def execute_task_job(
    ctx: dict[str, Any],
    org_id_str: str,
    task_id_str: str,
) -> dict[str, str]:
    """ARQ background job executing a queued autonomous task."""
    org_id = uuid.UUID(org_id_str)
    task_id = uuid.UUID(task_id_str)
    streamer = get_event_streamer()

    last_exc: Exception | None = None
    for attempt in range(2):
        async with async_session_factory() as db:
            built_use_case = False
            try:
                use_case = await _build_autonomous_loop_use_case(db, org_id)
                built_use_case = True
                completed = await use_case.execute(org_id=org_id, task_id=task_id)
                await db.commit()
                return {"task_id": str(completed.id), "status": completed.status}
            except asyncio.CancelledError:
                logger.warning("Task execution job cancelled/timed out for %s", task_id)
                try:
                    await db.rollback()
                except Exception:
                    pass
                try:
                    await asyncio.shield(
                        _record_terminal_worker_failure(
                            org_id,
                            task_id,
                            "Worker execution timed out or was cancelled before "
                            "completion.",
                            streamer,
                        )
                    )
                except BaseException:
                    pass
                raise
            except Exception as exc:
                last_exc = exc
                try:
                    await db.rollback()
                except Exception:
                    pass
                if (
                    attempt == 0
                    and not built_use_case
                    and _is_transient_connection_error(exc)
                ):
                    logger.warning(
                        "Transient DB connection closed before task %s started; "
                        "disposing pool and retrying once: %s",
                        task_id,
                        exc,
                    )
                    try:
                        await db_session_module.engine.dispose()
                    except Exception:
                        pass
                    continue
                logger.exception("Task execution job failed for %s: %s", task_id, exc)
                break

    assert last_exc is not None
    await _record_terminal_worker_failure(org_id, task_id, str(last_exc), streamer)
    return {"task_id": str(task_id), "status": "failed"}


async def resume_task_job(
    ctx: dict[str, Any],
    org_id_str: str,
    task_id_str: str,
    task_run_id_str: str | None = None,
    intervention_id_str: str | None = None,
    response: str | dict[str, Any] | None = None,
) -> dict[str, str]:
    """ARQ background job resuming an interrupted LangGraph task execution."""
    org_id = uuid.UUID(org_id_str)
    task_id = uuid.UUID(task_id_str)
    intervention_id = uuid.UUID(intervention_id_str) if intervention_id_str else None
    streamer = get_event_streamer()

    async with async_session_factory() as db:
        try:
            use_case = await _build_autonomous_loop_use_case(db, org_id)
            resumed = await use_case.resume(
                org_id=org_id,
                task_id=task_id,
                response=response if response is not None else "",
                intervention_id=intervention_id,
            )
            await db.commit()
            return {"task_id": str(resumed.id), "status": resumed.status}
        except asyncio.CancelledError:
            try:
                await db.rollback()
            except Exception:
                pass
            try:
                await asyncio.shield(
                    _record_terminal_worker_failure(
                        org_id,
                        task_id,
                        "Resumed task execution timed out or was cancelled.",
                        streamer,
                    )
                )
            except BaseException:
                pass
            raise
        except Exception as exc:
            try:
                await db.rollback()
            except Exception:
                pass
            logger.exception("Resume task job failed for %s: %s", task_id, exc)
            await _record_terminal_worker_failure(org_id, task_id, str(exc), streamer)
            return {"task_id": str(task_id), "status": "failed"}


async def _run_git(cwd: str, *args: str) -> tuple[int, str]:
    proc = await asyncio.create_subprocess_exec(
        "git",
        *args,
        cwd=cwd,
        stdout=asyncio.subprocess.PIPE,
        stderr=asyncio.subprocess.STDOUT,
    )
    stdout, _ = await proc.communicate()
    return proc.returncode or 0, stdout.decode("utf-8", errors="replace")


async def _checkout_pr_repo_for_review(
    *,
    repo_full_name: str,
    pr_number: int,
    head_commit_sha: str,
    token: str,
    target_dir: str,
) -> bool:
    """Shallow-checkout the PR head commit into target_dir for SymbolIndexer."""
    if token and not token.startswith(("ghs_read_", "ghs_write_")):
        clone_url = f"https://x-access-token:{token}@github.com/{repo_full_name}.git"
    else:
        clone_url = f"https://github.com/{repo_full_name}.git"

    rc, _ = await _run_git(target_dir, "init")
    if rc != 0:
        return False
    rc, _ = await _run_git(target_dir, "remote", "add", "origin", clone_url)
    if rc != 0:
        return False

    ref_spec = f"refs/pull/{pr_number}/head"
    rc, _ = await _run_git(target_dir, "fetch", "--depth", "1", "origin", ref_spec)
    if rc != 0 and head_commit_sha:
        rc, _ = await _run_git(
            target_dir, "fetch", "--depth", "1", "origin", head_commit_sha
        )
    if rc != 0:
        return False

    rc, _ = await _run_git(target_dir, "checkout", "--detach", "FETCH_HEAD")
    return rc == 0


async def execute_pr_review_job(
    ctx: dict[str, Any],
    org_id_str: str,
    review_id_str: str,
) -> dict[str, str]:
    """ARQ background job running a full-repository-context PR review."""
    from app.application.services.github_token_resolver import resolve_org_github_pat
    from app.application.use_cases.run_pr_review import RunPRReviewUseCase
    from app.infrastructure.db.repositories.credential_repository import (
        SqlAlchemyCredentialRepository,
    )
    from app.infrastructure.db.repositories.organization_repository import (
        SqlAlchemyOrganizationRepository,
    )
    from app.infrastructure.db.repositories.pr_review_repository import (
        SqlAlchemyPRReviewRepository,
    )
    from app.infrastructure.db.repositories.repository_repository import (
        SqlAlchemyRepositoryRepository,
    )
    from app.infrastructure.db.repositories.usage_repository import (
        SqlAlchemyUsageRepository,
    )
    from app.infrastructure.github.github_service import GitHubService

    org_id = uuid.UUID(org_id_str)
    review_id = uuid.UUID(review_id_str)

    last_exc: Exception | None = None
    for attempt in range(2):
        async with async_session_factory() as db:
            loaded = False
            try:
                cred_repo = SqlAlchemyCredentialRepository(db)
                pat_token = await resolve_org_github_pat(cred_repo, org_id)
                github_service = GitHubService(
                    app_id=settings.GITHUB_APP_ID,
                    private_key=settings.GITHUB_APP_PRIVATE_KEY,
                    pat_token=pat_token,
                )
                pr_review_repo = SqlAlchemyPRReviewRepository(db)
                repo_repo = SqlAlchemyRepositoryRepository(db)
                review = await pr_review_repo.get_by_id(org_id, review_id)
                repo = await repo_repo.get_by_id(org_id, review.repo_id)
                loaded = True

                use_case = RunPRReviewUseCase(
                    pr_review_repo=pr_review_repo,
                    repository_repo=repo_repo,
                    github_gateway=github_service,
                    audit_log_repo=SqlAlchemyAuditLogRepository(db),
                    organization_repo=SqlAlchemyOrganizationRepository(db),
                    usage_repo=SqlAlchemyUsageRepository(),
                    credential_repo=cred_repo,
                )

                read_token = await github_service.get_installation_token(
                    repo.github_installation_id,
                    write_access=False,
                    repository=repo.full_name,
                )
                with tempfile.TemporaryDirectory(prefix="aoa-pr-review-") as tmpdir:
                    checked_out = await _checkout_pr_repo_for_review(
                        repo_full_name=repo.full_name,
                        pr_number=review.pr_number,
                        head_commit_sha=review.head_commit_sha,
                        token=read_token,
                        target_dir=tmpdir,
                    )
                    if not checked_out:
                        logger.warning(
                            "PR review %s could not checkout %s#%s; "
                            "indexing empty workspace",
                            review_id,
                            repo.full_name,
                            review.pr_number,
                        )
                    completed = await use_case.execute(
                        org_id=org_id,
                        review_id=review_id,
                        repo_dir=tmpdir,
                    )
                await db.commit()
                return {"review_id": str(completed.id), "status": completed.status}
            except asyncio.CancelledError:
                logger.warning("PR review job cancelled for review %s", review_id)
                try:
                    await db.rollback()
                except Exception:
                    pass

                async def _mark_review_cancelled() -> None:
                    async with async_session_factory() as err_db:
                        try:
                            pr_repo = SqlAlchemyPRReviewRepository(err_db)
                            await pr_repo.update_status(
                                review_id=review_id,
                                status="failed",
                                error_message=(
                                    "PR review timed out or was cancelled "
                                    "by the worker."
                                ),
                            )
                            await err_db.commit()
                        except Exception:
                            await err_db.rollback()

                await asyncio.shield(_mark_review_cancelled())
                raise
            except Exception as exc:
                last_exc = exc
                try:
                    await db.rollback()
                except Exception:
                    pass
                if attempt == 0 and not loaded and _is_transient_connection_error(exc):
                    try:
                        await db_session_module.engine.dispose()
                    except Exception:
                        pass
                    continue
                logger.exception("PR review job failed for %s: %s", review_id, exc)
                break

    assert last_exc is not None
    async with async_session_factory() as err_db:
        try:
            pr_repo = SqlAlchemyPRReviewRepository(err_db)
            await pr_repo.update_status(
                review_id=review_id,
                status="failed",
                error_message=str(last_exc),
            )
            await err_db.commit()
        except Exception:
            await err_db.rollback()
    return {"review_id": str(review_id), "status": "failed"}


class WorkerSettings:
    """ARQ worker configuration for agentsOnAir background execution."""

    functions = [
        execute_task_job,
        resume_task_job,
        execute_pr_review_job,
        interruption_timeout_watchdog,
    ]
    redis_settings = RedisSettings.from_dsn(settings.REDIS_URL)
    # Allow tasks up to the 60-minute max guardrail timeout plus sandbox setup/cleanup
    job_timeout = 3900
