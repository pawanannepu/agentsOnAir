"""Tests for real LLM client loops (OpenRouter/OpenAI/Anthropic) and GitHub PAT/PR."""

import json
import uuid

import httpx
import pytest
from httpx import AsyncClient
from sqlalchemy.ext.asyncio import AsyncSession

from app.application.services.sandbox_workspace import SandboxWorkspace
from app.core.config import settings
from app.domain.exceptions import ValidationError
from app.infrastructure.github.github_service import GitHubService
from app.infrastructure.llm.agents import ForgeCoderAgent, ReviewerCriticAgent
from app.infrastructure.llm.client import LLMChatClient
from app.infrastructure.sandbox.mock_sandbox import MockSandboxProvider
from tests.auth_test_helpers import (
    create_test_user_and_org,
    generate_ed25519_keypair,
    make_auth_jwt,
)

_PRIV_PEM, _PUB_PEM = generate_ed25519_keypair()


@pytest.fixture(autouse=True)
def _configure_auth_key(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(settings, "AUTH_JWT_PUBLIC_KEY", _PUB_PEM)
    monkeypatch.setattr(settings, "GITHUB_TOKEN", None)


@pytest.mark.asyncio
async def test_llm_chat_client_openrouter_and_anthropic():
    """Verify LLMChatClient sends provider-specific headers and parses usage."""
    seen_requests: list[tuple[str, dict[str, str], dict]] = []

    def handler(request: httpx.Request) -> httpx.Response:
        seen_requests.append(
            (
                str(request.url),
                dict(request.headers),
                json.loads(request.content.decode("utf-8")),
            )
        )
        if "openrouter.ai" in str(request.url):
            return httpx.Response(
                200,
                json={
                    "model": "anthropic/claude-sonnet-4",
                    "choices": [
                        {"message": {"content": '{"action":"finish","summary":"done"}'}}
                    ],
                    "usage": {"prompt_tokens": 120, "completion_tokens": 30},
                },
            )
        return httpx.Response(
            200,
            json={
                "model": "claude-sonnet-4",
                "content": [{"type": "text", "text": "hello"}],
                "usage": {"input_tokens": 50, "output_tokens": 12},
            },
        )

    async with httpx.AsyncClient(transport=httpx.MockTransport(handler)) as http_client:
        client = LLMChatClient(http_client=http_client)
        or_res = await client.complete(
            provider="openrouter",
            model="anthropic/claude-sonnet-4",
            api_key="sk-or-v1-test",
            messages=[{"role": "user", "content": "hi"}],
            system_prompt="sys",
        )
        assert or_res.prompt_tokens == 120
        assert or_res.completion_tokens == 30
        assert or_res.provider == "openrouter"
        assert seen_requests[0][1]["authorization"] == "Bearer sk-or-v1-test"

        ant_res = await client.complete(
            provider="anthropic",
            model="claude-sonnet-4",
            api_key="sk-ant-test",
            messages=[{"role": "user", "content": "hi"}],
            system_prompt="sys",
        )
        assert ant_res.prompt_tokens == 50
        assert ant_res.completion_tokens == 12
        assert seen_requests[1][1]["x-api-key"] == "sk-ant-test"


@pytest.mark.asyncio
async def test_llm_chat_client_list_models_providers():
    """Verify LLMChatClient.list_models queries OpenRouter, OpenAI, and Anthropic."""
    seen: list[tuple[str, dict[str, str]]] = []

    def handler(request: httpx.Request) -> httpx.Response:
        url = str(request.url)
        seen.append((url, dict(request.headers)))
        if "openrouter.ai" in url:
            return httpx.Response(
                200,
                json={
                    "data": [
                        {"id": "qwen/qwen3-coder", "name": "Qwen3 Coder"},
                        {"id": "openai/gpt-4o", "name": "OpenAI: GPT-4o"},
                        {"id": "qwen/qwen3-coder", "name": "Duplicate"},
                    ]
                },
            )
        if "api.openai.com" in url:
            return httpx.Response(
                200,
                json={"data": [{"id": "gpt-4.1"}, {"id": "o4-mini"}]},
            )
        return httpx.Response(
            200,
            json={
                "data": [
                    {
                        "id": "claude-sonnet-4-20250514",
                        "display_name": "Claude Sonnet 4",
                    }
                ]
            },
        )

    async with httpx.AsyncClient(transport=httpx.MockTransport(handler)) as http_client:
        client = LLMChatClient(http_client=http_client)
        or_models = await client.list_models(
            provider="openrouter", api_key="sk-or-test"
        )
        openai_models = await client.list_models(
            provider="openai", api_key="sk-openai-test"
        )
        ant_models = await client.list_models(
            provider="anthropic", api_key="sk-ant-test"
        )

    assert or_models == [
        {"id": "openai/gpt-4o", "name": "OpenAI: GPT-4o"},
        {"id": "qwen/qwen3-coder", "name": "Qwen3 Coder"},
    ]
    assert openai_models == [
        {"id": "gpt-4.1", "name": "gpt-4.1"},
        {"id": "o4-mini", "name": "o4-mini"},
    ]
    assert ant_models == [{"id": "claude-sonnet-4-20250514", "name": "Claude Sonnet 4"}]
    headers_by_host = dict(seen)
    assert any(
        "openrouter.ai" in u and h["authorization"] == "Bearer sk-or-test"
        for u, h in headers_by_host.items()
    )
    assert any(
        "api.openai.com" in u and h["authorization"] == "Bearer sk-openai-test"
        for u, h in headers_by_host.items()
    )
    assert any(
        "api.anthropic.com" in u and h["x-api-key"] == "sk-ant-test"
        for u, h in headers_by_host.items()
    )


@pytest.mark.asyncio
async def test_llm_chat_client_budget_filtering_across_providers():
    """Verify $0 and capped budgets filter models on all providers."""

    def handler(request: httpx.Request) -> httpx.Response:
        url = str(request.url)
        if url == "https://openrouter.ai/api/v1/key":
            return httpx.Response(
                200,
                json={
                    "data": {
                        "limit": 0,
                        "limit_remaining": 0,
                        "is_free_tier": True,
                    }
                },
            )
        if "openrouter.ai/api/v1/models" in url:
            return httpx.Response(
                200,
                json={
                    "data": [
                        {
                            "id": "openai/gpt-4o",
                            "name": "OpenAI: GPT-4o",
                            "pricing": {"prompt": "0.0000025", "completion": "0.00001"},
                        },
                        {
                            "id": "google/gemma-4-31b-it:free",
                            "name": "Google: Gemma 4 31B (free)",
                            "pricing": {"prompt": "0", "completion": "0"},
                        },
                    ]
                },
            )
        if "api.openai.com/v1/models" in url:
            return httpx.Response(
                200,
                json={"data": [{"id": "gpt-4o"}, {"id": "gpt-4o-mini"}]},
            )
        return httpx.Response(
            200,
            json={
                "data": [
                    {"id": "claude-3-5-haiku", "display_name": "Claude 3.5 Haiku"},
                    {"id": "claude-3-opus", "display_name": "Claude 3 Opus"},
                ]
            },
        )

    async with httpx.AsyncClient(transport=httpx.MockTransport(handler)) as http_client:
        client = LLMChatClient(http_client=http_client)

        # OpenRouter automatically detects $0 key limit & shows only free models
        or_catalog = await client.list_models_catalog(
            provider="openrouter", api_key="sk-or-zero"
        )
        assert or_catalog["detected_budget_usd"] == 0.0
        assert or_catalog["applied_budget_usd"] == 0.0
        assert or_catalog["total_models"] == 2
        assert [m["id"] for m in or_catalog["models"]] == ["google/gemma-4-31b-it:free"]

        # OpenAI with $0 budget shows 0 models; with $0.10 keeps gpt-4o-mini only
        openai_zero = await client.list_models_catalog(
            provider="openai", api_key="sk-openai", budget_usd=0.0
        )
        assert openai_zero["models"] == []
        assert openai_zero["total_models"] == 2

        openai_capped = await client.list_models_catalog(
            provider="openai", api_key="sk-openai", budget_usd=0.10
        )
        assert [m["id"] for m in openai_capped["models"]] == ["gpt-4o-mini"]

        # Anthropic with $0.50 keeps Claude 3.5 Haiku and excludes Opus ($1.50 est)
        ant_capped = await client.list_models_catalog(
            provider="anthropic", api_key="sk-ant", budget_usd=0.50
        )
        assert [m["id"] for m in ant_capped["models"]] == ["claude-3-5-haiku"]


@pytest.mark.asyncio
async def test_worker_retries_once_on_transient_closed_db_connection(
    monkeypatch: pytest.MonkeyPatch,
):
    """Verify execute_task_job disposes stale connections and retries startup once."""
    from types import SimpleNamespace

    from app.infrastructure.db import session as db_session_module
    from app.infrastructure.queue import worker as worker_module

    attempts = 0
    disposed = 0

    class _DummySessionCtx:
        async def __aenter__(self):
            return SimpleNamespace(commit=_async_noop, rollback=_async_noop)

        async def __aexit__(self, *_args):
            return False

    async def _async_noop():
        return None

    async def _fake_dispose():
        nonlocal disposed
        disposed += 1

    async def _fake_build(_db, _org_id):
        nonlocal attempts
        attempts += 1
        if attempts == 1:
            raise RuntimeError("connection is closed")

        async def _fake_execute(*, org_id, task_id):
            return SimpleNamespace(id=task_id, status="completed")

        return SimpleNamespace(execute=_fake_execute)

    monkeypatch.setattr(worker_module, "async_session_factory", _DummySessionCtx)
    monkeypatch.setattr(worker_module, "_build_autonomous_loop_use_case", _fake_build)
    monkeypatch.setattr(
        db_session_module, "engine", SimpleNamespace(dispose=_fake_dispose)
    )

    task_id = uuid.uuid4()
    res = await worker_module.execute_task_job({}, str(uuid.uuid4()), str(task_id))
    assert res == {"task_id": str(task_id), "status": "completed"}
    assert attempts == 2
    assert disposed == 1


@pytest.mark.asyncio
async def test_forge_and_reviewer_real_llm_tool_loop():
    """Verify ForgeCoderAgent executes LLM tools and ReviewerCritic evaluates."""
    turn = 0

    def handler(request: httpx.Request) -> httpx.Response:
        nonlocal turn
        turn += 1
        body = json.loads(request.content.decode("utf-8"))
        sys_msg = body["messages"][0]["content"]
        if "independent senior code reviewer" in sys_msg:
            return httpx.Response(
                200,
                json={
                    "model": "anthropic/claude-sonnet-4",
                    "choices": [
                        {
                            "message": {
                                "content": json.dumps(
                                    {
                                        "summary": "Clean fix.",
                                        "findings": [],
                                    }
                                )
                            }
                        }
                    ],
                    "usage": {"prompt_tokens": 200, "completion_tokens": 40},
                },
            )

        if turn == 1:
            reply = json.dumps(
                {
                    "action": "write_file",
                    "path": "hello.py",
                    "content": "def greet() -> str:\n    return 'hi'\n",
                }
            )
        else:
            reply = json.dumps(
                {"action": "finish", "summary": "Added greet() in hello.py."}
            )
        return httpx.Response(
            200,
            json={
                "model": "anthropic/claude-sonnet-4",
                "choices": [{"message": {"content": reply}}],
                "usage": {"prompt_tokens": 100, "completion_tokens": 25},
            },
        )

    provider = MockSandboxProvider()
    org_id = uuid.uuid4()
    task_id = uuid.uuid4()
    session = await provider.create_sandbox(org_id, task_id)
    try:
        workspace = SandboxWorkspace(session, task_id)
        async with httpx.AsyncClient(
            transport=httpx.MockTransport(handler)
        ) as http_client:
            llm_client = LLMChatClient(http_client=http_client)
            forge = ForgeCoderAgent(
                api_key="sk-or-v1-real",
                model="anthropic/claude-sonnet-4",
                provider="openrouter",
                llm_client=llm_client,
            )
            res = await forge.run_cycle(
                {
                    "title": "Add greet helper",
                    "description": "Create hello.py with greet()",
                    "repo_full_name": "pawan/demo",
                    "base_branch": "main",
                },
                None,
                workspace,
            )
            assert res.completed is True
            assert res.provider == "openrouter"
            assert res.prompt_tokens == 200
            assert res.completion_tokens == 50
            assert "def greet()" in res.diff

            reviewer = ReviewerCriticAgent(
                api_key="sk-or-v1-real",
                model="anthropic/claude-sonnet-4",
                provider="openrouter",
                llm_client=llm_client,
            )
            rev = await reviewer.evaluate(
                {"title": "Add greet helper", "description": "Create hello.py"},
                res.diff,
                res.test_output,
            )
            assert rev.verdict == "approved"
            assert rev.provider == "openrouter"
            assert rev.prompt_tokens == 200
            assert rev.completion_tokens == 40
    finally:
        await session.terminate()


@pytest.mark.asyncio
async def test_github_pat_endpoints_and_real_pr_flow(
    client: AsyncClient, db_session: AsyncSession
):
    """Verify org GitHub PAT encryption endpoints and real GitHubService API calls."""
    user, org, _mem, sess = await create_test_user_and_org(
        db_session,
        org_name="GH PAT Org",
        org_slug=f"gh-pat-{uuid.uuid4().hex[:8]}",
        role="org:admin",
    )
    await db_session.commit()
    token = make_auth_jwt(
        _PRIV_PEM,
        user_id=user.id,
        session_id=sess.id,
        org_id=org.id,
        org_role="org:admin",
    )
    hdrs = {"Authorization": f"Bearer {token}"}

    get_init = await client.get("/api/v1/organizations/github-token", headers=hdrs)
    assert get_init.status_code == 200
    assert get_init.json()["configured"] is False

    pat_secret = "github_pat_real_token_1234567890"
    put_res = await client.put(
        "/api/v1/organizations/github-token",
        headers=hdrs,
        json={"token": pat_secret},
    )
    assert put_res.status_code == 200
    assert put_res.json()["configured"] is True
    assert pat_secret not in put_res.text

    del_res = await client.delete("/api/v1/organizations/github-token", headers=hdrs)
    assert del_res.status_code == 200
    assert del_res.json()["configured"] is False

    # Verify GitHubService pushes branch via Git Data API and opens PR when PAT is set
    def gh_handler(request: httpx.Request) -> httpx.Response:
        path = request.url.path
        if path.endswith("/git/ref/heads/main"):
            return httpx.Response(200, json={"object": {"sha": "basecommit123"}})
        if path.endswith("/git/commits/basecommit123"):
            return httpx.Response(200, json={"tree": {"sha": "basetree123"}})
        if path.endswith("/git/blobs"):
            return httpx.Response(201, json={"sha": "blobsha123"})
        if path.endswith("/git/trees"):
            return httpx.Response(201, json={"sha": "newtreesha123"})
        if path.endswith("/git/commits"):
            return httpx.Response(201, json={"sha": "newcommitsha456"})
        if path.endswith("/git/refs"):
            return httpx.Response(201, json={"ref": "refs/heads/fix/test"})
        if path.endswith("/pulls"):
            return httpx.Response(
                201,
                json={"html_url": "https://github.com/pawan/demo/pull/7", "number": 7},
            )
        return httpx.Response(404)

    async with httpx.AsyncClient(transport=httpx.MockTransport(gh_handler)) as gh_http:
        gh = GitHubService(http_client=gh_http, pat_token=pat_secret)
        tok = await gh.get_installation_token(0, write_access=True)
        assert tok == pat_secret
        sha = await gh.push_branch(
            "pawan/demo",
            "fix/test",
            "fix: demo",
            tok,
            changed_files={"hello.py": b"print('hi')\n"},
        )
        assert sha == "newcommitsha456"
        pr = await gh.create_pull_request(
            "pawan/demo", "main", "fix/test", "fix: demo", "body", tok
        )
        assert pr == {
            "pr_url": "https://github.com/pawan/demo/pull/7",
            "pr_number": 7,
        }

        # Empty changes with a real token must fail cleanly rather than skipping push
        with pytest.raises(ValidationError):
            await gh.push_branch(
                "pawan/demo",
                "fix/empty",
                "fix: empty",
                tok,
                changed_files={},
                deleted_files=[],
            )


@pytest.mark.asyncio
async def test_reasoning_think_json_and_duplicate_read_guard():
    """Verify <think> JSON stripping, duplicate read nudging, and empty-diff guard."""
    from app.infrastructure.llm.client import extract_json_object

    raw_reasoning_reply = (
        "<think>\n"
        "Need to check import { Navbar } from './Navbar'; const x = { a: 1 };\n"
        "</think>\n"
        '{"action": "read_file", "path": "frontend/src/components/layout/ Navbar.tsx"}'
    )
    parsed = extract_json_object(raw_reasoning_reply)
    assert parsed == {
        "action": "read_file",
        "path": "frontend/src/components/layout/ Navbar.tsx",
    }

    provider = MockSandboxProvider()
    org_id = uuid.uuid4()
    task_id = uuid.uuid4()
    session = await provider.create_sandbox(org_id, task_id)
    try:
        await session.write_file(
            "frontend/src/components/layout/Navbar.tsx",
            "export function Navbar() { return null; }\n",
        )
        workspace = SandboxWorkspace(session, task_id)
        prompts_seen: list[list[dict[str, str]]] = []
        turn = 0

        def handler(request: httpx.Request) -> httpx.Response:
            nonlocal turn
            turn += 1
            body = json.loads(request.content.decode("utf-8"))
            prompts_seen.append(body["messages"])
            if turn <= 2:
                reply = json.dumps(
                    {
                        "action": "read_file",
                        "path": "frontend/src/components/layout/ Navbar.tsx",
                    }
                )
            elif turn == 3:
                reply = json.dumps(
                    {
                        "action": "write_file",
                        "path": "frontend/src/components/layout/Navbar.tsx",
                        "content": "export function Navbar() { return <nav />; }\n",
                    }
                )
            else:
                reply = json.dumps({"action": "finish", "summary": "Updated Navbar"})
            return httpx.Response(
                200,
                json={
                    "model": "nvidia/nemotron-3-nano-omni-30b-a3b-reasoning:free",
                    "choices": [{"message": {"content": reply}}],
                    "usage": {"prompt_tokens": 50, "completion_tokens": 20, "cost": 0},
                },
            )

        async with httpx.AsyncClient(
            transport=httpx.MockTransport(handler)
        ) as http_client:
            llm_client = LLMChatClient(http_client=http_client)
            forge = ForgeCoderAgent(
                api_key="sk-or-v1-real",
                model="nvidia/nemotron-3-nano-omni-30b-a3b-reasoning:free",
                provider="openrouter",
                llm_client=llm_client,
            )
            res = await forge.run_cycle(
                {"title": "Update Navbar", "description": "Edit navbar"},
                None,
                workspace,
            )
            assert res.completed is True
            assert res.is_free_model is True
            # Turn 2 duplicate read was intercepted with an explicit edit nudge
            assert "already read" in prompts_seen[2][-1]["content"].lower()

            reviewer = ReviewerCriticAgent(
                api_key="sk-or-v1-real",
                model="nvidia/nemotron-3-nano-omni-30b-a3b-reasoning:free",
                provider="openrouter",
                llm_client=llm_client,
            )
            empty_review = await reviewer.evaluate(
                {"title": "Empty diff test", "description": "No edits"},
                "",
                "",
            )
            assert empty_review.verdict == "changes_requested"
            assert empty_review.blocking_count == 1
    finally:
        await session.terminate()
