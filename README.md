# agentsOnAir

**Self-hosted AI agents that fix GitHub issues and review pull requests, inside isolated sandboxes you can watch live.**

agentsOnAir gives a software team two AI teammates. The **autonomous engineer** takes a task (from the console or a GitHub issue), works on the code inside a sealed sandbox, runs your tests, has an independent AI reviewer check the result, and opens a verified pull request. The **pull request reviewer** reads every new PR with the surrounding code for context, posts line-level findings on GitHub, and learns from what your team accepts or dismisses.

Everything runs on your own infrastructure with your own model keys. It never pushes to protected branches, it stops at your budget and time limits, and every action lands in an append-only audit log.

## Demo

[![agentsOnAir demo, sped up 12x: sign-up, a live agent task, a PR review, analytics, and the mobile layout](docs/demo/preview.gif)](docs/demo/agentsonair-demo.mp4)

**[Watch the full 4-minute demo with captions](docs/demo/agentsonair-demo.mp4)** ([caption file](docs/demo/agentsonair-demo.vtt)). It's recorded on a fresh local install against the real [`agentsonair-demo`](https://github.com/pawanannepu/agentsonair-demo) repository with Amazon Ergo on OpenRouter. It covers sign-up, connecting a repository, model keys and guardrails, a live task fixing issue #2 (edit, `npm test`, independent review), a custom review rule, a PR review with accept and dismiss, learned preferences, analytics, invitations, and the mobile layout. The demo's GitHub token was read-only, so the last step (pushing the branch and posting comments) is shown as blocked; with a token that has `Contents` and `Pull requests` write access, the agent opens the PR.

## Features

- **Issue to verified pull request**: a build-and-review loop runs in a fresh Docker container or E2B microVM, retries on review findings, and opens a PR on a new branch.
- **Live task inspector**: stream the sandbox terminal, step through the workflow graph, steer the agent mid-run, and answer its clarifying questions.
- **Full-context PR reviews**: findings ranked `critical` to `info`, with suggested patches, posted as inline GitHub comments.
- **Learns your team's taste**: accepting or dismissing findings (in the console or by replying on GitHub) dampens, then suppresses, patterns you don't want.
- **Guardrails you control**: protected-branch locks, per-task and monthly spend caps, timeouts, network egress modes, and admin approval for risky commands.
- **Bring your own models**: OpenAI, Anthropic, or OpenRouter keys per organization, encrypted at rest, with live model selection.
- **Multi-organization workspaces**: self-hosted sign-in (email/password, optional GitHub/Google), invitations, and admin/member roles.
- **Analytics**: review turnaround, task duration, finding acceptance rate, and daily AI spend.

## Quick start

