"""Tasks, streaming, interventions, and approval gate API endpoints."""

import gzip
import json
import uuid
from collections import defaultdict
from datetime import UTC, datetime
from typing import Annotated, Any, Literal

from fastapi import APIRouter, Depends, Header, HTTPException, Query, Request
from pydantic import BaseModel, Field
from sqlalchemy import func, or_, select, update
from sqlalchemy.ext.asyncio import AsyncSession
from sse_starlette.event import ServerSentEvent
from sse_starlette.sse import EventSourceResponse

from app.api.dependencies.auth import (
    authorize_task_org,
    get_current_user,
    require_org_admin,
    resolve_caller_org,
)
from app.application.services.model_provider_resolver import resolve_org_model_config
from app.application.services.sandbox_provider_resolver import (
    resolve_active_sandbox_provider_name,
)
from app.core.auth import AuthUserContext
from app.domain.entities.organization import Organization
from app.domain.exceptions import ConcurrencyError, NotFoundError
from app.domain.services.policy_evaluator import PolicyEvaluator
from app.infrastructure.db.models.repository import RepositoryModel
from app.infrastructure.db.models.review_iteration import ReviewIterationModel
from app.infrastructure.db.models.sandbox_run import SandboxRunModel
from app.infrastructure.db.models.task import TaskModel
from app.infrastructure.db.models.task_run import TaskRunModel
from app.infrastructure.db.models.usage_event import UsageEventModel
from app.infrastructure.db.repositories.audit_log_repository import (
    SqlAlchemyAuditLogRepository,
)
from app.infrastructure.db.repositories.credential_repository import (
    SqlAlchemyCredentialRepository,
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
from app.infrastructure.db.repositories.task_transcript_repository import (
    SqlAlchemyTaskTranscriptRepository,
)
from app.infrastructure.db.session import get_db
from app.infrastructure.events.redis_streamer import get_event_streamer
from app.infrastructure.queue.arq_queue import get_task_queue
from app.infrastructure.sandbox.registry import get_sandbox_registry

router = APIRouter()


class CreateTaskRequest(BaseModel):
    org_id: uuid.UUID | None = None
    repo_id: uuid.UUID
    title: str = Field(..., min_length=1, max_length=255)
    description: str
    base_branch: str = "main"


class ReviewIterationResponse(BaseModel):
    id: uuid.UUID
    cycle_number: int
    verdict: str
    summary: str
    findings: list[dict]
    blocking_count: int
    non_blocking_count: int
    diff_snapshot: str | None = None
    created_at: str | None = None


class TaskRunResponse(BaseModel):
    id: uuid.UUID
    run_number: int
    status: str
    failure_reason: str | None = None
    tokens_used: int = 0
    estimated_cost_cents: int = 0
    paused_seconds: int = 0
    sandbox_provider: str | None = None
    sandbox_id: str | None = None
    agent_provider: str | None = None
    agent_model: str | None = None
    started_at: str | None = None
    completed_at: str | None = None
    elapsed_seconds: int | None = None
    review_iterations: list[ReviewIterationResponse] = Field(default_factory=list)


class PendingApprovalResponse(BaseModel):
    approval_id: uuid.UUID
    risk_category: str
    action_type: str
    action_summary: str
    action_payload: dict[str, Any]
    expires_at: str


class BudgetSummaryResponse(BaseModel):
    task_cost_cents: int
    max_task_cost_cents: int
    tokens_used: int
    partial_diff: str | None = None


class WorkflowStepResponse(BaseModel):
    node: str
    status: str
    timestamp: str | None = None
    cycle: int | None = None


def _extract_workflow_steps(
    events: list[dict[str, Any]],
    task_status: str,
) -> list[WorkflowStepResponse]:
    """Collapse chronologically ordered task.step events into unique workflow steps."""
    steps_by_node: dict[str, WorkflowStepResponse] = {}
    for ev in events:
        if not isinstance(ev, dict):
            continue
        if ev.get("event_type") != "task.step":
            continue
        raw_data = ev.get("data")
        if not isinstance(raw_data, dict):
            continue
        node = raw_data.get("node")
        if not isinstance(node, str) or not node.strip():
            continue
        raw_status = str(raw_data.get("status") or "pending")
        normalized_status = (
            raw_status
            if raw_status in ("pending", "running", "completed", "failed")
            else "pending"
        )
        cycle_val = raw_data.get("cycle")
        cycle_num = int(cycle_val) if isinstance(cycle_val, int) else None
        ts_raw = ev.get("timestamp")
        ts = str(ts_raw) if isinstance(ts_raw, str) else None
        steps_by_node[node] = WorkflowStepResponse(
            node=node,
            status=normalized_status,
            timestamp=ts,
            cycle=cycle_num,
        )

    ordered = list(steps_by_node.values())
    if task_status in ("failed", "cancelled"):
        for step in ordered:
            if step.status == "running":
                step.status = "failed"
    return ordered


class TaskDetailResponse(BaseModel):
    id: uuid.UUID
    org_id: uuid.UUID
    repo_id: uuid.UUID
    repo_full_name: str | None = None
    title: str
    description: str
    status: str
    trigger_type: str
    base_branch: str
    branch_name: str | None = None
    pr_number: int | None = None
    pr_url: str | None = None
    head_commit_sha: str | None = None
    pr_review_status: str | None = None
    interruption_prompt: str | None = None
    interruption_type: str | None = None
    interruption_options: list | dict | None = None
    interruption_expires_at: str | None = None
    pending_approval: PendingApprovalResponse | None = None
    budget_summary: BudgetSummaryResponse | None = None
    sandbox_provider: str | None = None
    sandbox_id: str | None = None
    agent_provider: str | None = None
    agent_model: str | None = None
    started_at: str | None = None
    completed_at: str | None = None
    elapsed_seconds: int | None = None
    failure_reason: str | None = None
    workflow_steps: list[WorkflowStepResponse] = Field(default_factory=list)
    runs: list[TaskRunResponse] = Field(default_factory=list)


class InterveneRequest(BaseModel):
    message: str = Field(..., min_length=1)
    action_type: str = Field("guidance", pattern="^(guidance|abort)$")


class RespondRequest(BaseModel):
    response: str = Field(..., min_length=1)
    selected_option: str | None = None


class ApprovalDecisionRequest(BaseModel):
    decision: Literal["approved", "rejected"]
    note: str | None = None


class ApprovalDecisionResponse(BaseModel):
    approval_id: uuid.UUID
    status: str
    task_status: str


class AbortRequest(BaseModel):
    reason: str = "Aborted by operator"


class TranscriptResponse(BaseModel):
    task_id: uuid.UUID
    terminal_log: str
    events: list[dict]
    total_lines: int


class TaskListItemResponse(BaseModel):
    id: uuid.UUID
    org_id: uuid.UUID
    repo_id: uuid.UUID
    repo_full_name: str
    title: str
    description: str
    status: str
    trigger_type: str
    base_branch: str
    branch_name: str | None = None
    pr_number: int | None = None
    pr_url: str | None = None
    created_at: str
    updated_at: str


class TaskListResponse(BaseModel):
    items: list[TaskListItemResponse]
    total: int
    limit: int
    offset: int
    counts: dict[str, int]


@router.get("", response_model=TaskListResponse)
async def list_tasks(
    db: Annotated[AsyncSession, Depends(get_db)],
    caller: Annotated[AuthUserContext, Depends(get_current_user)],
    status: Annotated[str | None, Query()] = None,
    q: Annotated[str | None, Query()] = None,
    limit: Annotated[int, Query(ge=1, le=100)] = 50,
    offset: Annotated[int, Query(ge=0)] = 0,
):
    """List tasks for the active organization with status counts."""
    org = await resolve_caller_org(caller, db)
    statuses = (
        [s.strip() for s in status.split(",") if s.strip()]
        if status and status.strip().lower() != "all"
        else None
    )

    conditions = [
        TaskModel.org_id == org.id,
        TaskModel.deleted_at.is_(None),
    ]
    if statuses:
        conditions.append(TaskModel.status.in_(statuses))
    search_term = q.strip() if q else ""
    if search_term:
        pattern = f"%{search_term}%"
        conditions.append(
            or_(
                TaskModel.title.ilike(pattern),
                TaskModel.branch_name.ilike(pattern),
                TaskModel.base_branch.ilike(pattern),
            )
        )

    list_stmt = (
        select(
            TaskModel,
            RepositoryModel.full_name,
            func.count(TaskModel.id).over().label("_total"),
        )
        .outerjoin(
            RepositoryModel,
            (TaskModel.repo_id == RepositoryModel.id)
            & (RepositoryModel.org_id == org.id),
        )
        .where(*conditions)
        .order_by(TaskModel.created_at.desc())
        .offset(offset)
        .limit(limit)
    )
    rows = (await db.execute(list_stmt)).all()

    if rows:
        total = int(rows[0][2])
    elif offset == 0:
        total = 0
    else:
        total = int(
            (
                await db.execute(select(func.count(TaskModel.id)).where(*conditions))
            ).scalar_one()
        )

    # When unfiltered page 1 already contains all org tasks, derive counts locally
    if not statuses and not search_term and offset == 0 and len(rows) < limit:
        counts: dict[str, int] = {}
        for task_row, _repo_name, _tot in rows:
            counts[task_row.status] = counts.get(task_row.status, 0) + 1
    else:
        count_rows = (
            await db.execute(
                select(TaskModel.status, func.count(TaskModel.id))
                .where(
                    TaskModel.org_id == org.id,
                    TaskModel.deleted_at.is_(None),
                )
                .group_by(TaskModel.status)
            )
        ).all()
        counts = {row[0]: int(row[1]) for row in count_rows}

    items = [
        TaskListItemResponse(
            id=t.id,
            org_id=t.org_id,
            repo_id=t.repo_id,
            repo_full_name=repo_full_name or "unknown/repo",
            title=t.title,
            description=t.description,
            status=t.status,
            trigger_type=t.trigger_type,
            base_branch=t.base_branch,
            branch_name=t.branch_name,
            pr_number=t.pr_number,
            pr_url=t.pr_url,
            created_at=(
                t.created_at.isoformat()
                if t.created_at
                else datetime.now(UTC).isoformat()
            ),
            updated_at=(
                t.updated_at.isoformat()
                if t.updated_at
                else datetime.now(UTC).isoformat()
            ),
        )
        for t, repo_full_name, _total in rows
    ]

    return TaskListResponse(
        items=items,
        total=total,
        limit=limit,
        offset=offset,
        counts=counts,
    )


@router.post("", response_model=dict)
async def create_task(
    payload: CreateTaskRequest,
    db: Annotated[AsyncSession, Depends(get_db)],
    caller: Annotated[AuthUserContext, Depends(get_current_user)],
):
    """Create and enqueue a new autonomous task."""
    org = await resolve_caller_org(caller, db, requested_org_id=payload.org_id)

    task_repo = SqlAlchemyTaskRepository(db)
    try:
        task = await task_repo.create_task(
            org_id=org.id,
            repo_id=payload.repo_id,
            title=payload.title,
            description=payload.description,
            trigger_type="manual_console",
            trigger_metadata={"clone_with_read_token": True},
            base_branch=payload.base_branch,
            created_by_user_id=caller.user_id,
        )
    except NotFoundError as exc:
        raise HTTPException(status_code=404, detail="Repository not found") from exc

    await db.commit()
    await get_task_queue().enqueue_execute_task(org.id, task.id)
    return {"id": str(task.id), "status": task.status}


@router.get("/{task_id}", response_model=TaskDetailResponse)
async def get_task(
    task_id: uuid.UUID,
    db: Annotated[AsyncSession, Depends(get_db)],
    caller: Annotated[AuthUserContext, Depends(get_current_user)],
    org_id: Annotated[uuid.UUID | None, Query()] = None,
):
    """Retrieve task details, runs, pending approvals, and budget summary."""
    org, task = await authorize_task_org(
        task_id,
        caller,
        db,
        requested_org_id=org_id,
    )

    repo_stmt = select(RepositoryModel).where(
        RepositoryModel.id == task.repo_id,
        RepositoryModel.org_id == org.id,
    )
    repo_model = (await db.execute(repo_stmt)).scalar_one_or_none()
    repo_full_name = repo_model.full_name if repo_model else None
    effective_policy = PolicyEvaluator.merge_policy(
        org.settings,
        repo_model.config if repo_model else None,
    )
    effective_policy, _budget_source = PolicyEvaluator.apply_provider_budget(
        effective_policy,
        org_settings=org.settings,
    )

    runs_stmt = (
        select(TaskRunModel)
        .where(
            TaskRunModel.task_id == task_id,
            TaskRunModel.org_id == org.id,
        )
        .order_by(TaskRunModel.run_number.asc())
    )
    runs_models = (await db.execute(runs_stmt)).scalars().all()

    iterations_by_run: dict[uuid.UUID, list[ReviewIterationModel]] = defaultdict(list)
    sandbox_by_run: dict[uuid.UUID, SandboxRunModel] = {}
    usage_model_by_run: dict[uuid.UUID, tuple[str, str]] = {}
    if runs_models:
        run_ids = [run.id for run in runs_models]
        iter_stmt = (
            select(ReviewIterationModel)
            .where(
                ReviewIterationModel.org_id == org.id,
                ReviewIterationModel.task_run_id.in_(run_ids),
            )
            .order_by(ReviewIterationModel.cycle_number.asc())
        )
        for it in (await db.execute(iter_stmt)).scalars().all():
            iterations_by_run[it.task_run_id].append(it)

        sbx_rows = (
            (
                await db.execute(
                    select(SandboxRunModel).where(
                        SandboxRunModel.org_id == org.id,
                        SandboxRunModel.task_run_id.in_(run_ids),
                    )
                )
            )
            .scalars()
            .all()
        )
        sandbox_by_run = {s.task_run_id: s for s in sbx_rows}

        usage_rows = (
            await db.execute(
                select(
                    UsageEventModel.task_run_id,
                    UsageEventModel.provider,
                    UsageEventModel.model,
                )
                .where(
                    UsageEventModel.org_id == org.id,
                    UsageEventModel.task_run_id.in_(run_ids),
                )
                .order_by(UsageEventModel.created_at.desc())
            )
        ).all()
        for u_run_id, u_prov, u_model in usage_rows:
            if u_run_id is not None and u_run_id not in usage_model_by_run:
                usage_model_by_run[u_run_id] = (str(u_prov), str(u_model))

    model_cfg = await resolve_org_model_config(SqlAlchemyCredentialRepository(db), org)
    fallback_sandbox_provider = resolve_active_sandbox_provider_name(org)
    now_utc = datetime.now(UTC)

    def _compute_run_timing(
        run: TaskRunModel,
    ) -> tuple[str | None, str | None, int | None]:
        start_dt = run.started_at or run.created_at
        if start_dt is None:
            return None, None, None
        if start_dt.tzinfo is None:
            start_dt = start_dt.replace(tzinfo=UTC)
        is_terminal = run.status in ("completed", "failed", "cancelled")
        end_dt = run.completed_at or (run.updated_at if is_terminal else now_utc)
        if end_dt is None:
            end_dt = now_utc
        if end_dt.tzinfo is None:
            end_dt = end_dt.replace(tzinfo=UTC)
        raw_secs = max(0, int((end_dt - start_dt).total_seconds()))
        active_secs = max(0, raw_secs - max(0, run.paused_seconds))
        return (
            start_dt.isoformat(),
            run.completed_at.isoformat() if run.completed_at else None,
            active_secs,
        )

    runs_data: list[TaskRunResponse] = []
    for run in runs_models:
        sbx = sandbox_by_run.get(run.id)
        used_prov, used_model = usage_model_by_run.get(
            run.id, (model_cfg.provider, model_cfg.model)
        )
        started_iso, completed_iso, elapsed_secs = _compute_run_timing(run)
        runs_data.append(
            TaskRunResponse(
                id=run.id,
                run_number=run.run_number,
                status=run.status,
                failure_reason=run.failure_reason,
                tokens_used=run.tokens_used,
                estimated_cost_cents=run.estimated_cost_cents,
                paused_seconds=run.paused_seconds,
                sandbox_provider=sbx.provider if sbx else fallback_sandbox_provider,
                sandbox_id=sbx.sandbox_id if sbx else None,
                agent_provider=used_prov,
                agent_model=used_model,
                started_at=started_iso,
                completed_at=completed_iso,
                elapsed_seconds=elapsed_secs,
                review_iterations=[
                    ReviewIterationResponse(
                        id=it.id,
                        cycle_number=it.cycle_number,
                        verdict=it.verdict,
                        summary=it.summary,
                        findings=it.findings or [],
                        blocking_count=it.blocking_count,
                        non_blocking_count=it.non_blocking_count,
                        diff_snapshot=it.diff_snapshot,
                        created_at=(
                            it.created_at.isoformat() if it.created_at else None
                        ),
                    )
                    for it in iterations_by_run[run.id]
                ],
            )
        )

    approval_repo = SqlAlchemyTaskApprovalRepository(db)
    pending_approval_model = await approval_repo.get_pending_for_task(org.id, task.id)
    pending_approval = (
        PendingApprovalResponse(
            approval_id=pending_approval_model.id,
            risk_category=pending_approval_model.risk_category,
            action_type=pending_approval_model.action_type,
            action_summary=pending_approval_model.action_summary,
            action_payload=pending_approval_model.action_payload,
            expires_at=pending_approval_model.expires_at.isoformat(),
        )
        if pending_approval_model is not None
        else None
    )

    latest_run = runs_models[-1] if runs_models else None
    latest_run_dto = runs_data[-1] if runs_data else None
    is_fresh_rerun_queued = (
        task.status == "queued"
        and latest_run is not None
        and latest_run.status in ("failed", "cancelled")
    )
    active_run = None if is_fresh_rerun_queued else latest_run
    active_run_dto = None if is_fresh_rerun_queued else latest_run_dto
    latest_cp = active_run.checkpoint_state if active_run else {}
    partial_diff = (
        latest_cp.get("partial_diff") if isinstance(latest_cp, dict) else None
    )
    budget_summary = BudgetSummaryResponse(
        task_cost_cents=active_run.estimated_cost_cents if active_run else 0,
        max_task_cost_cents=effective_policy.max_task_cost_cents,
        tokens_used=active_run.tokens_used if active_run else 0,
        partial_diff=partial_diff if isinstance(partial_diff, str) else None,
    )

    workflow_events: list[dict[str, Any]] = []
    if not is_fresh_rerun_queued:
        (
            _t_log,
            live_events,
            _t_lines,
        ) = await get_event_streamer().get_stream_transcript(task_id)
        if live_events:
            workflow_events = live_events
        elif active_run is not None:
            archived_tx = await SqlAlchemyTaskTranscriptRepository(db).get_by_task(
                org.id, task_id, task_run_id=active_run.id
            )
            if archived_tx and isinstance(archived_tx.events_json, list):
                workflow_events = archived_tx.events_json

    return TaskDetailResponse(
        id=task.id,
        org_id=task.org_id,
        repo_id=task.repo_id,
        repo_full_name=repo_full_name,
        title=task.title,
        description=task.description,
        status=task.status,
        trigger_type=task.trigger_type,
        base_branch=task.base_branch,
        branch_name=task.branch_name,
        pr_number=task.pr_number,
        pr_url=task.pr_url,
        head_commit_sha=task.head_commit_sha,
        pr_review_status=task.pr_review_status,
        interruption_prompt=task.interruption_prompt,
        interruption_type=task.interruption_type,
        interruption_options=task.interruption_options,
        interruption_expires_at=(
            task.interruption_expires_at.isoformat()
            if task.interruption_expires_at
            else None
        ),
        pending_approval=pending_approval,
        budget_summary=budget_summary,
        sandbox_provider=(
            active_run_dto.sandbox_provider
            if active_run_dto
            else fallback_sandbox_provider
        ),
        sandbox_id=active_run_dto.sandbox_id if active_run_dto else None,
        agent_provider=(
            active_run_dto.agent_provider if active_run_dto else model_cfg.provider
        ),
        agent_model=(active_run_dto.agent_model if active_run_dto else model_cfg.model),
        started_at=active_run_dto.started_at if active_run_dto else None,
        completed_at=active_run_dto.completed_at if active_run_dto else None,
        elapsed_seconds=active_run_dto.elapsed_seconds if active_run_dto else None,
        failure_reason=active_run.failure_reason if active_run else None,
        workflow_steps=_extract_workflow_steps(workflow_events, task.status),
        runs=runs_data,
    )


@router.get("/{task_id}/events")
async def stream_task_events(
    task_id: uuid.UUID,
    request: Request,
    db: Annotated[AsyncSession, Depends(get_db)],
    caller: Annotated[AuthUserContext, Depends(get_current_user)],
    org_id: Annotated[uuid.UUID | None, Query()] = None,
    last_event_id: Annotated[str | None, Header(alias="Last-Event-ID")] = None,
    follow: Annotated[
        bool, Query(description="Follow live events or drain existing events")
    ] = True,
):
    """Server Sent Events stream of execution telemetry and agent decisions."""
    _org, task = await authorize_task_org(task_id, caller, db, requested_org_id=org_id)

    streamer = get_event_streamer()

    async def event_generator():
        cursor = last_event_id or "0-0"

        if task.status in ("completed", "failed", "cancelled"):
            remaining = await streamer.read_events(
                task_id, last_event_id=cursor, count=500, block_ms=0
            )
            for eid, etype, edata, ets in remaining:
                payload = json.dumps(
                    {
                        "event_id": eid,
                        "task_id": str(task_id),
                        "timestamp": ets,
                        **edata,
                    }
                )
                yield ServerSentEvent(data=payload, event=etype, id=eid)
            terminal_payload = json.dumps(
                {
                    "task_id": str(task_id),
                    "status": task.status,
                }
            )
            yield ServerSentEvent(data=terminal_payload, event="task.status")
            return

        while True:
            events = await streamer.read_events(
                task_id, last_event_id=cursor, count=50, block_ms=1000 if follow else 0
            )
            if events:
                for eid, etype, edata, ets in events:
                    payload = json.dumps(
                        {
                            "event_id": eid,
                            "task_id": str(task_id),
                            "timestamp": ets,
                            **edata,
                        }
                    )
                    yield ServerSentEvent(data=payload, event=etype, id=eid)
                    cursor = eid
                    if etype == "task.status" and edata.get("status") in (
                        "completed",
                        "failed",
                        "cancelled",
                    ):
                        return
            elif not follow:
                return

    return EventSourceResponse(event_generator(), ping=15)


@router.post("/{task_id}/intervene", response_model=dict)
async def intervene_task(
    task_id: uuid.UUID,
    payload: InterveneRequest,
    db: Annotated[AsyncSession, Depends(get_db)],
    caller: Annotated[AuthUserContext, Depends(get_current_user)],
    org_id: Annotated[uuid.UUID | None, Query()] = None,
):
    """Submit developer guidance during task execution."""
    org, task = await authorize_task_org(task_id, caller, db, requested_org_id=org_id)

    if task.status in ("completed", "failed", "cancelled"):
        raise HTTPException(
            status_code=409, detail=f"Task is already terminal: {task.status}"
        )

    intervention_repo = SqlAlchemyTaskInterventionRepository(db)
    audit_repo = SqlAlchemyAuditLogRepository(db)

    intervention = await intervention_repo.create(
        org_id=org.id,
        task_id=task_id,
        user_id=caller.user_id,
        intervention_type=payload.action_type,
        payload={"message": payload.message},
    )

    await audit_repo.record_event(
        org_id=org.id,
        actor_type="user",
        actor_id=caller.user_id_str,
        action="task_intervention_submitted",
        target_type="task",
        target_id=task_id,
        payload_after={"message": payload.message, "action_type": payload.action_type},
    )

    streamer = get_event_streamer()
    await streamer.append_event(
        task_id,
        "task.step",
        {
            "node": "human_intervention",
            "action": payload.action_type,
            "message": payload.message,
            "user_id": caller.user_id_str,
        },
    )

    await db.commit()
    return {"intervention_id": str(intervention.id), "status": "queued"}


@router.post("/{task_id}/respond", response_model=dict)
async def respond_to_interruption(
    task_id: uuid.UUID,
    payload: RespondRequest,
    db: Annotated[AsyncSession, Depends(get_db)],
    caller: Annotated[AuthUserContext, Depends(get_current_user)],
    org_id: Annotated[uuid.UUID | None, Query()] = None,
):
    """Respond to an agent clarification request with optimistic concurrency."""
    org, task = await authorize_task_org(task_id, caller, db, requested_org_id=org_id)

    # Approval gates cannot be bypassed via /respond
    if task.interruption_type == "approval":
        raise HTTPException(
            status_code=409,
            detail=(
                "Approval gates require org:admin decision via "
                "/approvals/{approval_id}/decision"
            ),
        )

    task_repo = SqlAlchemyTaskRepository(db)
    try:
        _claimed, prompt_snapshot = await task_repo.claim_interruption(
            org.id, task_id, new_status="in_progress"
        )
    except NotFoundError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except ConcurrencyError as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc

    intervention_repo = SqlAlchemyTaskInterventionRepository(db)
    audit_repo = SqlAlchemyAuditLogRepository(db)

    intervention = await intervention_repo.create(
        org_id=org.id,
        task_id=task_id,
        user_id=caller.user_id,
        intervention_type="clarification_response",
        prompt_snapshot=prompt_snapshot,
        payload={
            "response": payload.response,
            "selected_option": payload.selected_option,
        },
    )

    await audit_repo.record_event(
        org_id=org.id,
        actor_type="user",
        actor_id=caller.user_id_str,
        action="task_interruption_answered",
        target_type="task",
        target_id=task_id,
        payload_after={
            "response": payload.response,
            "selected_option": payload.selected_option,
            "prompt_snapshot": prompt_snapshot,
        },
    )

    streamer = get_event_streamer()
    await streamer.append_event(
        task_id,
        "task.resumed",
        {
            "intervention_id": str(intervention.id),
            "response": payload.response,
            "selected_option": payload.selected_option,
        },
    )

    await db.commit()

    await get_task_queue().enqueue_resume_task(
        org_id=org.id,
        task_id=task_id,
        intervention_id=intervention.id,
        response=payload.response,
    )

    return {"intervention_id": str(intervention.id), "status": "accepted"}


@router.post(
    "/{task_id}/approvals/{approval_id}/decision",
    response_model=ApprovalDecisionResponse,
)
async def decide_task_approval(
    task_id: uuid.UUID,
    approval_id: uuid.UUID,
    payload: ApprovalDecisionRequest,
    auth_ctx: Annotated[
        tuple[AuthUserContext, Organization], Depends(require_org_admin)
    ],
    db: Annotated[AsyncSession, Depends(get_db)],
):
    """Submit org:admin approval or rejection for a pending risky action."""
    caller, org = auth_ctx
    _org, task = await authorize_task_org(task_id, caller, db, requested_org_id=org.id)

    approval_repo = SqlAlchemyTaskApprovalRepository(db)
    try:
        approval = await approval_repo.get_by_id(org.id, approval_id)
    except NotFoundError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc

    if approval.task_id != task.id:
        raise HTTPException(
            status_code=404,
            detail=f"Approval {approval_id} not found for task {task_id}",
        )

    # Optimistic concurrency guard on task_runs.version paired with claim
    run_stmt = (
        select(TaskRunModel)
        .where(
            TaskRunModel.id == approval.task_run_id,
            TaskRunModel.org_id == org.id,
        )
        .limit(1)
    )
    run_model = (await db.execute(run_stmt)).scalar_one_or_none()
    if run_model is None:
        raise HTTPException(status_code=404, detail="Associated task run not found")

    decided = await approval_repo.decide_atomic(
        org_id=org.id,
        task_id=task.id,
        approval_id=approval.id,
        decision=payload.decision,
        decided_by_user_id=caller.user_id,
        decision_note=payload.note,
    )
    if decided is None:
        raise HTTPException(
            status_code=409,
            detail="Approval has already been decided or expired",
        )

    now = datetime.now(UTC)
    expected_version = run_model.version
    version_stmt = (
        update(TaskRunModel)
        .where(
            TaskRunModel.id == run_model.id,
            TaskRunModel.version == expected_version,
        )
        .values(version=expected_version + 1, updated_at=now)
        .returning(TaskRunModel.id)
    )
    bumped = (await db.execute(version_stmt)).scalar_one_or_none()
    if bumped is None:
        await db.rollback()
        raise HTTPException(
            status_code=409,
            detail="Concurrent task run state transition detected",
        )

    task_repo = SqlAlchemyTaskRepository(db)
    audit_repo = SqlAlchemyAuditLogRepository(db)
    streamer = get_event_streamer()

    if payload.decision == "approved":
        try:
            await task_repo.claim_interruption(
                org.id, task.id, new_status="in_progress"
            )
        except ConcurrencyError as exc:
            await db.rollback()
            raise HTTPException(status_code=409, detail=str(exc)) from exc

        await audit_repo.record_event(
            org_id=org.id,
            actor_type="user",
            actor_id=caller.user_id_str,
            action="task_approval_approved",
            target_type="task_approval",
            target_id=approval.id,
            payload_after={
                "task_id": str(task.id),
                "decision": "approved",
                "note": payload.note,
                "action_hash": approval.action_hash,
            },
        )
        await streamer.append_event(
            task.id,
            "task.resumed",
            {
                "approval_id": str(approval.id),
                "decision": "approved",
            },
        )
        await db.commit()

        await get_task_queue().enqueue_resume_task(
            org_id=org.id,
            task_id=task.id,
            task_run_id=approval.task_run_id,
            response={"approval_id": str(approval.id), "decision": "approved"},
        )
        final_task_status = "in_progress"
    else:
        await task_repo.clear_interruption(org.id, task.id, new_status="failed")
        await db.execute(
            update(TaskRunModel)
            .where(TaskRunModel.id == run_model.id)
            .values(
                status="failed",
                failure_reason="approval_rejected",
                completed_at=now,
                updated_at=now,
            )
        )
        sbx_stmt = select(SandboxRunModel).where(
            SandboxRunModel.task_run_id == run_model.id,
            SandboxRunModel.org_id == org.id,
        )
        sbx_model = (await db.execute(sbx_stmt)).scalar_one_or_none()
        if sbx_model and sbx_model.status == "active":
            sbx_model.status = "terminated"
            sbx_model.terminated_at = now
            sbx_model.updated_at = now
            await get_sandbox_registry().terminate_if_present(sbx_model.sandbox_id)

        await audit_repo.record_event(
            org_id=org.id,
            actor_type="user",
            actor_id=caller.user_id_str,
            action="task_approval_rejected",
            target_type="task_approval",
            target_id=approval.id,
            payload_after={
                "task_id": str(task.id),
                "decision": "rejected",
                "note": payload.note,
                "failure_reason": "approval_rejected",
            },
        )
        await streamer.append_event(
            task.id,
            "task.status",
            {
                "status": "failed",
                "failure_reason": "approval_rejected",
                "reason": "approval_rejected",
            },
        )
        await db.commit()
        final_task_status = "failed"

    return ApprovalDecisionResponse(
        approval_id=approval.id,
        status=decided.status,
        task_status=final_task_status,
    )


async def _terminate_active_sandbox_for_task(
    db: AsyncSession,
    org_id: uuid.UUID,
    task_id: uuid.UUID,
) -> None:
    """Terminate an active sandbox associated with the latest run of a task."""
    run_stmt = (
        select(TaskRunModel)
        .where(
            TaskRunModel.task_id == task_id,
            TaskRunModel.org_id == org_id,
        )
        .order_by(TaskRunModel.run_number.desc())
        .limit(1)
    )
    run_model = (await db.execute(run_stmt)).scalar_one_or_none()
    if run_model is None:
        return

    sbx_stmt = select(SandboxRunModel).where(
        SandboxRunModel.task_run_id == run_model.id,
        SandboxRunModel.org_id == org_id,
    )
    sbx_model = (await db.execute(sbx_stmt)).scalar_one_or_none()
    if sbx_model and sbx_model.status == "active":
        sbx_model.status = "terminated"
        sbx_model.terminated_at = datetime.now(UTC)
        sbx_model.updated_at = datetime.now(UTC)
        await get_sandbox_registry().terminate_if_present(sbx_model.sandbox_id)


@router.post("/{task_id}/abort", response_model=dict)
async def abort_task(
    task_id: uuid.UUID,
    payload: AbortRequest,
    db: Annotated[AsyncSession, Depends(get_db)],
    caller: Annotated[AuthUserContext, Depends(get_current_user)],
    org_id: Annotated[uuid.UUID | None, Query()] = None,
):
    """Abort an active or paused task."""
    org, _task = await authorize_task_org(task_id, caller, db, requested_org_id=org_id)

    task_repo = SqlAlchemyTaskRepository(db)
    try:
        await task_repo.claim_abort(org.id, task_id)
    except NotFoundError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except ConcurrencyError as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc

    await _terminate_active_sandbox_for_task(db, org.id, task_id)

    intervention_repo = SqlAlchemyTaskInterventionRepository(db)
    audit_repo = SqlAlchemyAuditLogRepository(db)

    await intervention_repo.create(
        org_id=org.id,
        task_id=task_id,
        user_id=caller.user_id,
        intervention_type="abort",
        payload={"reason": payload.reason},
    )

    await audit_repo.record_event(
        org_id=org.id,
        actor_type="user",
        actor_id=caller.user_id_str,
        action="task_aborted",
        target_type="task",
        target_id=task_id,
        payload_after={"reason": payload.reason},
    )

    streamer = get_event_streamer()
    await streamer.append_event(
        task_id,
        "task.status",
        {
            "status": "cancelled",
            "reason": payload.reason,
            "aborted_by": caller.user_id_str,
        },
    )

    await db.commit()
    return {"task_id": str(task_id), "status": "cancelled"}


@router.post("/{task_id}/rerun", response_model=dict)
async def rerun_task(
    task_id: uuid.UUID,
    db: Annotated[AsyncSession, Depends(get_db)],
    caller: Annotated[AuthUserContext, Depends(get_current_user)],
    org_id: Annotated[uuid.UUID | None, Query()] = None,
):
    """Re-queue a failed or cancelled task for a fresh autonomous execution run."""
    org, previous_task = await authorize_task_org(
        task_id, caller, db, requested_org_id=org_id
    )

    task_repo = SqlAlchemyTaskRepository(db)
    try:
        updated_task = await task_repo.claim_rerun(org.id, task_id)
    except NotFoundError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except ConcurrencyError as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc

    await SqlAlchemyAuditLogRepository(db).record_event(
        org_id=org.id,
        actor_type="user",
        actor_id=caller.user_id_str,
        action="task_rerun",
        target_type="task",
        target_id=task_id,
        payload_after={
            "previous_status": previous_task.status,
            "new_status": updated_task.status,
            "rerun_by": caller.user_id_str,
        },
    )

    streamer = get_event_streamer()
    await streamer.clear_stream(task_id)
    await streamer.append_event(
        task_id,
        "task.log",
        {
            "chunk": (
                "\u001b[36m[task:rerun]\u001b[0m Task re-queued by operator; "
                "starting a fresh run...\n"
            )
        },
    )
    await streamer.append_event(
        task_id,
        "task.status",
        {
            "status": "queued",
            "failure_reason": None,
            "reason": "Task re-queued for execution",
        },
    )
    await streamer.append_event(
        task_id,
        "task.meta",
        {
            "sandbox_provider": resolve_active_sandbox_provider_name(org),
            "sandbox_id": None,
            "started_at": None,
        },
    )

    await db.commit()
    await get_task_queue().enqueue_execute_task(org.id, task_id)
    return {
        "id": str(task_id),
        "task_id": str(task_id),
        "status": updated_task.status,
    }


@router.delete("/{task_id}", response_model=dict)
async def delete_task(
    task_id: uuid.UUID,
    db: Annotated[AsyncSession, Depends(get_db)],
    caller: Annotated[AuthUserContext, Depends(get_current_user)],
    org_id: Annotated[uuid.UUID | None, Query()] = None,
):
    """Soft-delete a task scoped to the active organization, cancelling active runs."""
    org, task = await authorize_task_org(task_id, caller, db, requested_org_id=org_id)

    task_repo = SqlAlchemyTaskRepository(db)
    was_active = task.status not in ("completed", "failed", "cancelled")
    if was_active:
        try:
            await task_repo.claim_abort(org.id, task_id)
        except ConcurrencyError:
            pass
        await _terminate_active_sandbox_for_task(db, org.id, task_id)

    try:
        await task_repo.soft_delete(org.id, task_id)
    except NotFoundError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc

    await SqlAlchemyAuditLogRepository(db).record_event(
        org_id=org.id,
        actor_type="user",
        actor_id=caller.user_id_str,
        action="task_deleted",
        target_type="task",
        target_id=task_id,
        payload_after={
            "title": task.title,
            "previous_status": task.status,
        },
    )

    if was_active:
        await get_event_streamer().append_event(
            task_id,
            "task.status",
            {
                "status": "cancelled",
                "reason": "Task deleted",
                "aborted_by": caller.user_id_str,
            },
        )

    await db.commit()
    return {"task_id": str(task_id), "status": "deleted"}


@router.get("/{task_id}/transcript", response_model=TranscriptResponse)
async def get_task_transcript(
    task_id: uuid.UUID,
    db: Annotated[AsyncSession, Depends(get_db)],
    caller: Annotated[AuthUserContext, Depends(get_current_user)],
    org_id: Annotated[uuid.UUID | None, Query()] = None,
    run_id: Annotated[uuid.UUID | None, Query()] = None,
):
    """Retrieve historical archived transcript or in flight accumulated logs."""
    org, task = await authorize_task_org(task_id, caller, db, requested_org_id=org_id)

    transcript_repo = SqlAlchemyTaskTranscriptRepository(db)
    target_run_id = run_id
    latest_run = None
    if target_run_id is None:
        latest_run = (
            await db.execute(
                select(TaskRunModel)
                .where(
                    TaskRunModel.task_id == task_id,
                    TaskRunModel.org_id == org.id,
                )
                .order_by(TaskRunModel.run_number.desc())
                .limit(1)
            )
        ).scalar_one_or_none()
        if latest_run is not None:
            target_run_id = latest_run.id

    is_fresh_rerun_queued = (
        run_id is None
        and task.status == "queued"
        and latest_run is not None
        and latest_run.status in ("failed", "cancelled")
    )

    archived = (
        None
        if is_fresh_rerun_queued
        else (
            await transcript_repo.get_by_task(
                org.id, task_id, task_run_id=target_run_id
            )
            if target_run_id is not None
            else await transcript_repo.get_by_task(org.id, task_id)
        )
    )

    if archived:
        try:
            terminal_text = gzip.decompress(archived.terminal_log).decode("utf-8")
        except Exception:
            terminal_text = archived.terminal_log.decode("utf-8", errors="replace")
        return TranscriptResponse(
            task_id=task_id,
            terminal_log=terminal_text,
            events=archived.events_json,
            total_lines=archived.total_lines,
        )

    streamer = get_event_streamer()
    terminal_text, events, total_lines = await streamer.get_stream_transcript(task_id)
    return TranscriptResponse(
        task_id=task_id,
        terminal_log=terminal_text,
        events=events,
        total_lines=total_lines,
    )
