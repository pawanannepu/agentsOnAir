"""Tests for clean task re-run stream resets and real LangGraph step emission."""

from __future__ import annotations

import uuid

import pytest

from app.api.v1.endpoints.tasks import _extract_workflow_steps
from app.infrastructure.events.redis_streamer import InMemoryOrRedisEventStreamer
from app.infrastructure.llm.task_graph import (
    PostgresTaskCheckpointSaver,
    build_task_cycle_graph,
)


@pytest.mark.asyncio
async def test_event_streamer_clear_stream_removes_old_logs():
    """clear_stream discards old run logs so re-runs start fresh from line 1."""
    streamer = InMemoryOrRedisEventStreamer()
    task_id = uuid.uuid4()

    await streamer.append_event(task_id, "task.log", {"chunk": "old line 1\n"})
    await streamer.append_event(
        task_id, "task.step", {"node": "forge_react_loop", "status": "failed"}
    )
    old_log, old_events, _ = await streamer.get_stream_transcript(task_id)
    assert "old line 1" in old_log
    assert len(old_events) == 2

    await streamer.clear_stream(task_id)
    cleared_log, cleared_events, cleared_lines = await streamer.get_stream_transcript(
        task_id
    )
    assert cleared_log == ""
    assert cleared_events == []
    assert cleared_lines == 0

    await streamer.append_event(task_id, "task.log", {"chunk": "fresh line 1\n"})
    fresh_log, fresh_events, fresh_lines = await streamer.get_stream_transcript(task_id)
    assert fresh_log == "fresh line 1\n"
    assert fresh_lines == 1
    assert len(fresh_events) == 1


def test_extract_workflow_steps_collapses_events_and_marks_stuck_node_failed():
    """_extract_workflow_steps keeps chronological order and reconciles failure."""
    events = [
        {
            "event_type": "task.step",
            "data": {"node": "sandbox_allocate", "status": "running"},
            "timestamp": "2026-12-06T10:00:00Z",
        },
        {
            "event_type": "task.step",
            "data": {"node": "sandbox_allocate", "status": "completed"},
            "timestamp": "2026-12-06T10:00:02Z",
        },
        {
            "event_type": "task.step",
            "data": {"node": "forge_react_loop", "status": "running", "cycle": 1},
            "timestamp": "2026-12-06T10:00:03Z",
        },
    ]

    active_steps = _extract_workflow_steps(events, "running")
    assert [(s.node, s.status) for s in active_steps] == [
        ("sandbox_allocate", "completed"),
        ("forge_react_loop", "running"),
    ]

    failed_steps = _extract_workflow_steps(events, "failed")
    assert [(s.node, s.status) for s in failed_steps] == [
        ("sandbox_allocate", "completed"),
        ("forge_react_loop", "failed"),
    ]


@pytest.mark.asyncio
async def test_langgraph_cycle_emits_real_node_steps():
    """build_task_cycle_graph invokes on_step for forge, code_review, and publish."""
    from types import SimpleNamespace

    from app.application.ports.model_gateway import ForgeResult, ReviewerResult

    emitted: list[tuple[str, str, int | None]] = []

    class FakeForge:
        async def run_cycle(self, *_args, **_kwargs) -> ForgeResult:
            return ForgeResult(
                completed=True,
                summary="Fixed bug",
                steps_taken=2,
                test_output="ok",
                diff="--- a/x\n+++ b/x\n+1\n",
                provider="openrouter",
                model="test-model",
            )

    class FakeReviewer:
        async def evaluate(self, *_args, **_kwargs) -> ReviewerResult:
            return ReviewerResult(
                verdict="approved",
                summary="Looks good",
                findings=[],
                blocking_count=0,
                non_blocking_count=0,
                provider="openrouter",
                model="test-model",
            )

    class FakeWorkspace:
        policy = None
        session = SimpleNamespace()

    async def on_step(node: str, status: str, cycle: int | None) -> None:
        emitted.append((node, status, cycle))

    graph = build_task_cycle_graph(
        FakeForge(),  # type: ignore[arg-type]
        FakeReviewer(),  # type: ignore[arg-type]
        FakeWorkspace(),  # type: ignore[arg-type]
        PostgresTaskCheckpointSaver(),
        github_gateway=None,
        on_step=on_step,
    )
    await graph.ainvoke(
        {
            "task_id": "t1",
            "org_id": "o1",
            "cycle_number": 1,
            "task_context": {},
            "previous_review": None,
            "clarification_needed": False,
            "clarification_prompt": "",
            "clarification_options": [],
            "clarification_response": None,
            "guidance_messages": [],
            "approved_action_hashes": [],
            "forge_completed": False,
            "forge_summary": "",
            "forge_steps_taken": 0,
            "forge_test_output": "",
            "forge_diff": "",
            "review_verdict": "",
            "review_summary": "",
            "review_findings": [],
            "review_blocking_count": 0,
            "review_non_blocking_count": 0,
            "published": False,
            "pr_url": None,
            "pr_number": None,
            "commit_sha": None,
        },
        config={"configurable": {"thread_id": "t1-thread"}},
    )

    assert emitted == [
        ("forge_react_loop", "running", 1),
        ("forge_react_loop", "completed", 1),
        ("code_review", "running", 1),
        ("code_review", "completed", 1),
    ]