> Requires Docker, Node.js 20.9+, pnpm 10, Python 3.12+, and [uv](https://docs.astral.sh/uv/).

```bash
git clone https://github.com/pawanannepu/agentsOnAir.git
cd agentsOnAir

# 1. Environment files (the defaults work for local use)
cp .env.example apps/agent/.env
cp .env.example apps/web/.env.local

# 2. PostgreSQL 16 and Redis 7
docker compose up -d

# 3. Dependencies and database schema
pnpm install
uv sync --directory apps/agent
(cd apps/agent && uv run alembic upgrade head)

# 4. Web console (:3000) and agent API (:8000)
pnpm dev
```

In a second terminal, start the background worker that runs tasks and reviews:

```bash
cd apps/agent && uv run arq app.infrastructure.queue.worker.WorkerSettings
```

Open <http://localhost:3000>, click **Get started**, and create your account and first organization. Then add a model key in **Settings → AI Model Providers** and connect a repository in **Repositories**.

## Full setup guide

### 1. Prerequisites

| Tool | Version | Used for |
|---|---|---|
| Docker | any recent | PostgreSQL, Redis, and the default task sandbox |
| Node.js | 20.9+ | Next.js web console |
| pnpm | 10 (`pnpm@10.28.2`) | JavaScript workspaces and Turborepo |
| Python | 3.12+ | FastAPI agent engine |
| uv | any recent | Python dependencies and commands |

### 2. Configure environment

Both apps read the same variables. Copy [`.env.example`](.env.example) to each:

```bash
cp .env.example apps/agent/.env      # read by the agent API and worker
cp .env.example apps/web/.env.local  # read by the web console
```

`AUTH_SECRET` must be identical in both files. The defaults are fine on your own machine; change these before exposing the app to anyone else:

| Variable | Default | What to set |
|---|---|---|
| `AUTH_SECRET` | `dev-insecure-…` | A long random string (`openssl rand -base64 48`). |
| `AUTH_JWT_PRIVATE_KEY` / `AUTH_JWT_PUBLIC_KEY` | empty | Ed25519 keys for production; the commands are in `.env.example`. |
| `CREDENTIALS_ENCRYPTION_KEY` | dev key | A base64 32-byte key (`openssl rand -base64 32`); encrypts saved API keys and tokens. |
| `AUTH_ALLOW_SIGNUP` | `true` | `false` to make the server invite-only. |
| `ENVIRONMENT` | `development` | `production` makes the agent refuse to start while `AUTH_SECRET`, `CREDENTIALS_ENCRYPTION_KEY`, or `GITHUB_WEBHOOK_SECRET` still have their defaults. |
| `APP_BASE_URL` | `http://localhost:3000` | Your public URL; used in invitation and reset links. |
| `ALLOWED_ORIGINS` | localhost:3000 | JSON list of web origins allowed to call the API, e.g. `["https://aoa.example.com"]`. |

Optional integrations:

| Variable(s) | Enables |
|---|---|
| `ANTHROPIC_API_KEY`, `OPENAI_API_KEY`, `OPENROUTER_API_KEY` | Server-wide model keys. Organizations can also add their own in Settings. |
| `GITHUB_TOKEN`, `GITHUB_TOKEN_ORG_IDS` | A server-wide token for cloning private repos, pushing branches, and opening PRs. It's used only by the organizations listed in `GITHUB_TOKEN_ORG_IDS` (a JSON list of organization ids; `["*"]` means all, and needs `AUTH_ALLOW_SIGNUP=false`). Other organizations add their own token in **Settings → GitHub Access**. |
| `GITHUB_APP_ID`, `GITHUB_APP_PRIVATE_KEY`, `GITHUB_WEBHOOK_SECRET` | The GitHub App, so issues, labels, comments, and PRs trigger work automatically. Point its webhook at `<agent-url>/api/v1/webhooks/github`. |
| `SANDBOX_PROVIDER`, `E2B_API_KEY` | `docker` (default) or `e2b` for Firecracker microVMs. Selectable per organization in Settings. |
| `SANDBOX_DOCKER_ALLOW_NETWORK` | Network access for install commands and `unrestricted` egress in Docker sandboxes. If unset, it's on only when `AUTH_ALLOW_SIGNUP=false`, because a networked container can reach the host. Use E2B for untrusted users. |
| `SANDBOX_DOCKER_IMAGE_ALLOWLIST`, `REMOTE_SANDBOX_PRIVATE_HOST_ALLOWLIST` | The Docker images organizations may choose, and the on-prem remote sandbox hosts allowed to use private addresses. |
| `GITHUB_OAUTH_*`, `GOOGLE_OAUTH_*` | "Continue with GitHub / Google" sign-in buttons. |
| `SMTP_*` | Real emails. Without SMTP, verification, reset, and invitation links are printed in the agent logs. |

### 3. Start PostgreSQL and Redis

```bash
docker compose up -d
docker compose ps   # agentsonair-postgres and agentsonair-redis should be "healthy"
```

Any PostgreSQL 16 database works; point `DATABASE_URL` at it instead. Keep the database close to the agent API, since every request makes at least one query.

### 4. Install dependencies and migrate

```bash
pnpm install
uv sync --directory apps/agent
cd apps/agent && uv run alembic upgrade head && cd ../..
```

Re-run the migration command after pulling new changes.

### 5. Run the services

agentsOnAir has three processes:

| Process | Command | Address |
|---|---|---|
| Web console + agent API | `pnpm dev` (from the repo root) | <http://localhost:3000>, <http://localhost:8000> |
| Background worker | `cd apps/agent && uv run arq app.infrastructure.queue.worker.WorkerSettings` | — |

To run the two apps in separate terminals instead:

```bash
pnpm --filter web dev                                         # web console on :3000
cd apps/agent && uv run uvicorn app.main:app --reload --port 8000   # agent API on :8000
```

The worker executes queued tasks and PR reviews, and runs the watchdog that expires unanswered approvals and questions. Without it, tasks stay **Queued**.

### 6. Check it is running

```bash
curl http://localhost:3000/api/health      # {"status":"ok"}
curl http://localhost:8000/api/v1/health   # {"status":"healthy","service":"agent-engine",...}
```

Interactive API docs are at <http://localhost:8000/api/v1/docs>.

### 7. First run

1. Open <http://localhost:3000> and click **Get started** to create your account. The first organization you create makes you its admin.
2. **Settings → AI Model Providers**: add an OpenAI, Anthropic, or OpenRouter key and pick the active model.
3. **Settings → GitHub Access**: add a GitHub personal access token (`repo` scope) so the agent can push branches and open PRs. Public repositories can be cloned without one.
4. **Repositories → Connect Repository**: enter `owner/name`.
5. **Tasks → New Task**: describe a fix, and watch it run in the live inspector.
6. **Reviews → Run PR Review**: review any open pull request on a connected repository.

For a walkthrough of every screen, see the [user guide](GUIDE.md).

### Production build

```bash
pnpm build
pnpm --filter web start                                      # serves the built console on :3000
cd apps/agent && uv run uvicorn app.main:app --host 0.0.0.0 --port 8000
cd apps/agent && uv run arq app.infrastructure.queue.worker.WorkerSettings
```

The Docker sandbox needs a Docker daemon on the machine running the worker.

## Using it from GitHub

With the GitHub App installed on a repository:

| You do | agentsOnAir does |
|---|---|
| Open an issue, add the `agentsonair` label, or comment `@agentsonair` | Starts a task and opens a PR from `agentsonair/task-<id>-issue-<n>` |
| Open or push to a pull request | Runs a full-context review |
| Comment `@agentsonair review` on a PR | Runs a review on demand |
| Reply `accept` / `dismiss: <reason>` to a finding, or resolve its thread | Records feedback that shapes future reviews |

## How it works

```
apps/web    Next.js 16 console ──────▶ apps/agent  FastAPI API ──▶ PostgreSQL 16
            (sign-in, live views)  ◀── SSE ──┘         │
                                                       ▼  ARQ jobs via Redis 7
                                              Worker: LangGraph loop
                                              sandbox ▶ build ▶ test ▶ review ▶ PR
                                              (Docker container or E2B microVM)
```

- The **web console** (`apps/web`) handles sign-in and renders the UI. It talks to the agent API with short-lived JWTs and streams live logs over Server-Sent Events.
- The **agent API** (`apps/agent`) owns the database, auth, organizations, guardrails, and the GitHub webhook.
- The **worker** runs the LangGraph build-and-review loop and PR reviews, publishing logs to Redis for live streaming.

Design decisions and specs are in [`docs/specs/`](docs/specs/).

## Development

```bash
pnpm test                  # Vitest (web) and pytest (agent)
pnpm typecheck && pnpm lint
pnpm format:check
```

> **Run the agent tests against a local, disposable database.** They read `DATABASE_URL` and write test fixtures to it. For example:
> `DATABASE_URL=postgresql://postgres:postgrespassword@localhost:5432/agentsonair pnpm --filter agent test`

Pre-commit hooks (Husky) run lint, format checks, and typechecks.

## Troubleshooting

| Symptom | Fix |
|---|---|
| Tasks stay **Queued** | Start the ARQ worker; check Redis is up (`docker compose ps`). |
| "Unable to reach agent engine" | The agent API isn't running on `NEXT_PUBLIC_AGENT_API_URL`, or its `ALLOWED_ORIGINS` doesn't include the console's URL. |
| Signed out after restarting | `AUTH_SECRET` differs between `apps/agent/.env` and `apps/web/.env.local`. |
| No reset, verification, or invite email | SMTP isn't configured; copy the link from the agent logs. |
| Task fails at checkout or PR | Add a GitHub token with `repo` scope in **Settings → GitHub Access**, or list the organization in `GITHUB_TOKEN_ORG_IDS` to use the server's token. |
| `npm install` fails with network errors in a Docker sandbox | Docker sandboxes run install commands offline unless `SANDBOX_DOCKER_ALLOW_NETWORK=true` (or `AUTH_ALLOW_SIGNUP=false`). |

More answers are in the [user guide's FAQ](GUIDE.md#9-troubleshooting--frequently-asked-questions).

## Contributing

Issues and pull requests are welcome. Before opening a PR, run `pnpm test`, `pnpm typecheck`, and `pnpm lint`, and add tests for behavior you change.

## License

[MIT](LICENSE) © 2026 Pawan
