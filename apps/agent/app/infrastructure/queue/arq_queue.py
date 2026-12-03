"""ARQ Redis queue adapter with in memory fallback for offline testing."""

import asyncio
import logging
import os
import uuid
from dataclasses import dataclass
from datetime import datetime, timedelta
from typing import Any

from arq import create_pool
from arq.connections import ArqRedis, RedisSettings

from app.application.ports.task_queue import TaskQueue

logger = logging.getLogger(__name__)


@dataclass(slots=True)
class ScheduledJobRecord:
    """Recorded queue dispatch metadata for observability and testing."""

    job_name: str
    args: tuple[Any, ...]
    defer_by_seconds: int | None = None
    job_id: str | None = None


class ArqTaskQueue(TaskQueue):
    """ARQ background task queue with graceful fallback when Redis is unreachable."""

    def __init__(self, redis_url: str | None = None) -> None:
        self._redis_url = redis_url
        self._pool: ArqRedis | None = None
        self._redis_disabled = False
        self.scheduled_jobs: list[ScheduledJobRecord] = []

    async def _get_pool(self) -> ArqRedis | None:
        if not self._redis_url or self._redis_disabled:
            return None
        if self._pool is not None:
            return self._pool
        try:
            settings = RedisSettings.from_dsn(self._redis_url)
            settings.conn_timeout = 1
            settings.conn_retries = 0
            pool = await create_pool(settings)
            await pool.ping()
            self._pool = pool
            return self._pool
        except Exception as exc:
            logger.info(
                "ARQ Redis unavailable at %s (%s), recording jobs in memory",
                self._redis_url,
                exc,
            )
            self._redis_disabled = True
            self._pool = None
            return None

    async def _enqueue_job(
        self,
        job_name: str,
        job_id: str,
        args: tuple[Any, ...],
        in_process_coro_factory: Any = None,
    ) -> str | None:
        pool = await self._get_pool()
        if pool is not None:
            try:
                job = await pool.enqueue_job(job_name, *args, _job_id=job_id)
                job_id = job.job_id if job else job_id
            except Exception as exc:
                logger.warning("Failed to enqueue ARQ %s job: %s", job_name, exc)

        self.scheduled_jobs.append(
            ScheduledJobRecord(
                job_name=job_name,
                args=args,
                defer_by_seconds=None,
                job_id=job_id,
            )
        )
        if (
            pool is None
            and in_process_coro_factory is not None
            and not os.environ.get("PYTEST_CURRENT_TEST")
        ):
            _spawn_in_process_job(in_process_coro_factory())
        return job_id

    async def enqueue_execute_task(
        self,
        org_id: uuid.UUID,
        task_id: uuid.UUID,
    ) -> str | None:
        """Enqueue a new autonomous task execution job."""
        args = (str(org_id), str(task_id))
        job_id = f"execute:{task_id}:{uuid.uuid4().hex[:8]}"

        def _spawn() -> Any:
            from app.infrastructure.queue.worker import execute_task_job

            return execute_task_job({}, str(org_id), str(task_id))

        return await self._enqueue_job("execute_task_job", job_id, args, _spawn)

    async def enqueue_pr_review(
        self,
        org_id: uuid.UUID,
        review_id: uuid.UUID,
    ) -> str | None:
        """Enqueue a full-repository PR code review job."""
        args = (str(org_id), str(review_id))
        job_id = f"pr_review:{review_id}:{uuid.uuid4().hex[:8]}"

        def _spawn() -> Any:
            from app.infrastructure.queue.worker import execute_pr_review_job

            return execute_pr_review_job({}, str(org_id), str(review_id))

        return await self._enqueue_job("execute_pr_review_job", job_id, args, _spawn)

    async def enqueue_resume_task(
        self,
        org_id: uuid.UUID,
        task_id: uuid.UUID,
        task_run_id: uuid.UUID | None = None,
        intervention_id: uuid.UUID | None = None,
        response: str | dict | None = None,
    ) -> str | None:
        args = (
            str(org_id),
            str(task_id),
            str(task_run_id) if task_run_id else None,
            str(intervention_id) if intervention_id else None,
            response,
        )
        job_id = f"resume:{task_id}:{uuid.uuid4().hex[:8]}"

        def _spawn() -> Any:
            from app.infrastructure.queue.worker import resume_task_job

            return resume_task_job(
                {},
                str(org_id),
                str(task_id),
                str(task_run_id) if task_run_id else None,
                str(intervention_id) if intervention_id else None,
                response,
            )

        return await self._enqueue_job("resume_task_job", job_id, args, _spawn)

    async def schedule_interruption_watchdog(
        self,
        org_id: uuid.UUID,
        task_id: uuid.UUID,
        expires_at: datetime,
        delay_seconds: int = 900,
    ) -> str | None:
        args = (str(org_id), str(task_id), expires_at.isoformat())
        job_id = f"watchdog:{task_id}:{int(expires_at.timestamp())}"
        pool = await self._get_pool()
        if pool is not None:
            try:
                job = await pool.enqueue_job(
                    "interruption_timeout_watchdog",
                    *args,
                    _job_id=job_id,
                    _defer_by=timedelta(seconds=delay_seconds),
                )
                job_id = job.job_id if job else job_id
            except Exception as exc:
                logger.warning("Failed to schedule ARQ watchdog job: %s", exc)

        self.scheduled_jobs.append(
            ScheduledJobRecord(
                job_name="interruption_timeout_watchdog",
                args=args,
                defer_by_seconds=delay_seconds,
                job_id=job_id,
            )
        )
        return job_id

    async def close(self) -> None:
        if self._pool is not None:
            await self._pool.aclose()
            self._pool = None


_IN_PROCESS_TASKS: set[asyncio.Task[Any]] = set()


def _spawn_in_process_job(coro: Any) -> None:
    """Run queued task jobs in-process when Redis/ARQ is unavailable in local dev."""
    try:
        task = asyncio.create_task(coro)
    except RuntimeError:
        return
    _IN_PROCESS_TASKS.add(task)
    task.add_done_callback(_IN_PROCESS_TASKS.discard)


_default_task_queue: ArqTaskQueue | None = None


def get_task_queue() -> ArqTaskQueue:
    """Return the shared ARQ task queue instance."""
    global _default_task_queue
    if _default_task_queue is None:
        from app.core.config import settings

        _default_task_queue = ArqTaskQueue(
            redis_url=getattr(settings, "REDIS_URL", None)
        )
    return _default_task_queue
