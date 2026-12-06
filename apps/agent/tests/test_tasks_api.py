"""Integration tests for Tasks API endpoints (AC-1, AC-4).

Tests:
- POST /api/v1/tasks (happy path, repo not found, validation error)
- GET /api/v1/tasks/{task_id} (runs, review iterations, tenant mismatch)
"""

import uuid

import pytest
from httpx import AsyncClient
from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import settings
from app.infrastructure.db.repositories.repository_repository import (
    SqlAlchemyRepositoryRepository,
)
from app.infrastructure.db.repositories.review_iteration_repository import (
    SqlAlchemyReviewIterationRepository,
)
from app.infrastructure.db.repositories.task_repository import (
    SqlAlchemyTaskRepository,
)
from app.infrastructure.db.repositories.task_run_repository import (
    SqlAlchemyTaskRunRepository,
)
from tests.auth_test_helpers import (
    create_test_user_and_org,
    generate_ed25519_keypair,
    make_auth_jwt,
)

_PRIV_PEM, _PUB_PEM = generate_ed25519_keypair()


@pytest.fixture(autouse=True)
def _configure_auth_key(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(settings, "AUTH_JWT_PUBLIC_KEY", _PUB_PEM)


def _auth_headers(
    *,
    user_id: uuid.UUID,
    session_id: uuid.UUID,
    org_id: uuid.UUID,
    org_role: str = "org:member",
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
async def test_create_task_happy_path(client: AsyncClient, db_session: AsyncSession):
    """Verify POST /api/v1/tasks creates a task and returns status queued (AC-1)."""
    repo_repo = SqlAlchemyRepositoryRepository(db_session)

    user, org, _membership, session = await create_test_user_and_org(
        db_session,
        org_name="Task API Test Org",
        org_slug=f"task-api-{uuid.uuid4().hex[:8]}",
    )
    repo = await repo_repo.create(
        org_id=org.id,
        github_repo_id=98765432,
        github_installation_id=12345,
        name="task-api-repo",
        full_name="task-org/task-api-repo",
        default_branch="main",
    )
    await db_session.commit()

    try:
        response = await client.post(
            "/api/v1/tasks",
            headers=_auth_headers(
                user_id=user.id,
                session_id=session.id,
                org_id=org.id,
                org_role="org:admin",
            ),
            json={
                "repo_id": str(repo.id),
                "title": "Build caching layer",
                "description": "Implement Redis caching in application layer",
                "base_branch": "main",
            },
        )
        assert response.status_code == 200
        data = response.json()
        assert "id" in data
        assert data["status"] == "queued"

        # Verify task exists in database
        task_id = uuid.UUID(data["id"])
        task_repo = SqlAlchemyTaskRepository(db_session)
        created_task = await task_repo.get_by_id(org.id, task_id)
        assert created_task.title == "Build caching layer"
        assert created_task.base_branch == "main"
        assert created_task.trigger_type == "manual_console"
        assert created_task.created_by_user_id == user.id
    finally:
        await db_session.execute(
            text("DELETE FROM tasks WHERE repo_id = :rid"), {"rid": repo.id}
        )
        await db_session.execute(
            text("DELETE FROM repositories WHERE id = :rid"), {"rid": repo.id}
        )
        await db_session.execute(
            text("DELETE FROM organizations WHERE id = :oid"), {"oid": org.id}
        )
        await db_session.execute(
            text("DELETE FROM users WHERE id = :uid"), {"uid": user.id}
        )
        await db_session.commit()


@pytest.mark.asyncio
async def test_create_task_repo_not_found(
    client: AsyncClient, db_session: AsyncSession
):
    """Verify POST /api/v1/tasks returns 404 when repository does not exist."""
    user, org, _membership, session = await create_test_user_and_org(
        db_session,
        org_name="Missing Repo Org",
        org_slug=f"miss-repo-{uuid.uuid4().hex[:8]}",
    )
    await db_session.commit()

    missing_repo_id = uuid.uuid4()
    try:
        response = await client.post(
            "/api/v1/tasks",
            headers=_auth_headers(
                user_id=user.id,
                session_id=session.id,
                org_id=org.id,
                org_role="org:admin",
            ),
            json={
                "org_id": str(org.id),
                "repo_id": str(missing_repo_id),
                "title": "Task with missing repo",
                "description": "Description",
                "base_branch": "main",
            },
        )
        assert response.status_code == 404
        assert "Repository not found" in response.json()["detail"]
    finally:
        await db_session.execute(
            text("DELETE FROM organizations WHERE id = :oid"), {"oid": org.id}
        )
        await db_session.execute(
            text("DELETE FROM users WHERE id = :uid"), {"uid": user.id}
        )
        await db_session.commit()


@pytest.mark.asyncio
async def test_create_task_validation_error(
    client: AsyncClient, db_session: AsyncSession
):
    """Verify POST /api/v1/tasks returns 422 on invalid request body."""
    user, org, _membership, session = await create_test_user_and_org(
        db_session,
        org_name="Validation Org",
        org_slug=f"val-org-{uuid.uuid4().hex[:8]}",
    )
    await db_session.commit()
    try:
        response = await client.post(
            "/api/v1/tasks",
            headers=_auth_headers(
                user_id=user.id,
                session_id=session.id,
                org_id=org.id,
                org_role="org:admin",
            ),
            json={
                "org_id": "invalid-uuid",
                "repo_id": "invalid-uuid",
                "title": "",
                "description": "Description",
            },
        )
        assert response.status_code == 422
    finally:
        await db_session.execute(
            text("DELETE FROM organizations WHERE id = :oid"), {"oid": org.id}
        )
        await db_session.execute(
            text("DELETE FROM users WHERE id = :uid"), {"uid": user.id}
        )
        await db_session.commit()


@pytest.mark.asyncio
async def test_get_task_details_with_runs_and_review_iterations(
    client: AsyncClient, db_session: AsyncSession
):
    """Verify GET /api/v1/tasks/{id} returns runs and review iterations (AC-1, AC-4)."""
    repo_repo = SqlAlchemyRepositoryRepository(db_session)
    task_repo = SqlAlchemyTaskRepository(db_session)
    task_run_repo = SqlAlchemyTaskRunRepository(db_session)
    review_repo = SqlAlchemyReviewIterationRepository(db_session)

    user, org, _membership, session = await create_test_user_and_org(
        db_session,
        org_name="Detail Test Org",
        org_slug=f"detail-org-{uuid.uuid4().hex[:8]}",
    )
    repo = await repo_repo.create(
        org_id=org.id,
        github_repo_id=98712345,
        github_installation_id=54321,
        name="detail-repo",
        full_name="detail-org/detail-repo",
    )
    task = await task_repo.create_task(
        org_id=org.id,
        repo_id=repo.id,
        title="Implement OAuth flow",
        description="Add OAuth2 authorization code flow",
        trigger_type="github_issue",
        base_branch="main",
        branch_name="agentsonair/task-detail01-issue-99",
    )
    await task_repo.update_pr_details(
        org_id=org.id,
        task_id=task.id,
        pr_url="https://github.com/detail-org/detail-repo/pull/99",
        head_commit_sha="b" * 40,
        pr_review_status="approved",
        pr_number=99,
        branch_name="agentsonair/task-detail01-issue-99",
    )

    run = await task_run_repo.create_run(org.id, task.id)
    await review_repo.create(
        org_id=org.id,
        task_run_id=run.id,
        cycle_number=1,
        verdict="approved",
        summary="Verified clean implementation",
        findings=[
            {
                "file_path": "src/oauth.py",
                "line_number": 25,
                "severity": "info",
                "message": "Looks great",
                "suggested_fix": None,
            }
        ],
        blocking_count=0,
        non_blocking_count=1,
        diff_snapshot="--- a/src/oauth.py\n+++ b/src/oauth.py",
    )
    await db_session.commit()

    try:
        response = await client.get(
            f"/api/v1/tasks/{task.id}",
            headers=_auth_headers(
                user_id=user.id,
                session_id=session.id,
                org_id=org.id,
                org_role="org:admin",
            ),
        )
        assert response.status_code == 200
        data = response.json()

        assert data["id"] == str(task.id)
        assert data["org_id"] == str(org.id)
        assert data["repo_id"] == str(repo.id)
        assert data["title"] == "Implement OAuth flow"
        assert data["description"] == "Add OAuth2 authorization code flow"
        assert data["status"] == "queued"
        assert data["trigger_type"] == "github_issue"
        assert data["base_branch"] == "main"
        assert data["branch_name"] == "agentsonair/task-detail01-issue-99"
        assert data["pr_number"] == 99
        assert data["pr_url"] == "https://github.com/detail-org/detail-repo/pull/99"
        assert data["head_commit_sha"] == "b" * 40
        assert data["pr_review_status"] == "approved"
        assert data["agent_provider"]
        assert data["agent_model"]
        assert data["sandbox_provider"]

        # Check runs and review iterations
        assert len(data["runs"]) == 1
        run_data = data["runs"][0]
        assert run_data["agent_model"] == data["agent_model"]
        assert run_data["sandbox_provider"] == data["sandbox_provider"]
        assert isinstance(run_data["elapsed_seconds"], int)
        assert run_data["id"] == str(run.id)
        assert run_data["run_number"] == 1
        assert len(run_data["review_iterations"]) == 1
        it_data = run_data["review_iterations"][0]
        assert it_data["cycle_number"] == 1
        assert it_data["verdict"] == "approved"
        assert it_data["summary"] == "Verified clean implementation"
        assert it_data["blocking_count"] == 0
        assert it_data["non_blocking_count"] == 1
        assert len(it_data["findings"]) == 1
        assert it_data["findings"][0]["severity"] == "info"
    finally:
        await db_session.execute(
            text("DELETE FROM review_iterations WHERE org_id = :oid"), {"oid": org.id}
        )
        await db_session.execute(
            text("DELETE FROM task_runs WHERE org_id = :oid"), {"oid": org.id}
        )
        await db_session.execute(
            text("DELETE FROM tasks WHERE repo_id = :rid"), {"rid": repo.id}
        )
        await db_session.execute(
            text("DELETE FROM repositories WHERE id = :rid"), {"rid": repo.id}
        )
        await db_session.execute(
            text("DELETE FROM organizations WHERE id = :oid"), {"oid": org.id}
        )
        await db_session.execute(
            text("DELETE FROM users WHERE id = :uid"), {"uid": user.id}
        )
        await db_session.commit()


@pytest.mark.asyncio
async def test_get_task_not_found(client: AsyncClient, db_session: AsyncSession):
    """Verify GET /api/v1/tasks/{id} returns 404 for non-existent task."""
    user, org, _membership, session = await create_test_user_and_org(
        db_session,
        org_name="Not Found Org",
        org_slug=f"nf-org-{uuid.uuid4().hex[:8]}",
    )
    await db_session.commit()
    try:
        random_task_id = uuid.uuid4()
        response = await client.get(
            f"/api/v1/tasks/{random_task_id}",
            headers=_auth_headers(
                user_id=user.id,
                session_id=session.id,
                org_id=org.id,
                org_role="org:admin",
            ),
        )
        assert response.status_code == 404
    finally:
        await db_session.execute(
            text("DELETE FROM organizations WHERE id = :oid"), {"oid": org.id}
        )
        await db_session.execute(
            text("DELETE FROM users WHERE id = :uid"), {"uid": user.id}
        )
        await db_session.commit()


@pytest.mark.asyncio
async def test_get_task_wrong_org_returns_403(
    client: AsyncClient, db_session: AsyncSession
):
    """Verify GET /api/v1/tasks/{id} enforces tenant org scoping (AC-4)."""
    repo_repo = SqlAlchemyRepositoryRepository(db_session)
    task_repo = SqlAlchemyTaskRepository(db_session)

    user_a, org_a, _m_a, _s_a = await create_test_user_and_org(
        db_session,
        org_name="Org A",
        org_slug=f"org-a-{uuid.uuid4().hex[:8]}",
    )
    user_b, org_b, _m_b, session_b = await create_test_user_and_org(
        db_session,
        org_name="Org B",
        org_slug=f"org-b-{uuid.uuid4().hex[:8]}",
    )
    repo = await repo_repo.create(
        org_id=org_a.id,
        github_repo_id=77889900,
        github_installation_id=11111,
        name="repo-a",
        full_name="org-a/repo-a",
    )
    task = await task_repo.create_task(
        org_id=org_a.id,
        repo_id=repo.id,
        title="Org A Task",
        description="Description",
        trigger_type="manual_console",
    )
    await db_session.commit()

    try:
        # Querying task belonging to Org A using Org B JWT must fail with 403
        response = await client.get(
            f"/api/v1/tasks/{task.id}",
            headers=_auth_headers(
                user_id=user_b.id,
                session_id=session_b.id,
                org_id=org_b.id,
                org_role="org:admin",
            ),
        )
        assert response.status_code == 403
        assert response.json()["detail"]["code"] == "org_mismatch"
    finally:
        await db_session.execute(
            text("DELETE FROM tasks WHERE repo_id = :rid"), {"rid": repo.id}
        )
        await db_session.execute(
            text("DELETE FROM repositories WHERE id = :rid"), {"rid": repo.id}
        )
        await db_session.execute(
            text("DELETE FROM organizations WHERE id IN (:oa, :ob)"),
            {"oa": org_a.id, "ob": org_b.id},
        )
        await db_session.execute(
            text("DELETE FROM users WHERE id IN (:ua, :ub)"),
            {"ua": user_a.id, "ub": user_b.id},
        )
        await db_session.commit()


@pytest.mark.asyncio
async def test_delete_task_happy_path(client: AsyncClient, db_session: AsyncSession):
    """Verify DELETE /api/v1/tasks/{id} soft-deletes task and hides it from reads."""
    repo_repo = SqlAlchemyRepositoryRepository(db_session)
    task_repo = SqlAlchemyTaskRepository(db_session)

    user, org, _membership, session = await create_test_user_and_org(
        db_session,
        org_name="Delete Task Org",
        org_slug=f"del-task-{uuid.uuid4().hex[:8]}",
    )
    repo = await repo_repo.create(
        org_id=org.id,
        github_repo_id=66778899,
        github_installation_id=22222,
        name="del-repo",
        full_name="del-org/del-repo",
    )
    task = await task_repo.create_task(
        org_id=org.id,
        repo_id=repo.id,
        title="Task to be deleted",
        description="Remove stale task",
        trigger_type="manual_console",
    )
    await db_session.commit()

    headers = _auth_headers(
        user_id=user.id,
        session_id=session.id,
        org_id=org.id,
        org_role="org:member",
    )

    try:
        res = await client.delete(f"/api/v1/tasks/{task.id}", headers=headers)
        assert res.status_code == 200
        assert res.json() == {"task_id": str(task.id), "status": "deleted"}

        # Subsequent GET and DELETE return 404
        get_res = await client.get(f"/api/v1/tasks/{task.id}", headers=headers)
        assert get_res.status_code == 404

        list_res = await client.get("/api/v1/tasks", headers=headers)
        assert list_res.status_code == 200
        assert all(item["id"] != str(task.id) for item in list_res.json()["items"])

        second_del = await client.delete(f"/api/v1/tasks/{task.id}", headers=headers)
        assert second_del.status_code == 404

        # Verify soft-delete row state in DB
        row = (
            await db_session.execute(
                text("SELECT status, deleted_at FROM tasks WHERE id = :tid"),
                {"tid": task.id},
            )
        ).one()
        assert row.status == "cancelled"
        assert row.deleted_at is not None

        audit_row = (
            await db_session.execute(
                text(
                    "SELECT action, target_id FROM audit_logs "
                    "WHERE org_id = :oid AND target_id = :tid "
                    "AND action = 'task_deleted'"
                ),
                {"oid": org.id, "tid": task.id},
            )
        ).one()
        assert audit_row.action == "task_deleted"
        assert audit_row.target_id == task.id
    finally:
        await db_session.execute(
            text("DELETE FROM tasks WHERE repo_id = :rid"), {"rid": repo.id}
        )
        await db_session.execute(
            text("DELETE FROM repositories WHERE id = :rid"), {"rid": repo.id}
        )
        await db_session.execute(
            text("DELETE FROM users WHERE id = :uid"), {"uid": user.id}
        )
        await db_session.commit()


@pytest.mark.asyncio
async def test_delete_task_wrong_org_returns_403(
    client: AsyncClient, db_session: AsyncSession
):
    """Verify DELETE /api/v1/tasks/{id} enforces tenant org isolation."""
    repo_repo = SqlAlchemyRepositoryRepository(db_session)
    task_repo = SqlAlchemyTaskRepository(db_session)

    user_a, org_a, _m_a, _s_a = await create_test_user_and_org(
        db_session,
        org_name="Delete Org A",
        org_slug=f"del-org-a-{uuid.uuid4().hex[:8]}",
    )
    user_b, org_b, _m_b, session_b = await create_test_user_and_org(
        db_session,
        org_name="Delete Org B",
        org_slug=f"del-org-b-{uuid.uuid4().hex[:8]}",
    )
    repo = await repo_repo.create(
        org_id=org_a.id,
        github_repo_id=55667788,
        github_installation_id=33333,
        name="del-repo-a",
        full_name="del-org-a/del-repo-a",
    )
    task = await task_repo.create_task(
        org_id=org_a.id,
        repo_id=repo.id,
        title="Protected Org A Task",
        description="Cannot be deleted by Org B",
        trigger_type="manual_console",
    )
    await db_session.commit()

    try:
        res = await client.delete(
            f"/api/v1/tasks/{task.id}",
            headers=_auth_headers(
                user_id=user_b.id,
                session_id=session_b.id,
                org_id=org_b.id,
                org_role="org:admin",
            ),
        )
        assert res.status_code == 403
        assert res.json()["detail"]["code"] == "org_mismatch"
    finally:
        await db_session.execute(
            text("DELETE FROM tasks WHERE repo_id = :rid"), {"rid": repo.id}
        )
        await db_session.execute(
            text("DELETE FROM repositories WHERE id = :rid"), {"rid": repo.id}
        )
        await db_session.execute(
            text("DELETE FROM organizations WHERE id IN (:oa, :ob)"),
            {"oa": org_a.id, "ob": org_b.id},
        )
        await db_session.execute(
            text("DELETE FROM users WHERE id IN (:ua, :ub)"),
            {"ua": user_a.id, "ub": user_b.id},
        )
        await db_session.commit()


@pytest.mark.asyncio
async def test_rerun_failed_and_cancelled_task_and_guards(
    client: AsyncClient,
    db_session: AsyncSession,
    monkeypatch: pytest.MonkeyPatch,
):
    """Verify POST /api/v1/tasks/{id}/rerun re-queues failed/cancelled tasks."""
    from types import SimpleNamespace

    enqueued: list[tuple[uuid.UUID, uuid.UUID]] = []

    async def _fake_enqueue(oid: uuid.UUID, tid: uuid.UUID) -> None:
        enqueued.append((oid, tid))

    monkeypatch.setattr(
        "app.api.v1.endpoints.tasks.get_task_queue",
        lambda: SimpleNamespace(enqueue_execute_task=_fake_enqueue),
    )

    repo_repo = SqlAlchemyRepositoryRepository(db_session)
    task_repo = SqlAlchemyTaskRepository(db_session)

    user, org, _membership, session = await create_test_user_and_org(
        db_session,
        org_name="Rerun Task Org",
        org_slug=f"rerun-task-{uuid.uuid4().hex[:8]}",
    )
    repo = await repo_repo.create(
        org_id=org.id,
        github_repo_id=77889900,
        github_installation_id=44444,
        name="rerun-repo",
        full_name="rerun-org/rerun-repo",
    )
    task = await task_repo.create_task(
        org_id=org.id,
        repo_id=repo.id,
        title="Task that failed once",
        description="Needs another attempt",
        trigger_type="manual_console",
    )
    await task_repo.update_status(org.id, task.id, status="failed")
    await db_session.commit()

    headers = _auth_headers(
        user_id=user.id,
        session_id=session.id,
        org_id=org.id,
        org_role="org:member",
    )

    try:
        rerun_res = await client.post(f"/api/v1/tasks/{task.id}/rerun", headers=headers)
        assert rerun_res.status_code == 200
        assert rerun_res.json() == {
            "id": str(task.id),
            "task_id": str(task.id),
            "status": "queued",
        }
        assert enqueued == [(org.id, task.id)]

        # Cannot re-run an already-queued active task -> 409
        conflict_res = await client.post(
            f"/api/v1/tasks/{task.id}/rerun", headers=headers
        )
        assert conflict_res.status_code == 409

        # Cancelled task can also be re-run
        await task_repo.update_status(org.id, task.id, status="cancelled")
        await db_session.commit()
        rerun_cancelled = await client.post(
            f"/api/v1/tasks/{task.id}/rerun", headers=headers
        )
        assert rerun_cancelled.status_code == 200
        assert rerun_cancelled.json()["status"] == "queued"
        assert len(enqueued) == 2

        # Completed task cannot be re-run -> 409
        await task_repo.update_status(org.id, task.id, status="completed")
        await db_session.commit()
        completed_res = await client.post(
            f"/api/v1/tasks/{task.id}/rerun", headers=headers
        )
        assert completed_res.status_code == 409
    finally:
        await db_session.execute(
            text("DELETE FROM tasks WHERE repo_id = :rid"), {"rid": repo.id}
        )
        await db_session.execute(
            text("DELETE FROM repositories WHERE id = :rid"), {"rid": repo.id}
        )
        await db_session.execute(
            text("DELETE FROM users WHERE id = :uid"), {"uid": user.id}
        )
        await db_session.commit()
