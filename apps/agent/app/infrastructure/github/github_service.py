"""GitHub App and PAT API gateway service."""

from __future__ import annotations

import base64
import hashlib
import time
import uuid
from collections.abc import Sequence
from typing import Any

import httpx
import jwt

from app.application.ports.github_gateway import GitHubGateway
from app.domain.exceptions import (
    ExternalServiceError,
    ProtectedBranchError,
    ValidationError,
)
from app.domain.services.policy_evaluator import (
    DEFAULT_PROTECTED_BRANCHES,
    EffectiveGuardrailPolicy,
    PolicyEvaluator,
)


class GitHubService(GitHubGateway):
    """GitHub service managing installation/PAT tokens, branch push, and PR creation."""

    def __init__(
        self,
        app_id: str | None = None,
        private_key: str | None = None,
        api_base_url: str = "https://api.github.com",
        http_client: httpx.AsyncClient | None = None,
        pat_token: str | None = None,
    ) -> None:
        self._app_id = app_id
        self._private_key = private_key
        self._api_base_url = api_base_url.rstrip("/")
        self._http_client = http_client
        self._pat_token = pat_token.strip() if pat_token and pat_token.strip() else None

    def _build_headers(self, token: str, accept: str) -> dict[str, str]:
        headers = {
            "Accept": accept,
            "User-Agent": "agentsOnAir",
            "X-GitHub-Api-Version": "2022-11-28",
        }
        is_dev_stub_token = (
            self._http_client is None
            and not (self._app_id and self._private_key)
            and not self._pat_token
            and token.startswith(("ghs_read_", "ghs_write_"))
        )
        if token and not is_dev_stub_token:
            headers["Authorization"] = f"Bearer {token}"
        return headers

    async def _request(
        self,
        method: str,
        path: str,
        token: str,
        *,
        accept: str = "application/vnd.github+json",
        json_body: dict[str, Any] | None = None,
    ) -> httpx.Response:
        url = f"{self._api_base_url}{path}"
        headers = self._build_headers(token, accept)
        if json_body is not None:
            headers["Content-Type"] = "application/json"

        if self._http_client is not None:
            response = await self._http_client.request(
                method, url, headers=headers, json=json_body
            )
        else:
            async with httpx.AsyncClient(timeout=20.0) as client:
                response = await client.request(
                    method, url, headers=headers, json=json_body
                )

        if response.status_code in (404, 422):
            raise ValidationError(
                f"GitHub API returned {response.status_code} for {path}: "
                f"{response.text[:300]}"
            )
        if response.status_code >= 400:
            raise ExternalServiceError(
                f"GitHub API error {response.status_code} for {path}: "
                f"{response.text[:300]}"
            )
        return response

    def _app_configured(self) -> bool:
        return bool(
            self._app_id
            and self._private_key
            and "placeholder" not in self._private_key.lower()
        )

    def _app_jwt(self) -> str:
        now = int(time.time())
        return jwt.encode(
            {"iat": now - 60, "exp": now + 540, "iss": self._app_id},
            (self._private_key or "").replace("\\n", "\n"),
            algorithm="RS256",
        )

    async def _app_request(
        self, method: str, url: str, json_body: dict[str, Any] | None = None
    ) -> httpx.Response:
        headers = {
            "Accept": "application/vnd.github+json",
            "Authorization": f"Bearer {self._app_jwt()}",
            "User-Agent": "agentsOnAir",
            "X-GitHub-Api-Version": "2022-11-28",
        }
        if self._http_client is not None:
            return await self._http_client.request(
                method, url, headers=headers, json=json_body
            )
        async with httpx.AsyncClient(timeout=15.0) as client:
            return await client.request(method, url, headers=headers, json=json_body)

    async def get_installation_token(
        self,
        installation_id: int,
        write_access: bool = False,
        repository: str | None = None,
    ) -> str:
        """Return an App installation token, else the PAT, else a dev placeholder.

        ``repository`` (``owner/name``) scopes an App token to that one
        repository, so it cannot reach the installation's other repositories.
        """
        if self._app_configured() and installation_id > 0:
            perm = "write" if write_access else "read"
            url = (
                f"{self._api_base_url}/app/installations/"
                f"{installation_id}/access_tokens"
            )
            payload: dict[str, Any] = {
                "permissions": {"contents": perm, "pull_requests": perm}
            }
            if repository and "/" in repository:
                payload["repositories"] = [repository.split("/", 1)[1]]
            resp = await self._app_request("POST", url, payload)
            if resp.status_code < 400:
                token = str(resp.json().get("token") or "")
                if token:
                    return token
            raise ExternalServiceError(
                f"GitHub App token exchange failed ({resp.status_code})"
            )

        if self._pat_token:
            return self._pat_token

        # For development and testing without GitHub credentials, return a
        # role-tagged placeholder token that _build_headers strips on public calls.
        token_type = "write" if write_access else "read"
        return f"ghs_{token_type}_{installation_id}_{uuid.uuid4().hex[:12]}"

    async def get_repository(
        self, repo_full_name: str, token: str | None
    ) -> dict[str, Any] | None:
        """Return repository metadata as seen by ``token``.

        Returns None when the repository does not exist or the token cannot see
        it. Raises ExternalServiceError when GitHub cannot answer (rate limits,
        outages), so callers can tell "no access" from "unknown".
        """
        url = f"{self._api_base_url}/repos/{repo_full_name}"
        headers = {
            "Accept": "application/vnd.github+json",
            "User-Agent": "agentsOnAir",
            "X-GitHub-Api-Version": "2022-11-28",
        }
        if token:
            headers["Authorization"] = f"Bearer {token}"
        try:
            if self._http_client is not None:
                resp = await self._http_client.get(url, headers=headers)
            else:
                async with httpx.AsyncClient(timeout=15.0) as client:
                    resp = await client.get(url, headers=headers)
        except httpx.HTTPError as exc:
            raise ExternalServiceError("GitHub is unreachable") from exc
        if resp.status_code == 200:
            data = resp.json()
            return data if isinstance(data, dict) else None
        if resp.status_code in (401, 404) or (
            resp.status_code == 403 and resp.headers.get("x-ratelimit-remaining") != "0"
        ):
            return None
        raise ExternalServiceError(f"GitHub API error {resp.status_code}")

    async def find_repository_installation(self, repo_full_name: str) -> int | None:
        """Return the GitHub App installation id covering a repository, if any."""
        if not self._app_configured():
            return None
        try:
            resp = await self._app_request(
                "GET", f"{self._api_base_url}/repos/{repo_full_name}/installation"
            )
        except httpx.HTTPError:
            return None
        if resp.status_code != 200:
            return None
        installation_id = resp.json().get("id")
        return int(installation_id) if isinstance(installation_id, int) else None

    @staticmethod
    def _assert_branch_allowed(
        branch_name: str, protected_branches: Sequence[str] | None
    ) -> None:
        patterns = tuple(
            protected_branches
            if protected_branches is not None
            else DEFAULT_PROTECTED_BRANCHES
        )
        policy = EffectiveGuardrailPolicy(protected_branches=patterns)
        if PolicyEvaluator.is_protected_branch(branch_name, policy):
            stripped = branch_name.strip().removeprefix("refs/heads/")
            raise ProtectedBranchError(
                "protected_branch_blocked: direct push to protected branch "
                f"'{stripped}' is prohibited"
            )

    async def push_branch(
        self,
        repo_full_name: str,
        branch_name: str,
        commit_message: str,
        token: str,
        diff_text: str | None = None,
        protected_branches: Sequence[str] | None = None,
        force: bool = False,
        *,
        base_branch: str = "main",
        changed_files: dict[str, bytes] | None = None,
        deleted_files: Sequence[str] | None = None,
    ) -> str:
        if token.startswith("ghs_read_"):
            raise ValidationError("Write token required to push branch")
        clean_branch = branch_name.strip()
        clean_base = base_branch.strip()
        if not clean_branch:
            raise ValidationError("Target branch name cannot be empty.")
        if clean_branch == clean_base:
            raise ValidationError(
                f"Target branch '{clean_branch}' must differ from "
                f"base branch '{clean_base}'."
            )
        self._assert_branch_allowed(clean_branch, protected_branches)

        is_stub = token.startswith("ghs_write_")
        if not is_stub:
            if not changed_files and not deleted_files:
                raise ValidationError(
                    "Cannot push branch to GitHub when no files were "
                    "modified or deleted."
                )
            ref_resp = await self._request(
                "GET",
                f"/repos/{repo_full_name}/git/ref/heads/{clean_base}",
                token,
            )
            base_commit_sha = str(ref_resp.json()["object"]["sha"])
            commit_resp = await self._request(
                "GET",
                f"/repos/{repo_full_name}/git/commits/{base_commit_sha}",
                token,
            )
            base_tree_sha = str(commit_resp.json()["tree"]["sha"])

            tree_entries: list[dict[str, Any]] = []
            for path, raw_bytes in (changed_files or {}).items():
                blob_resp = await self._request(
                    "POST",
                    f"/repos/{repo_full_name}/git/blobs",
                    token,
                    json_body={
                        "content": base64.b64encode(raw_bytes).decode("ascii"),
                        "encoding": "base64",
                    },
                )
                tree_entries.append(
                    {
                        "path": path,
                        "mode": "100644",
                        "type": "blob",
                        "sha": str(blob_resp.json()["sha"]),
                    }
                )
            for path in deleted_files or ():
                tree_entries.append(
                    {
                        "path": path,
                        "mode": "100644",
                        "type": "blob",
                        "sha": None,
                    }
                )

            tree_resp = await self._request(
                "POST",
                f"/repos/{repo_full_name}/git/trees",
                token,
                json_body={"base_tree": base_tree_sha, "tree": tree_entries},
            )
            new_tree_sha = str(tree_resp.json()["sha"])

            new_commit_resp = await self._request(
                "POST",
                f"/repos/{repo_full_name}/git/commits",
                token,
                json_body={
                    "message": commit_message,
                    "tree": new_tree_sha,
                    "parents": [base_commit_sha],
                },
            )
            new_commit_sha = str(new_commit_resp.json()["sha"])

            try:
                await self._request(
                    "POST",
                    f"/repos/{repo_full_name}/git/refs",
                    token,
                    json_body={
                        "ref": f"refs/heads/{clean_branch}",
                        "sha": new_commit_sha,
                    },
                )
            except ValidationError:
                await self._request(
                    "PATCH",
                    f"/repos/{repo_full_name}/git/refs/heads/{clean_branch}",
                    token,
                    json_body={"sha": new_commit_sha, "force": force},
                )

            return new_commit_sha

        # Dev stub fallback
        content = (
            f"{repo_full_name}:{clean_branch}:{diff_text or ''}:{force}:{time.time()}"
        )
        return hashlib.sha1(content.encode("utf-8")).hexdigest()

    async def create_pull_request(
        self,
        repo_full_name: str,
        base_branch: str,
        head_branch: str,
        title: str,
        body: str,
        token: str,
        protected_branches: Sequence[str] | None = None,
    ) -> dict[str, str | int]:
        if token.startswith("ghs_read_"):
            raise ValidationError("Write token required to create pull request")
        clean_head = head_branch.strip()
        clean_base = base_branch.strip()
        self._assert_branch_allowed(clean_head, protected_branches)

        if not token.startswith("ghs_write_"):
            try:
                resp = await self._request(
                    "POST",
                    f"/repos/{repo_full_name}/pulls",
                    token,
                    json_body={
                        "title": title,
                        "body": body,
                        "head": clean_head,
                        "base": clean_base,
                    },
                )
            except ValidationError as exc:
                if "already exists" in exc.message.lower():
                    owner = repo_full_name.split("/", 1)[0]
                    existing_resp = await self._request(
                        "GET",
                        f"/repos/{repo_full_name}/pulls?state=open&head={owner}:{clean_head}",
                        token,
                    )
                    existing_items = existing_resp.json()
                    if isinstance(existing_items, list) and existing_items:
                        first_pr = existing_items[0]
                        return {
                            "pr_url": str(first_pr["html_url"]),
                            "pr_number": int(first_pr["number"]),
                        }
                raise
            data = resp.json()
            return {
                "pr_url": str(data["html_url"]),
                "pr_number": int(data["number"]),
            }

        pr_number = int(time.time()) % 100000 + 1
        pr_url = f"https://github.com/{repo_full_name}/pull/{pr_number}"
        return {
            "pr_url": pr_url,
            "pr_number": pr_number,
        }

    async def get_pull_request(
        self,
        repo_full_name: str,
        pr_number: int,
        token: str,
    ) -> dict:
        response = await self._request(
            "GET",
            f"/repos/{repo_full_name}/pulls/{pr_number}",
            token,
            accept="application/vnd.github+json",
        )
        return dict(response.json())

    async def get_pull_request_diff(
        self,
        repo_full_name: str,
        pr_number: int,
        token: str,
    ) -> str:
        response = await self._request(
            "GET",
            f"/repos/{repo_full_name}/pulls/{pr_number}",
            token,
            accept="application/vnd.github.v3.diff",
        )
        return response.text

    async def submit_review(
        self,
        repo_full_name: str,
        pr_number: int,
        commit_sha: str,
        body: str,
        event: str,
        comments: list[dict],
        token: str,
    ) -> dict:
        if not token.startswith("ghs_write_"):
            resp = await self._request(
                "POST",
                f"/repos/{repo_full_name}/pulls/{pr_number}/reviews",
                token,
                json_body={
                    "commit_id": commit_sha,
                    "body": body,
                    "event": event,
                    "comments": comments,
                },
            )
            return dict(resp.json())

        review_id = int(time.time() * 1000) % 10000000
        return {
            "id": review_id,
            "body": body,
            "event": event,
            "commit_id": commit_sha,
            "comments": comments,
        }

    async def list_review_comments(
        self,
        repo_full_name: str,
        pr_number: int,
        github_review_id: int,
        token: str,
    ) -> list[dict]:
        response = await self._request(
            "GET",
            f"/repos/{repo_full_name}/pulls/{pr_number}/reviews/{github_review_id}/comments",
            token,
            accept="application/vnd.github+json",
        )
        data = response.json()
        return list(data) if isinstance(data, list) else []
