"""Unified async LLM chat completion client for OpenRouter, OpenAI, and Anthropic."""

from __future__ import annotations

import json
import re
from dataclasses import dataclass
from typing import Any

import httpx

from app.core.config import settings
from app.core.pricing import get_model_rate
from app.domain.exceptions import ExternalServiceError

_JSON_FENCE_RE = re.compile(r"```(?:json)?\s*([\s\S]*?)```", re.IGNORECASE)


@dataclass(frozen=True, slots=True)
class LLMCompletionResult:
    """Normalized LLM response text and token accounting."""

    content: str
    prompt_tokens: int
    completion_tokens: int
    model: str
    provider: str


def extract_json_object(raw_text: str) -> dict[str, Any] | None:
    """Extract the first valid JSON object from raw or fenced LLM output."""
    text = raw_text.strip()
    if not text:
        return None

    candidates = [text]
    for match in _JSON_FENCE_RE.finditer(text):
        fenced = match.group(1).strip()
        if fenced:
            candidates.insert(0, fenced)

    first_brace = text.find("{")
    last_brace = text.rfind("}")
    if first_brace != -1 and last_brace > first_brace:
        candidates.append(text[first_brace : last_brace + 1])

    for candidate in candidates:
        try:
            parsed = json.loads(candidate)
            if isinstance(parsed, dict):
                return parsed
        except json.JSONDecodeError:
            continue
    return None


def _to_float_or_none(value: Any) -> float | None:
    if value is None or isinstance(value, bool):
        return None
    try:
        parsed = float(value)
    except (TypeError, ValueError):
        return None
    if parsed != parsed:  # NaN guard
        return None
    return parsed


def _is_affordable_for_budget(
    input_per_million_usd: float | None,
    output_per_million_usd: float | None,
    budget_usd: float,
) -> bool:
    """Return True if a typical ~50k-in / 10k-out task run stays within budget."""
    if input_per_million_usd is None or output_per_million_usd is None:
        return False
    estimated_run_usd = (50_000 / 1_000_000) * input_per_million_usd + (
        10_000 / 1_000_000
    ) * output_per_million_usd
    return estimated_run_usd <= budget_usd + 1e-9


