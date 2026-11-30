# agentsOnAir — Complete End-User Guide

Welcome to **agentsOnAir**! This guide is written in plain, everyday English so **anyone**—whether you are a non-technical team lead, a product manager, a code reviewer, an organization admin, or a developer—can understand and use the application from start to finish.

---

## Table of Contents

1. [What Is agentsOnAir? (In Simple Words)](#1-what-is-agentsonair-in-simple-words)
2. [Quick Glossary (Everyday Meanings)](#2-quick-glossary-everyday-meanings)
3. [Find Your Path: How Different Users Use This App](#3-find-your-path-how-different-users-use-this-app)
4. [Getting Started: Signing In & Navigating the Console](#4-getting-started-signing-in--navigating-the-console)
5. [Complete Walkthrough of Every Screen in the Web Console](#5-complete-walkthrough-of-every-screen-in-the-web-console)
   - [5.1 Mission Control Home (`/`)](#51-mission-control-home-)
   - [5.2 Agent Tasks List (`/tasks`)](#52-agent-tasks-list-tasks)
   - [5.3 Live Task Inspector (`/tasks/[id]`)](#53-live-task-inspector-tasksid)
   - [5.4 Pull Request Reviews (`/reviews`)](#54-pull-request-reviews-reviews)
   - [5.5 Quality & Turnaround Analytics (`/analytics`)](#55-quality--turnaround-analytics-analytics)
   - [5.6 Connected Repositories (`/repositories`)](#56-connected-repositories-repositories)
   - [5.7 Workspace Settings (`/settings` — Admins Only)](#57-workspace-settings-settings--admins-only)
6. [Using agentsOnAir Directly Inside GitHub (No Console Needed)](#6-using-agentsonair-directly-inside-github-no-console-needed)
7. [How Smart Learning & Safety Guardrails Work](#7-how-smart-learning--safety-guardrails-work)
8. [First-Time Local Setup: Starting the Application](#8-first-time-local-setup-starting-the-application)
9. [Troubleshooting & Frequently Asked Questions](#9-troubleshooting--frequently-asked-questions)

---

## 1. What Is agentsOnAir? (In Simple Words)

**agentsOnAir** is an autonomous AI teammate for software teams that use **GitHub**. Instead of manually fixing every routine bug or reading every line of a Pull Request alone, agentsOnAir gives you two AI helpers that work inside safe boundaries:

1. **The AI Builder ("Forge") + AI Critic ("Reviewer") Loop**
   - When a task starts (for example, from a GitHub Issue), agentsOnAir spins up a **brand-new, isolated virtual computer ("Sandbox")**.
   - Inside that sandbox, the AI Builder reads your project, writes the code changes, and runs your automated tests.
   - Next, an independent AI Reviewer checks the work for bugs, security risks, or violations of your team's rules.
   - If the AI Reviewer finds a blocking problem, the AI Builder fixes it and re-runs the tests—repeating up to your allowed number of cycles.
   - Once all blocking checks pass, agentsOnAir creates a new branch and opens a **verified Pull Request (PR)** on GitHub for humans to review and merge. It **never** pushes directly to your protected main branches.

2. **The Full-Context Pull Request Reviewer**
   - When a human or teammate opens or updates a Pull Request on GitHub (or asks `@agentsonair review`), the AI Reviewer inspects both the changed lines **and** the surrounding codebase symbols.
   - It posts clear comments directly on the changed lines in GitHub—often with one-click suggested code fixes—and ranks every finding by severity (`Critical`, `Major`, `Minor`, `Info`).
   - Best of all, it **learns from your team**: when you accept or dismiss its comments, it remembers your team's preferences for future reviews.

---

## 2. Quick Glossary (Everyday Meanings)

You will see a few technical words in the screens. Here is what they mean in plain English:

| Term | Plain-English Meaning |
|---|---|
| **Organization** | Your team or company workspace. Every project, task, spending cap, and log is kept strictly separate per organization. |
| **Repository (Repo)** | A software project folder hosted on GitHub (for example, `acme/web-platform`). |
| **Branch** | A separate working copy of the code inside a repository. `main` or `master` is usually the live, protected version. |
| **Pull Request (PR)** | A proposal on GitHub asking to merge new changes from a working branch into the main branch after review. |
| **Sandbox (E2B / Docker)** | A temporary, sealed-off mini-computer where the AI runs code and tests safely so it cannot harm your real computer or servers. |
| **Task** | One piece of coding work assigned to the AI (for example, fixing a bug from a GitHub issue). |
| **Finding** | One specific issue, bug, security warning, or style suggestion spotted by the AI Reviewer. |
| **Guardrail** | A safety rule—such as a spending limit, time limit, protected branch lock, or a pause requiring human approval. |
| **Path Glob** | A file-matching pattern (like `**/*` for all files, or `src/auth/**` for everything inside an auth folder). |
| **Learned Preference** | A pattern the AI automatically remembers after your team repeatedly accepts or dismisses similar review comments. |

---

## 3. Find Your Path: How Different Users Use This App

| If your role is… | What you will mostly do | Where to go |
|---|---|---|
| **Manager / Product Owner / Non-Technical Lead** | Watch task progress, answer simple clarifying questions from the AI, track turnaround speed and AI spending, and check if tasks succeeded or failed. | [Live Task Inspector](#53-live-task-inspector-tasksid), [Analytics](#55-quality--turnaround-analytics-analytics) |
| **Team Member / Code Reviewer** | Inspect AI Pull Request reviews, click **Accept** or **Dismiss** on findings so the AI learns your style, and steer running tasks. | [Pull Request Reviews](#54-pull-request-reviews-reviews), [Using GitHub Directly](#6-using-agentsonair-directly-inside-github-no-console-needed) |
| **Organization Admin (`org:admin`)** | Set spending caps and timeouts, approve or reject risky AI actions, lock down network access, write team-wide review rules, and attach example PRs. | [Workspace Settings](#57-workspace-settings-settings--admins-only), [Repositories](#56-connected-repositories-repositories), [Approval Gates](#approving-or-rejecting-risky-actions-admins-only) |
| **Developer in GitHub** | Trigger AI tasks with GitHub Issues or `@agentsonair`, request reviews with `@agentsonair review`, and reply to comments in GitHub. | [Using GitHub Directly](#6-using-agentsonair-directly-inside-github-no-console-needed) |

---

## 4. Getting Started: Signing In & Navigating the Console

### Signing In & Picking Your Organization

1. Open the web console in your browser (locally, this is `http://localhost:3000`).
2. If authentication (Clerk) is enabled:
   - You are taken to the **Sign In** page (`/sign-in`). If you are new, click **Sign up** (`/sign-up`) to create an account.
   - After signing in, if you have not selected a team yet, you are guided to **Select or create an organization** (`/onboarding/organization`).
   - Pick an existing organization you were invited to, or create a new one, and you will land inside the console.
3. **Note on Local Preview Mode**:
   - If the app is running locally with placeholder authentication keys (`pk_test_placeholder` / `sk_test_placeholder`), sign-in is automatically bypassed in development mode and the sidebar shows **Local Workspace** with built-in preview data on the Home and Tasks list pages. To use real multi-user accounts, live organization switching, and persistent backend data, real Clerk keys must be configured.

### Understanding Your Role (`Member` vs `Admin`)

Your organization uses two roles:
- **Standard Member**: Can view tasks, watch live runs, steer agents, answer clarification questions, view repositories/rules, inspect PR reviews, accept/dismiss review findings, and view analytics.
- **Organization Admin (`org:admin`)**: Can do everything a Member can do, **plus** open Workspace Settings (`/settings`), change guardrails/budgets/sandbox settings, approve or reject risky actions, manage org/repo review rules, attach example PRs, and override learned preferences.

> If you try to open `/settings` as a non-admin, you will see an **Admin Access Required** message explaining that an `org:admin` must grant you admin permissions in Clerk or you can switch organizations.

### Navigating the Console Layout

Every page inside the console shares the same layout:

- **Left Sidebar**:
  - **Organization Switcher** (top): Switch between organizations or create a new one without losing your place.
  - **Navigation Links**:
    - **Tasks** (`/tasks`) — Active and past autonomous coding tasks (shows a pulsing green badge when tasks are actively running).
    - **Reviews** (`/reviews`) — Automated Pull Request code reviews and findings.
    - **Analytics** (`/analytics`) — Speed, quality, rule hits, and AI spending charts.
    - **Repositories** (`/repositories`) — Connected GitHub repositories and per-repo settings.
    - **Settings** (`/settings`) — Organization-wide runtime, budget, guardrail, and review guidelines (`org:admin` only).
  - **Engine Status Card** (bottom-left): Shows whether the agent engine is online and ready for E2B/Docker sandboxes.
  - **User Profile & Collapse Toggle** (very bottom): Manage your user profile/sign-out, or click the `<` / `>` arrow button to collapse the sidebar into icon-only mode.
- **Top Header Bar**:
  - **Breadcrumbs** (left): Shows where you are (e.g., `Console > Tasks > 018f6c38`) so you can click back easily.
  - **Quick Search (`⌘K` on Mac / `Ctrl+K` on Windows & Linux)**: Opens the **Command Palette** anywhere in the app! From here you can type to jump to any page (`All Tasks`, `Pull Request Reviews`, `Quality & Turnaround Analytics`, `Connected Repositories`, `Workspace Settings`) or jump straight to your **Recent Tasks**.
  - **Connection Pill** (right): Shows `FastAPI Online` when connected, or a pulsing green `Live SSE` indicator when actively streaming a live task.

---

## 5. Complete Walkthrough of Every Screen in the Web Console

### 5.1 Mission Control Home (`/`)

The Home page gives a quick overview of platform health and recent activity:
- **Top Action Buttons**: Quick shortcuts to **Manage Repos** (`/repositories`) and **New Task** (`/tasks`).
- **Four Summary Cards**: Active Agent Tasks, Awaiting Review, Verified Pull Requests, and Connected Repos.
- **Recent Execution Tasks**: Click any task row to open its full live inspector (`/tasks/[id]`).
- **Platform Infrastructure**: Displays the active sandbox runtime (E2B Firecracker microVM with Docker fallback, 10-minute default cap) and engine services (FastAPI on port `8000`, PostgreSQL 16, Redis 7).

> **Good to know:** In the current version of the web console, the Home dashboard and Tasks list display sample overview items when not connected to a live task feed. You can always open any real task directly via its URL (`/tasks/<task-id>`) or via the `⌘K` / `Ctrl+K` Recent Tasks menu.

---

### 5.2 Agent Tasks List (`/tasks`)

This screen lets you browse and filter autonomous coding tasks:
- **Status Filter Tabs**:
  - `All` — Shows every task.
  - `Running` — Tasks actively executing inside a sandbox.
  - `Needs Review` — Tasks waiting on human approval or input.
  - `Succeeded` — Tasks that finished cleanly.
  - `Failed` — Tasks that stopped due to an error, timeout, or rejection.
- **Search Box**: Type any keyword to filter immediately by **task title**, **repository name**, or **branch name**.
- **Opening a Task**: Click any task title row to open the **Live Task Inspector** (`/tasks/[id]`).

> **How real tasks are created today:** While the **New Task** button is visible in the UI header as a future placeholder, real autonomous tasks are currently started automatically through **GitHub** (see [Section 6](#6-using-agentsonair-directly-inside-github-no-console-needed)) or via the backend API (`POST /api/v1/tasks`).

---

### 5.3 Live Task Inspector (`/tasks/[id]`)

This is the heart of the console where you watch an AI agent work in real time and collaborate with it.

#### A. Understanding Task Status Badges (Top-Left)
- **`Running`** (pulsing green): The AI is actively working in its sandbox.
- **`Awaiting Clarification`** (amber): The AI paused because it needs an answer from you before continuing.
- **`Awaiting Approval`** (rose/red): The AI wants to perform a risky action and is waiting for an **Organization Admin (`org:admin`)** to approve or reject it.
- **`Completed`** (green): Work finished and verified.
- **`Failed`** (red): The task hit an error, was rejected, expired, or exceeded its time/cost cap.
- **`Cancelled`** (gray): Someone clicked **Abort Task**.

#### B. Left Column: Info, Cost Meter, and Steps
1. **Task Metadata Card**: Shows the connected **Repository**, working **Branch**, **Sandbox** ID, **Elapsed** time, and **Agent Model** (default `claude-sonnet-4`).
2. **Budget & Usage Meter Card**:
   - Shows exact dollars spent so far vs. the task cap (for example, `$0.12 / $5.00`) and total tokens used.
   - The progress bar turns amber at 70% and red at 90%.
   - If a task halts due to a budget limit, timeout, or failure, a **Halted** notice appears along with a **View Preserved Partial Diff** toggle so you can still inspect and rescue the code changes the AI made before stopping.
3. **LangGraph Node Steps Timeline**:
   - Shows every stage of the workflow: `sandbox_allocate` → `repo_checkout` → `agent_execute` → `code_review` → `github_pr_open`.
   - Use the **All / Setup / Loop** tabs to filter between environment setup steps and the AI coding/review loop.
   - Icons show what is done (`✓`), running (`●`), failed (`✕`), or waiting (`○`).

#### C. Right Column: Live Sandbox Terminal
- Shows color-coded live output as the AI installs packages, edits files, and runs tests (with up to 10,000 buffered lines).
- **Search Logs**: Type in the **Search logs...** box in the terminal header to filter lines instantly (case-insensitive).
- **Copy**: Click **Copy** to copy clean, plain-text logs (without color codes) to your clipboard.
- **Auto-Scroll Lock**: Normally, the terminal stays locked to the bottom as new lines arrive. If you scroll up to read older output, auto-scroll pauses and a floating **Scroll to bottom (+N unread)** button appears so you can jump back to live output anytime.
- *Backup Polling*: If your network blocks live SSE streaming, the page automatically falls back to polling the transcript every 3 seconds so you still see progress.

#### D. Collaborating with the Agent Mid-Task

1. **Steer a Running Agent (Give Guidance)**
   - At the bottom-right under the terminal, type an instruction into the guidance bar (for example: *"Use uv instead of pip"* or *"Focus on fixing the login validation first"*) and click **Steer Agent**.
   - Your message is logged in the audit trail and delivered into the agent's live run. (Disabled once a task is `Completed` or `Cancelled`.)

2. **Answer an Agent Clarification Question**
   - When the AI asks a question, an amber **Clarification Requested by Agent** banner appears near the top.
   - If the AI provided quick-pick buttons (for example, `PostgreSQL` / `SQLite`), click one—or type your own answer in the text box—and click **Submit**.
   - The agent wakes up immediately and resumes from its saved checkpoint.
   - *Watch the clock*: Unanswered questions expire after the interruption timeout (default **15 minutes** / 900 seconds), after which the watchdog marks the task failed with `interruption_timeout`.

3. **Approving or Rejecting Risky Actions (Admins Only)**
   - If the AI tries a protected or risky action, a red **Guardrail Approval Required** card appears showing:
     - The **Risk Category** badge (e.g., `destructive_shell`, `sensitive_path_edit`, `large_diff`, `external_network`, `force_git_op`).
     - A plain summary of what the agent wants to do and the exact command/file payload.
   - **If you are an `org:admin`**:
     1. Optionally type an **audit note** explaining your decision.
     2. Click **Approve Action** (green) to let the agent continue, **or** click **Reject Action** (red) to immediately stop the task and terminate the sandbox.
   - **If you are a regular Member**: You will see a notice letting you know an `org:admin` must make this decision.
   - *Watch the clock*: Pending approvals also expire if left unanswered past the approval timeout (default **15 minutes**), failing with `approval_expired`.

4. **Aborting a Task**
   - Need to stop a task immediately? Click **Abort Task** in the top-right corner of the task page. This stops execution, shuts down the sandbox, and records the cancellation in the audit log.

---

### 5.4 Pull Request Reviews (`/reviews`)

The **Pull Request Reviews** screen lets your whole team inspect every automated code review and train the AI reviewer.

1. **Filter & Refresh**:
   - Use the **Repository dropdown** (top-right) to view all repositories or pick a single repository.
   - Click **Refresh** to check for newly completed reviews.
2. **Browse Reviews (Left Panel)**:
   - Each card shows the repository name, PR number (`PR #42`), verdict badge (`approved`, `changes_requested`, or status), PR title, author, number of findings, and review time.
   - Use **Previous / Next** at the bottom if you have more than 20 reviews.
3. **Inspect Findings (Right Panel)**:
   - Shows PR header details: author, AI model used (e.g., `claude-3-5-sonnet`), and context tokens analyzed.
   - Each **Finding Card** shows:
     - **Severity** (`critical`, `major`, `minor`, `info`)
     - **Category** (`security`, `bug`, `performance`, `architecture`, `style`)
     - **File & Line Number** (e.g., `app/auth.py:42`)
     - **Feedback Status** (`Open`, `accepted`, or `dismissed`)
     - **Title, Explanation, and Suggested Code Patch** (if available)
4. **Accept or Dismiss Findings (Teaching the AI)**:
   - Click **Accept** if the AI made a good catch. This resets any dismissal streak for that pattern and marks the finding resolved.
   - Click **Dismiss** if the comment is wrong or unwanted for your codebase. A small form opens where you can:
     1. Type an **Optional reason** (for example, *"Intentional helper convention in this service"*).
     2. Check **Remember team preference across future reviews** if you want the AI to keep this instruction in mind going forward.
     3. Click **Confirm Dismiss**.

---

### 5.5 Quality & Turnaround Analytics (`/analytics`)

This dashboard helps team leads, managers, and admins measure how fast and effective the AI is—and how much it costs.

- **Controls (Top-Right)**:
  - Switch timeframe between **`7d`**, **`30d`**, or **`90d`**.
  - Filter by **All Repositories** or a single repository.
  - Click **Refresh** to recalculate metrics.
- **Four Key Metrics (KPI Cards)**:
  1. **PR Review Turnaround**: Median (`p50`) and slow-tail (`p95`) duration for PR reviews, plus total reviews.
  2. **Autonomous Task Active**: Median (`p50`) and `p95` active execution duration for coding tasks, plus total runs.
  3. **Finding Acceptance Rate**: Percentage of reviewed findings your team clicked **Accept** on vs. **Dismiss**.
  4. **Total AI Spend**: Combined cost across the selected window, split between **Reviews** and **Agents**.
- **Charts & Breakdowns**:
  - **Daily AI Spend**: Stacked UTC daily bar chart comparing PR Review spend (green) vs. Forge + Reviewer agent spend (blue). Hover over any bar for exact dollar amounts.
  - **Daily p50 Turnaround Trend**: Line chart showing daily median speed for PR reviews vs. tasks.
  - **Findings by Severity & Category**: Horizontal bars showing how many findings fell into `critical`/`major`/`minor`/`info` and `security`/`bug`/`performance`/`architecture`/`style`.
  - **Top Custom Rules**: Table of your most frequently triggered custom rules, showing total **Hits** and **Accepted / Dismissed** counts so you can spot noisy rules and refine them.

---

### 5.6 Connected Repositories (`/repositories`)

This screen displays all GitHub repositories connected to your organization:
- Each card shows the repository name, **Private** or **Public** badge, **Default Branch** (e.g., `main`), **Active Tasks**, and either **Task Cost Cap** or **Last Sync**.
- Click **GitHub** on any card to open that repository on GitHub in a new tab.
- Click **Guardrails** on any card to open the **4-Tab Repository Configuration Drawer**:

> **Note on Permissions:** Anyone in the organization can open this drawer to read the settings, but only an **`org:admin`** can edit or save changes.

#### Tab 1: Guardrails (Per-Repo Overrides)
Override your organization defaults for just this repository (leave any field blank or choose **Inherit org default** to follow org-wide settings):
- **Protected Branches Override**: Comma-separated branch patterns (e.g., `main, production, release/*`).
- **Max Task Cost (Cents)**: Spending limit per task run (e.g., `500` = `$5.00`).
- **Timeout (Minutes)**: Active execution limit (`1` to `60`).
- **Max Review Cycles**: How many times Forge can retry fixes (`1` to `10`).
- **Large Diff Threshold (Lines)**: Number of added + removed lines that triggers a human approval pause.
- **Network Egress Mode**: `Off After Install`, `Allowlist`, or `Unrestricted`.
- Click **Clear Overrides** to revert all fields to org defaults, or **Save Overrides** to apply. An **Effective Merged Policy** summary box shows the final combined rules.

#### Tab 2: Rules & Overrides
Manage code review guidelines for this specific repository (**up to 25 active rules per repository**, counting both org defaults and repo rules):
- **Inherited Org Rules**: Toggle **Disable for repo** / **Enable for repo**, or click **Reset** if an org rule has been overridden.
- **Repository-Specific Rules**: Enable/disable or delete rules that only apply to this repository.
- **Add Repository Rule** (`org:admin`): Enter a **Title**, pick **Severity** (`Critical`, `Major`, `Minor`, `Info`), pick **Category** (`Security`, `Bug`, `Performance`, `Architecture`, `Style`), write the **Instruction**, and set **Path Globs** (default `**/*`, or comma-separated like `apps/web/**, *.ts`).

#### Tab 3: Example PRs (Curated Good & Bad Patterns)
Attach **up to 5 curated GitHub Pull Requests** as real-world examples for the AI Reviewer:
1. Enter a **PR number** (e.g., `42`) or full **GitHub PR URL**.
2. Choose **Good Pattern** (code you want the AI to emulate) or **Anti-Pattern (Bad)** (mistakes to catch).
3. Write a **Guidance note** explaining *why* this PR is a good or bad example.
4. Click **Attach PR**. agentsOnAir fetches and caches the PR metadata and diff summary. You can click the refresh icon anytime to re-sync a PR, or the trash icon to remove it.

#### Tab 4: Learned Preferences
View every pattern the AI has learned from your team's **Accept** and **Dismiss** feedback on this repository:
- Shows the `pattern_key`, current status (`active`, `dampened`, or `suppressed`), accept/dismiss counts, consecutive dismissal streak, and the learned instruction.
- **`org:admin` controls**: Click **Edit** on any preference to rewrite the instruction or manually change its status back to `Active`, `Dampened`, or `Suppressed`.

---

### 5.7 Workspace Settings (`/settings` — Admins Only)

Only **`org:admin`** users can view and edit `/settings`. Everything here sets the **default policy** for the entire organization (unless overridden on a specific repository).

1. **Monthly Organization Spend Meter**:
   - Live progress bar for the current UTC month showing dollars spent, total tokens used, and remaining budget out of your monthly cap.
2. **Sandbox Execution Provider**:
   - **Primary Execution Runtime**: Choose **E2B Firecracker microVM (Recommended)** for hardware-isolated cloud sandboxes, or **Local Docker Engine (Fallback)** for local container runs.
   - **Task Execution Timeout (Minutes)**: `1` to `60` minutes of active execution time (pauses while waiting for human approval or clarification do **not** count against this timer).
   - **Max Review Cycles**: `1` to `10` Forge + Reviewer fix cycles per task (default `3`).
3. **Budgets & Network Egress**:
   - **Max Task Cost (Cents)**: Default `500` (`$5.00` per task run).
   - **Max Monthly Org Cost (Cents)**: Default `10000` (`$100.00` monthly cap across all tasks and reviews).
   - **Large Diff Threshold (Lines)**: Default `500` changed lines before requiring human approval.
   - **Sandbox Network Egress Mode**:
     - `Off After Install (Recommended)`: Sandbox can install dependencies during setup, then all outbound network commands (`curl`, `wget`, `nc`, `ssh`, `scp`) are blocked during coding/testing.
     - `Domain Allowlist Only`: Only allows domains listed in **Allowed Egress Domains** (e.g., `registry.npmjs.org, *.pypi.org`).
     - `Unrestricted`: Allows outbound network access (risky network commands can still require approval).
4. **Guardrails & Tenant Isolation**:
   - **Protected Branch Patterns**: Comma-separated branch patterns (default `main, master, release/*`). Direct pushes to these branches are **strictly blocked** at both the sandbox git hook level and the host publish level.
   - **Require Human Approval For** (checkboxes):
     - **Destructive Shell Commands**: `rm -rf`, `mkfs`, `dd`, `chmod 777`, hard resets.
     - **External Network Tools**: `curl`, `wget`, `nc`, `ssh`, `scp`.
     - **Sensitive Path Edits**: `.github/workflows/**`, `.gitlab-ci.yml`, `**/.env*`, `**/auth/**`.
     - **Force Git Operations**: `git push --force`, `rebase`, `reset --hard`.
     - **Large Diff Threshold**: PR diffs exceeding your configured line limit.
   - **Always-Active Protections**: Shows status badges confirming **Protected Branch Guard** (`Enforced`) and **Database Trigger Immutability** (`Active` — audit logs cannot be edited or deleted).
   - Click **Save Changes** to apply.
5. **Organization Review Guidelines** (bottom card):
   - Add, enable/disable, or delete organization-wide code review rules that every repository automatically inherits.

---

## 6. Using agentsOnAir Directly Inside GitHub (No Console Needed)

Many developers prefer never leaving GitHub. Once the agentsOnAir GitHub App is installed and connected to your repositories, you can trigger tasks, reviews, and feedback straight from GitHub Issues and Pull Requests:

### Triggering an Autonomous Coding Task from a GitHub Issue
Any of these three actions on a tracked repository queues a task (as long as an active task is not already running for that issue):
1. **Open a new Issue** — Opening a GitHub issue automatically triggers a task using the issue title and body.
2. **Add the `agentsonair` label** — Applying a label named `agentsonair` to an existing issue starts a task.
3. **Mention `@agentsonair` in an Issue comment** — Posting a comment containing `@agentsonair` on an issue starts a task and appends your comment instructions to the issue description.

**What happens next:** agentsOnAir creates a dedicated branch named `agentsonair/task-<short-id>-issue-<number>`, writes and tests the code in a sandbox, runs its internal review cycles, and opens a Pull Request linking back to the task.

### Triggering a Code Review on a Pull Request
1. **Automatic Review**: Opening a PR or pushing new commits (`synchronize`) automatically queues a full-context review (unless `enabled` or `auto_review` is disabled in the repo's review settings, or the PR was opened by `agentsonair[bot]`).
2. **Manual On-Demand Review**: Comment `@agentsonair review` on any Pull Request to trigger a full-context review on demand. *(Note: Writing `@agentsonair` on a PR **without** the word `review` is ignored so it doesn't accidentally collide with issue workflows.)*

### Giving Feedback on AI Review Comments Directly in GitHub
Teammates with repository permissions (`OWNER`, `MEMBER`, or `COLLABORATOR`) can train the AI right inside GitHub PR threads:
- **Resolve a review thread** → Automatically records the AI finding as **Accepted**.
- **Unresolve a review thread** → Resets the finding back to **Open**.
- **Reply to an AI review comment starting with:**
  - `good catch` or `accept` (optionally followed by a note) → Marks the finding **Accepted**.
  - `dismiss`, `false positive`, or `ignore` (optionally followed by a reason, e.g., `dismiss: intentional legacy wrapper`) → Marks the finding **Dismissed** with your reason saved.

*(Replies from bots or external users without `OWNER`, `MEMBER`, or `COLLABORATOR` access are safely ignored.)*

---

## 7. How Smart Learning & Safety Guardrails Work

### How Feedback Learning Adapts Over Time
Whenever a team member accepts or dismisses a finding (in the `/reviews` console or on GitHub), agentsOnAir tracks a `pattern_key` for that rule/category/file pattern:
- **1st Dismissal**: Recorded (`status: active`), and your reason (if provided) is stored.
- **2nd Consecutive Dismissal**: Pattern automatically becomes **`dampened`**—future findings for this pattern are downgraded to `info` severity and prefixed with `[Advisory]` so they never block a PR.
- **3rd Consecutive Dismissal**: Pattern automatically becomes **`suppressed`**—the AI stops reporting that pattern altogether.
- **Any Accept**: Immediately resets `consecutive_dismissals` back to `0` and restores the pattern to **`active`**.
- **Security Guarantee**: Custom rules, team preferences, and example PRs are clearly isolated in prompts and **never** override core security vulnerability checks.

### How Budgets & Cost Controls Work
- Costs are tracked in **integer cents** (rounded up to at least 1 cent per non-zero AI call) using a built-in rate table for models such as `claude-sonnet-4`, `claude-3-7-sonnet`, `claude-3-5-sonnet`, `claude-3-5-haiku`, `claude-3-opus`, `gpt-4o`, `gpt-4o-mini`, and `o3-mini` (plus optional custom overrides).
- Before each Forge or Reviewer cycle, the system checks both your **per-task cap** and your **monthly organization cap**. If either is reached, execution halts safely and preserves any partial code diff for inspection.

---

## 8. First-Time Local Setup: Starting the Application

If you are running agentsOnAir on your own machine for the first time, follow these steps in order. *(If someone else already hosts it for your team, skip this section and just open the web URL they gave you!)*

### What You Need Installed
- **Docker Desktop** (for PostgreSQL 16, Redis 7, and optional local Docker sandboxes)
- **Node.js** + **pnpm** (`pnpm@10.28.2`)
- **Python 3.12+** + **uv** (Python package manager)

### Step 1: Set Up Environment Files
1. Copy `.env.example` into `apps/agent/.env` and `apps/web/.env.local` (or configure your environment variables):
   - **Database & Redis** (matches `docker-compose.yml` defaults):
     - `DATABASE_URL=postgresql://postgres:postgrespassword@localhost:5432/agentsonair`
     - `REDIS_URL=redis://localhost:6379/0`
   - **Web ↔ Agent connection**:
     - In `apps/agent/.env`: `AGENT_API_URL=http://localhost:8000`
     - In `apps/web/.env.local`: `NEXT_PUBLIC_AGENT_API_URL=http://localhost:8000`
   - **Clerk Authentication**:
     - Leave the placeholder keys (`pk_test_placeholder` / `sk_test_placeholder`) for quick local UI preview, **or** paste your real Clerk keys (`NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY`, `CLERK_SECRET_KEY`, `CLERK_ISSUER_URL`, `CLERK_WEBHOOK_SIGNING_SECRET`) for full login and live API access.
   - **AI & Sandbox Keys** (for real task/review execution):
     - `ANTHROPIC_API_KEY` (and/or `OPENAI_API_KEY`)
     - `SANDBOX_PROVIDER=docker` (or `e2b` with `E2B_API_KEY`)
     - `GITHUB_APP_ID`, `GITHUB_APP_PRIVATE_KEY`, `GITHUB_WEBHOOK_SECRET` (for live GitHub App sync & PRs)

### Step 2: Start PostgreSQL & Redis
From the project root folder, start the database and queue broker containers:

```bash
docker compose up -d
```

Wait a few seconds until both `agentsonair-postgres` (port `5432`) and `agentsonair-redis` (port `6379`) are healthy.

### Step 3: Install Dependencies & Run Database Migrations
From the project root folder:

```bash
pnpm install && uv sync --directory apps/agent
```

Then apply the database schema migrations inside `apps/agent`:

```bash
cd apps/agent && uv run alembic upgrade head && cd ../..
```

### Step 4: Start the Application Services
Start both the **Web Console** (`http://localhost:3000`) and the **Agent Engine API** (`http://localhost:8000`) from the project root:

```bash
pnpm dev
```

For full background task resumption and approval/clarification timeout watchdogs, also start the **ARQ Worker** in a second terminal:

```bash
cd apps/agent && uv run arq app.infrastructure.queue.worker.WorkerSettings
```

### Step 5: Verify Everything Is Running
- Open **`http://localhost:3000`** in your browser to use the Web Console.
- Check **`http://localhost:3000/api/health`** → should return `{"status":"ok"}`.
- Check **`http://localhost:8000/api/v1/health`** → should return `{"status":"healthy","service":"agent-engine","version":"0.1.0"}`.
- Interactive API docs (for developers/testing): **`http://localhost:8000/api/v1/docs`**.

---

## 9. Troubleshooting & Frequently Asked Questions

**1. I see "Admin Access Required" when I click Settings.**
- Only users with the `org:admin` role in Clerk can access `/settings` or modify guardrails, rules, and example PRs. Ask an admin in your organization to upgrade your role, or switch to an organization where you are an admin using the **Organization Switcher** in the left sidebar.

**2. A popup says "Active Organization Required" or "Organization Inactive or Removed" (`403`).**
- Your session is missing an active organization or the organization was removed/deactivated. Use the organization picker inside the popup to select or create an organization, then click **Reload session**.

**3. My task says "Halted: approval_expired" or "interruption_timeout".**
- The AI paused to ask for clarification or admin approval, and nobody responded before the watchdog timer ran out (default **15 minutes**). Check the **View Preserved Partial Diff** section on the task page so you don't lose the partial work, and re-run the task when someone is available to respond.

**4. My task halted with a budget or timeout error.**
- Either the task hit its **Max Task Cost**, the organization hit its **Max Monthly Org Cost**, or active execution exceeded **Task Execution Timeout** (default 10 minutes). An `org:admin` can raise these caps in **Settings** (`/settings`) or per-repository under **Repositories → Guardrails**.

**5. Why do Home (`/`) and Tasks (`/tasks`) show sample tasks?**
- In the current release, the overview cards on `/` and the table on `/tasks` use built-in preview entries, and the **New Task** / **Connect Repository** buttons are UI placeholders. Real tasks triggered via GitHub webhooks or the API can be opened directly at `/tasks/<your-task-id>`, while `/reviews`, `/analytics`, `/repositories`, and `/settings` connect directly to your live FastAPI backend.

**6. I commented on a GitHub PR, why didn't agentsOnAir learn from it?**
- Check three things:
  1. Your comment must be a **reply** inside an existing agentsOnAir inline review thread (or you must resolve/unresolve the thread).
  2. Your reply must start with one of the recognized phrases: `good catch`, `accept`, `dismiss`, `false positive`, or `ignore`.
  3. Your GitHub account must have `OWNER`, `MEMBER`, or `COLLABORATOR` permission on that repository.

**7. Live terminal logs stopped updating or say connection error.**
- Make sure the FastAPI Agent Engine is running on port `8000` (`http://localhost:8000/api/v1/health`) and Redis is running on port `6379`. If your browser or proxy blocks Server-Sent Events (SSE), the Task Inspector will automatically fall back to fetching `/transcript` every 3 seconds.
