"""Versioned integer-cent LLM pricing catalog and cost estimation."""

import json
import math
from dataclasses import dataclass

from app.core.config import settings

PRICING_TABLE_VERSION = "2026-11-26"


@dataclass(frozen=True, slots=True)
class ModelRate:
    """Per-million token rates in integer cents."""

    input_cents_per_million: int
    output_cents_per_million: int


# Built-in rates in integer cents per 1M tokens.
DEFAULT_MODEL_RATES: dict[str, ModelRate] = {
    "claude-sonnet-4": ModelRate(
        input_cents_per_million=300,
        output_cents_per_million=1500,
    ),
    "claude-opus-4": ModelRate(
        input_cents_per_million=1500,
        output_cents_per_million=7500,
    ),
    "claude-haiku-4": ModelRate(
        input_cents_per_million=100,
        output_cents_per_million=500,
    ),
    "claude-3-7-sonnet": ModelRate(
        input_cents_per_million=300,
        output_cents_per_million=1500,
    ),
    "claude-3-5-sonnet": ModelRate(
        input_cents_per_million=300,
        output_cents_per_million=1500,
    ),
    "claude-3-5-haiku": ModelRate(
        input_cents_per_million=80,
        output_cents_per_million=400,
    ),
    "claude-3-opus": ModelRate(
        input_cents_per_million=1500,
        output_cents_per_million=7500,
    ),
    "gpt-4.1-nano": ModelRate(
        input_cents_per_million=10,
        output_cents_per_million=40,
    ),
    "gpt-4.1-mini": ModelRate(
        input_cents_per_million=40,
        output_cents_per_million=160,
    ),
    "gpt-4.1": ModelRate(
        input_cents_per_million=200,
        output_cents_per_million=800,
    ),
    "gpt-4o-mini": ModelRate(
        input_cents_per_million=15,
        output_cents_per_million=60,
    ),
    "gpt-4o": ModelRate(
        input_cents_per_million=250,
        output_cents_per_million=1000,
    ),
    "o4-mini": ModelRate(
        input_cents_per_million=110,
        output_cents_per_million=440,
    ),
    "o3-mini": ModelRate(
        input_cents_per_million=110,
        output_cents_per_million=440,
    ),
    "mock-forge-v1": ModelRate(
        input_cents_per_million=300,
        output_cents_per_million=1500,
    ),
    "mock-reviewer-v1": ModelRate(
        input_cents_per_million=300,
        output_cents_per_million=1500,
    ),
}

# Conservative fallback rate for unknown models so budget caps never undercount.
CONSERVATIVE_FALLBACK_RATE = ModelRate(
    input_cents_per_million=1000,
    output_cents_per_million=3000,
)


def _load_overrides() -> dict[str, ModelRate]:
    raw = settings.MODEL_PRICING_OVERRIDES_JSON
    if not raw:
        return {}
    try:
        parsed = json.loads(raw)
    except json.JSONDecodeError:
        return {}
    if not isinstance(parsed, dict):
        return {}
    overrides: dict[str, ModelRate] = {}
    for model_name, value in parsed.items():
        if not isinstance(model_name, str) or not isinstance(value, dict):
            continue
        inp = value.get("input_cents_per_million")
        out = value.get("output_cents_per_million")
        if isinstance(inp, int) and isinstance(out, int) and inp >= 0 and out >= 0:
            overrides[model_name.lower()] = ModelRate(
                input_cents_per_million=inp,
                output_cents_per_million=out,
            )
    return overrides


def is_free_model_id(model: str | None) -> bool:
    """Return True if a model identifier explicitly designates a $0/free variant."""
    if not model:
        return False
    normalized = model.strip().lower()
    return normalized.endswith(":free") or normalized == "openrouter/free"


def get_model_rate(model: str) -> ModelRate:
    """Resolve model pricing rate, applying environment overrides then prefix match."""
    normalized = model.strip().lower()
    if is_free_model_id(normalized):
        return ModelRate(input_cents_per_million=0, output_cents_per_million=0)

    candidates = [normalized]
    if "/" in normalized:
        candidates.append(normalized.split("/", 1)[1])

    overrides = _load_overrides()
    for candidate in candidates:
        if candidate in overrides:
            return overrides[candidate]
        for prefix, rate in overrides.items():
            if candidate.startswith(prefix):
                return rate

    for candidate in candidates:
        if candidate in DEFAULT_MODEL_RATES:
            return DEFAULT_MODEL_RATES[candidate]
        for prefix, rate in DEFAULT_MODEL_RATES.items():
            if candidate.startswith(prefix):
                return rate

    return CONSERVATIVE_FALLBACK_RATE


def estimate_cost_cents(
    model: str,
    prompt_tokens: int,
    completion_tokens: int,
    *,
    provider_cost_usd: float | None = None,
    requested_model: str | None = None,
    is_free_model: bool = False,
) -> int:
    """Compute integer cent cost from provider charge, free-model rules, or rates."""
    if is_free_model_id(model) or is_free_model_id(requested_model):
        return 0

    if provider_cost_usd is not None:
        if provider_cost_usd <= 0.0:
            return 0
        return max(1, math.ceil(provider_cost_usd * 100.0))

    if is_free_model:
        return 0

    safe_prompt = max(0, prompt_tokens)
    safe_completion = max(0, completion_tokens)
    if safe_prompt == 0 and safe_completion == 0:
        return 0

    rate = get_model_rate(model)
    if rate == CONSERVATIVE_FALLBACK_RATE and requested_model:
        req_rate = get_model_rate(requested_model)
        if req_rate != CONSERVATIVE_FALLBACK_RATE:
            rate = req_rate

    if rate.input_cents_per_million == 0 and rate.output_cents_per_million == 0:
        return 0
    raw_cents = (
        safe_prompt * rate.input_cents_per_million
        + safe_completion * rate.output_cents_per_million
    ) / 1_000_000
    return max(1, math.ceil(raw_cents))