class LLMChatClient:
    """HTTP client calling OpenRouter, OpenAI, or Anthropic chat APIs."""

    def __init__(self, http_client: httpx.AsyncClient | None = None) -> None:
        self._http_client = http_client

    async def complete(
        self,
        *,
        provider: str,
        model: str,
        api_key: str,
        messages: list[dict[str, str]],
        system_prompt: str | None = None,
        temperature: float = 0.2,
        max_tokens: int = 4096,
    ) -> LLMCompletionResult:
        """Send a chat completion request to the configured AI provider."""
        clean_key = api_key.strip()
        if not clean_key:
            raise ExternalServiceError(f"Missing API key for provider '{provider}'.")

        if provider == "anthropic":
            return await self._call_anthropic(
                model=model,
                api_key=clean_key,
                messages=messages,
                system_prompt=system_prompt,
                temperature=temperature,
                max_tokens=max_tokens,
            )

        if provider in ("openrouter", "openai"):
            return await self._call_openai_compatible(
                provider=provider,
                model=model,
                api_key=clean_key,
                messages=messages,
                system_prompt=system_prompt,
                temperature=temperature,
                max_tokens=max_tokens,
            )

        raise ExternalServiceError(f"Unsupported AI provider: {provider}")

    async def list_models(
        self,
        *,
        provider: str,
        api_key: str,
        budget_usd: float | None = None,
    ) -> list[dict[str, str]]:
        """Fetch live available models from the provider API with the supplied key."""
        catalog = await self.list_models_catalog(
            provider=provider,
            api_key=api_key,
            budget_usd=budget_usd,
        )
        return [{"id": str(m["id"]), "name": str(m["name"])} for m in catalog["models"]]

    async def list_models_catalog(
        self,
        *,
        provider: str,
        api_key: str,
        budget_usd: float | None = None,
    ) -> dict[str, Any]:
        """Fetch live models with pricing metadata and budget-aware filtering."""
        clean_key = api_key.strip()
        if not clean_key:
            raise ExternalServiceError(f"Missing API key for provider '{provider}'.")

        if provider == "openrouter":
            url = "https://openrouter.ai/api/v1/models"
            headers = {
                "Authorization": f"Bearer {clean_key}",
                "HTTP-Referer": settings.APP_BASE_URL,
                "X-Title": settings.PROJECT_NAME,
            }
        elif provider == "openai":
            url = "https://api.openai.com/v1/models"
            headers = {"Authorization": f"Bearer {clean_key}"}
        elif provider == "anthropic":
            url = "https://api.anthropic.com/v1/models?limit=100"
            headers = {
                "x-api-key": clean_key,
                "anthropic-version": "2023-06-01",
            }
        else:
            raise ExternalServiceError(f"Unsupported AI provider: {provider}")

        detected_budget_usd: float | None = None
        is_free_tier = False
        if provider == "openrouter":
            detected_budget_usd, is_free_tier = await self._fetch_openrouter_key_budget(
                headers
            )

        try:
            resp = await self._get_json(url, headers)
        except httpx.HTTPError as exc:
            raise ExternalServiceError(
                f"Failed to fetch {provider} models: {exc}"
            ) from exc

        if resp.status_code >= 400:
            err_detail = resp.text[:400]
            raise ExternalServiceError(
                f"{provider} API error ({resp.status_code}): {err_detail}"
            )

        payload = resp.json()
        raw_items = payload.get("data") if isinstance(payload, dict) else None
        if not isinstance(raw_items, list):
            return {
                "models": [],
                "total_models": 0,
                "detected_budget_usd": detected_budget_usd,
                "applied_budget_usd": (
                    min(budget_usd, detected_budget_usd)
                    if budget_usd is not None and detected_budget_usd is not None
                    else (budget_usd if budget_usd is not None else detected_budget_usd)
                ),
                "is_free_tier": is_free_tier,
            }

        seen: set[str] = set()
        all_models: list[dict[str, Any]] = []
        for item in raw_items:
            if not isinstance(item, dict):
                continue
            model_id = str(item.get("id") or "").strip()
            if not model_id or model_id in seen:
                continue
            seen.add(model_id)
            raw_name = item.get("display_name") or item.get("name") or model_id
            model_name = str(raw_name).strip() or model_id

            input_per_m: float | None = None
            output_per_m: float | None = None
            is_free = False

            if provider == "openrouter":
                pricing = item.get("pricing")
                if isinstance(pricing, dict):
                    prompt_tok = _to_float_or_none(pricing.get("prompt"))
                    completion_tok = _to_float_or_none(pricing.get("completion"))
                    if (
                        prompt_tok is not None
                        and completion_tok is not None
                        and prompt_tok >= 0.0
                        and completion_tok >= 0.0
                    ):
                        input_per_m = round(prompt_tok * 1_000_000, 6)
                        output_per_m = round(completion_tok * 1_000_000, 6)
                        is_free = prompt_tok == 0.0 and completion_tok == 0.0
                else:
                    is_free = (
                        model_id.endswith(":free") or model_id == "openrouter/free"
                    )
                    if is_free:
                        input_per_m = 0.0
                        output_per_m = 0.0
            else:
                rate = get_model_rate(model_id)
                input_per_m = round(rate.input_cents_per_million / 100.0, 6)
                output_per_m = round(rate.output_cents_per_million / 100.0, 6)
                is_free = (
                    rate.input_cents_per_million == 0
                    and rate.output_cents_per_million == 0
                )

            all_models.append(
                {
                    "id": model_id,
                    "name": model_name,
                    "is_free": is_free,
                    "input_cost_per_million_usd": input_per_m,
                    "output_cost_per_million_usd": output_per_m,
                }
            )

        all_models.sort(
            key=lambda entry: (
                not bool(entry["is_free"]),
                str(entry["name"]).lower(),
                str(entry["id"]).lower(),
            )
        )

        if budget_usd is not None and detected_budget_usd is not None:
            applied_budget_usd: float | None = min(
                float(budget_usd), float(detected_budget_usd)
            )
        elif budget_usd is not None:
            applied_budget_usd = float(budget_usd)
        else:
            applied_budget_usd = detected_budget_usd

        if applied_budget_usd is None:
            filtered_models = all_models
        elif applied_budget_usd <= 0.0:
            filtered_models = [m for m in all_models if m["is_free"] is True]
        else:
            filtered_models = [
                m
                for m in all_models
                if m["is_free"] is True
                or _is_affordable_for_budget(
                    m["input_cost_per_million_usd"],
                    m["output_cost_per_million_usd"],
                    applied_budget_usd,
                )
            ]

        return {
            "models": filtered_models,
            "total_models": len(all_models),
            "detected_budget_usd": detected_budget_usd,
            "applied_budget_usd": applied_budget_usd,
            "is_free_tier": is_free_tier,
        }

    async def _fetch_openrouter_key_budget(
        self, headers: dict[str, str]
    ) -> tuple[float | None, bool]:
        """Inspect OpenRouter key/credits endpoints to detect $0 or capped budgets."""
        try:
            key_resp = await self._get_json("https://openrouter.ai/api/v1/key", headers)
        except httpx.HTTPError:
            return None, False

        is_free_tier = False
        if key_resp.status_code == 200:
            body = key_resp.json()
            data = body.get("data") if isinstance(body, dict) else None
            if isinstance(data, dict):
                is_free_tier = bool(data.get("is_free_tier"))
                limit = _to_float_or_none(data.get("limit"))
                limit_remaining = _to_float_or_none(data.get("limit_remaining"))
                if limit is not None and limit <= 0.0:
                    return 0.0, is_free_tier
                if limit_remaining is not None:
                    return max(0.0, limit_remaining), is_free_tier
                if is_free_tier:
                    return 0.0, True

        try:
            credits_resp = await self._get_json(
                "https://openrouter.ai/api/v1/credits", headers
            )
        except httpx.HTTPError:
            return None, is_free_tier

        if credits_resp.status_code == 200:
            credits_body = credits_resp.json()
            cdata = credits_body.get("data") if isinstance(credits_body, dict) else None
            if isinstance(cdata, dict):
                total_credits = _to_float_or_none(cdata.get("total_credits"))
                total_usage = _to_float_or_none(cdata.get("total_usage")) or 0.0
                if total_credits is not None:
                    remaining = max(0.0, total_credits - total_usage)
                    return remaining, (is_free_tier or remaining <= 0.0)

        return None, is_free_tier

    async def _get_json(
        self,
        url: str,
        headers: dict[str, str],
    ) -> httpx.Response:
        if self._http_client is not None:
            return await self._http_client.get(url, headers=headers)
        async with httpx.AsyncClient(timeout=30.0) as client:
            return await client.get(url, headers=headers)

    async def _post_json(
        self,
        url: str,
        headers: dict[str, str],
        payload: dict[str, Any],
    ) -> httpx.Response:
        if self._http_client is not None:
            return await self._http_client.post(url, headers=headers, json=payload)
        async with httpx.AsyncClient(timeout=90.0) as client:
            return await client.post(url, headers=headers, json=payload)

    async def _call_openai_compatible(
        self,
        *,
        provider: str,
        model: str,
        api_key: str,
        messages: list[dict[str, str]],
        system_prompt: str | None,
        temperature: float,
        max_tokens: int,
    ) -> LLMCompletionResult:
        url = (
            "https://openrouter.ai/api/v1/chat/completions"
            if provider == "openrouter"
            else "https://api.openai.com/v1/chat/completions"
        )
        headers = {
            "Authorization": f"Bearer {api_key}",
            "Content-Type": "application/json",
        }
        if provider == "openrouter":
            headers["HTTP-Referer"] = settings.APP_BASE_URL
            headers["X-Title"] = settings.PROJECT_NAME

        api_messages: list[dict[str, str]] = []
        if system_prompt:
            api_messages.append({"role": "system", "content": system_prompt})
        api_messages.extend(messages)

        payload: dict[str, Any] = {
            "model": model,
            "messages": api_messages,
            "temperature": temperature,
            "max_tokens": max_tokens,
        }
        resp = await self._post_json(url, headers, payload)
        if resp.status_code >= 400:
            err_detail = resp.text[:400]
            raise ExternalServiceError(
                f"{provider} API error ({resp.status_code}): {err_detail}"
            )

        data = resp.json()
        choices = data.get("choices") or []
        content = ""
        if choices and isinstance(choices[0], dict):
            msg = choices[0].get("message") or {}
            raw_content = msg.get("content")
            if isinstance(raw_content, str):
                content = raw_content
            elif isinstance(raw_content, list):
                content = "".join(
                    str(part.get("text", ""))
                    for part in raw_content
                    if isinstance(part, dict)
                )

        usage = data.get("usage") or {}
        prompt_tokens = int(usage.get("prompt_tokens") or 0)
        completion_tokens = int(usage.get("completion_tokens") or 0)
        actual_model = str(data.get("model") or model)

        return LLMCompletionResult(
            content=content,
            prompt_tokens=prompt_tokens,
            completion_tokens=completion_tokens,
            model=actual_model,
            provider=provider,
        )

    async def _call_anthropic(
        self,
        *,
        model: str,
        api_key: str,
        messages: list[dict[str, str]],
        system_prompt: str | None,
        temperature: float,
        max_tokens: int,
    ) -> LLMCompletionResult:
        headers = {
            "x-api-key": api_key,
            "anthropic-version": "2023-06-01",
            "Content-Type": "application/json",
        }
        payload: dict[str, Any] = {
            "model": model,
            "messages": messages,
            "temperature": temperature,
            "max_tokens": max_tokens,
        }
        if system_prompt:
            payload["system"] = system_prompt

        resp = await self._post_json(
            "https://api.anthropic.com/v1/messages", headers, payload
        )
        if resp.status_code >= 400:
            err_detail = resp.text[:400]
            raise ExternalServiceError(
                f"anthropic API error ({resp.status_code}): {err_detail}"
            )

        data = resp.json()
        blocks = data.get("content") or []
        content = "".join(
            str(b.get("text", ""))
            for b in blocks
            if isinstance(b, dict) and b.get("type") == "text"
        )
        usage = data.get("usage") or {}
        prompt_tokens = int(usage.get("input_tokens") or 0)
        completion_tokens = int(usage.get("output_tokens") or 0)
        actual_model = str(data.get("model") or model)

        return LLMCompletionResult(
            content=content,
            prompt_tokens=prompt_tokens,
            completion_tokens=completion_tokens,
            model=actual_model,
            provider="anthropic",
        )
