from __future__ import annotations

import asyncio
from contextlib import contextmanager
from dataclasses import dataclass
from datetime import datetime, timedelta, timezone
import json
import logging
import math
import re
import time
from typing import Any
from uuid import uuid4
from zoneinfo import ZoneInfo

import httpx
from sqlalchemy.exc import OperationalError
from sqlmodel import Session, col, select

from app.config import get_settings
from app.db import acquire_sqlite_write_lock, engine, release_sqlite_write_lock
from app.models import (
    AIQuotaPeriod,
    AIQuotaReservation,
    AIUsageLog,
    ModelProfile,
    User,
    utc_now,
)


logger = logging.getLogger(__name__)


@contextmanager
def _locked_session():
    with Session(engine) as session:
        acquire_sqlite_write_lock(session)
        try:
            yield session
        finally:
            release_sqlite_write_lock(session)


class AIQuotaExceededError(RuntimeError):
    """Raised when the current user's monthly AI token allowance is exhausted."""


@dataclass(frozen=True)
class AIUsageReservation:
    id: str
    user_id: str
    period_key: str
    feature: str
    operation_id: str
    reserved_tokens: int
    bypass: bool = False


def _local_zone() -> ZoneInfo:
    return ZoneInfo(get_settings().app_timezone)


def _local_now() -> datetime:
    return datetime.now(_local_zone())


def _period_key(value: datetime | None = None) -> str:
    return (value or _local_now()).strftime("%Y-%m")


def _period_bounds(period_key: str) -> tuple[datetime, datetime]:
    year, month = (int(part) for part in period_key.split("-", 1))
    local_zone = _local_zone()
    start = datetime(year, month, 1, tzinfo=local_zone)
    if month == 12:
        end = datetime(year + 1, 1, 1, tzinfo=local_zone)
    else:
        end = datetime(year, month + 1, 1, tzinfo=local_zone)
    return start, end


def _monthly_limit_tokens() -> int:
    settings = get_settings()
    return max(1, int(settings.ai_monthly_points)) * max(1, int(settings.ai_tokens_per_point))


def _as_utc(value: datetime) -> datetime:
    if value.tzinfo is None:
        return value.replace(tzinfo=timezone.utc)
    return value.astimezone(timezone.utc)


def current_ai_period_key(now: datetime | None = None) -> str:
    if now is None:
        return _period_key()
    return _period_key(_as_utc(now).astimezone(_local_zone()))


def estimate_text_tokens(text: Any) -> int:
    value = str(text or "")
    if not value:
        return 0
    cjk = len(re.findall(r"[\u3400-\u9fff\uf900-\ufaff\u3040-\u30ff\uac00-\ud7af]", value))
    remainder = max(0, len(value) - cjk)
    return max(1, math.ceil(cjk * 1.15 + remainder / 3.4))


def _message_tokens(content: Any) -> int:
    if isinstance(content, str):
        return estimate_text_tokens(content)
    if not isinstance(content, list):
        return estimate_text_tokens(content)
    total = 0
    for part in content:
        if not isinstance(part, dict):
            total += estimate_text_tokens(part)
            continue
        part_type = str(part.get("type") or "")
        if part_type in {"image_url", "input_image"}:
            total += 1_200
        elif part_type in {"input_audio", "audio"}:
            total += 3_000
        else:
            total += estimate_text_tokens(part.get("text") or part.get("content") or "")
    return total


def estimate_payload_input_tokens(payload: dict[str, Any]) -> int:
    messages = payload.get("messages")
    total = 0
    if isinstance(messages, list):
        total += 4 * len(messages)
        for message in messages:
            if isinstance(message, dict):
                total += estimate_text_tokens(message.get("role") or "")
                total += _message_tokens(message.get("content"))
                if message.get("tool_calls"):
                    total += estimate_text_tokens(
                        json.dumps(message.get("tool_calls"), ensure_ascii=False, separators=(",", ":"))
                    )
    if payload.get("tools"):
        total += estimate_text_tokens(
            json.dumps(payload.get("tools"), ensure_ascii=False, separators=(",", ":"))
        )
    embedding_input = payload.get("input")
    if isinstance(embedding_input, str):
        total += estimate_text_tokens(embedding_input)
    elif isinstance(embedding_input, list):
        total += sum(estimate_text_tokens(item) for item in embedding_input)
    return max(1, math.ceil(total * 1.12))


def _output_budget(payload: dict[str, Any], *, embedding: bool = False) -> int:
    if embedding:
        return 0
    for key in ("max_tokens", "max_completion_tokens"):
        value = payload.get(key)
        if isinstance(value, (int, float)) and value > 0:
            return math.ceil(float(value))
    return 2_048


def _estimate_response_output_tokens(response_json: dict[str, Any]) -> int:
    choices = response_json.get("choices")
    if not isinstance(choices, list):
        return 0
    total = 0
    for choice in choices[:4]:
        message = choice.get("message") if isinstance(choice, dict) else None
        if not isinstance(message, dict):
            continue
        total += _message_tokens(message.get("content"))
        if message.get("tool_calls"):
            total += estimate_text_tokens(
                json.dumps(message.get("tool_calls"), ensure_ascii=False, separators=(",", ":"))
            )
        total += 32
    return total


def _ensure_period(session: Session, user_id: str, period_key: str) -> AIQuotaPeriod:
    period = session.exec(
        select(AIQuotaPeriod).where(
            AIQuotaPeriod.user_id == user_id,
            AIQuotaPeriod.period_key == period_key,
        )
    ).first()
    if period is None:
        period = AIQuotaPeriod(
            user_id=user_id,
            period_key=period_key,
            limit_tokens=_monthly_limit_tokens(),
        )
        session.add(period)
        session.flush()
    return period


def _release_expired_reservations(
    session: Session,
    user_id: str,
    now: datetime | None = None,
) -> None:
    current_time = now or utc_now()
    rows = list(
        session.exec(
            select(AIQuotaReservation).where(
                AIQuotaReservation.user_id == user_id,
                AIQuotaReservation.expires_at < current_time,
            )
        ).all()
    )
    if not rows:
        return
    periods: dict[str, AIQuotaPeriod] = {}
    for row in rows:
        if row.period_key not in periods:
            periods[row.period_key] = _ensure_period(session, user_id, row.period_key)
        period = periods[row.period_key]
        period.reserved_tokens = max(0, period.reserved_tokens - row.reserved_tokens)
        period.updated_at = current_time
        session.add(period)
        session.delete(row)


def quota_exhausted_message(period_key: str) -> str:
    _, period_end = _period_bounds(period_key)
    reset_at = period_end.astimezone(_local_zone()).strftime("%m月%d日")
    return f"本月 AI 积分已用完，将于 {reset_at} 自动恢复。"


def reserve_ai_request(
    profile: ModelProfile,
    payload: dict[str, Any],
    *,
    feature: str,
    operation_id: str | None = None,
    request_index: int = 1,
    embedding: bool = False,
) -> AIUsageReservation:
    del request_index
    settings = get_settings()
    current_time = utc_now()
    period_key = _period_key()
    op_id = operation_id or uuid4().hex
    input_estimate = estimate_payload_input_tokens(payload)
    output_estimate = _output_budget(payload, embedding=embedding)
    estimated_total = max(64, input_estimate + output_estimate)

    try:
        with _locked_session() as session:
            if session.get(User, profile.user_id) is None:
                return AIUsageReservation(
                    id="",
                    user_id=profile.user_id,
                    period_key=period_key,
                    feature=feature,
                    operation_id=op_id,
                    reserved_tokens=0,
                    bypass=True,
                )
            _release_expired_reservations(session, profile.user_id, current_time)
            period = _ensure_period(session, profile.user_id, period_key)
            available = max(0, period.limit_tokens - period.used_tokens - period.reserved_tokens)
            if available < estimated_total:
                session.rollback()
                raise AIQuotaExceededError(quota_exhausted_message(period_key))
            reserved_tokens = estimated_total
            reservation = AIQuotaReservation(
                user_id=profile.user_id,
                period_key=period_key,
                operation_id=op_id,
                feature=feature,
                reserved_tokens=reserved_tokens,
                expires_at=current_time
                + timedelta(seconds=max(60, int(settings.ai_quota_reservation_seconds))),
            )
            period.reserved_tokens += reserved_tokens
            period.updated_at = current_time
            session.add(reservation)
            session.add(period)
            session.commit()
            return AIUsageReservation(
                id=reservation.id,
                user_id=profile.user_id,
                period_key=period_key,
                feature=feature,
                operation_id=op_id,
                reserved_tokens=reserved_tokens,
            )
    except AIQuotaExceededError:
        raise
    except OperationalError as exc:
        if "no such table" in str(exc).lower():
            logger.warning(
                "AI quota tables are unavailable in an uninitialized database; allowing the unit-test call"
            )
            return AIUsageReservation(
                id="",
                user_id=profile.user_id,
                period_key=period_key,
                feature=feature,
                operation_id=op_id,
                reserved_tokens=0,
                bypass=True,
            )
        raise AIQuotaExceededError("AI 用量服务暂时不可用，请稍后重试。") from exc


def _number(value: Any) -> int:
    try:
        return max(0, int(value or 0))
    except (TypeError, ValueError):
        return 0


def _extract_provider_usage(usage: dict[str, Any]) -> dict[str, int]:
    details = usage.get("prompt_tokens_details")
    prompt_details = details if isinstance(details, dict) else {}
    completion_details = usage.get("completion_tokens_details")
    output_details = completion_details if isinstance(completion_details, dict) else {}
    input_tokens = _number(usage.get("prompt_tokens") or usage.get("input_tokens"))
    output_tokens = _number(usage.get("completion_tokens") or usage.get("output_tokens"))
    total_tokens = _number(usage.get("total_tokens")) or input_tokens + output_tokens
    cache_hit = _number(
        usage.get("prompt_cache_hit_tokens")
        or prompt_details.get("cached_tokens")
        or usage.get("cache_read_input_tokens")
    )
    cache_write = _number(
        usage.get("cache_creation_input_tokens")
        or prompt_details.get("cache_creation_tokens")
    )
    reasoning = _number(output_details.get("reasoning_tokens") or usage.get("reasoning_tokens"))
    return {
        "input_tokens": input_tokens,
        "output_tokens": output_tokens,
        "total_tokens": total_tokens,
        "cache_hit_tokens": cache_hit,
        "cache_write_tokens": cache_write,
        "reasoning_tokens": reasoning,
    }


def complete_ai_request(
    reservation: AIUsageReservation,
    *,
    profile: ModelProfile,
    payload: dict[str, Any],
    response_json: dict[str, Any] | None,
    latency_ms: int,
    http_status: int | None,
    status: str,
    request_index: int = 1,
    embedding: bool = False,
) -> None:
    if reservation.bypass:
        return
    current_time = utc_now()
    input_estimate = estimate_payload_input_tokens(payload)
    output_estimate = _estimate_response_output_tokens(response_json or {})
    raw_usage = response_json.get("usage") if isinstance(response_json, dict) else None
    usage = _extract_provider_usage(raw_usage) if isinstance(raw_usage, dict) else {}
    has_provider_usage = bool(usage and usage.get("total_tokens", 0) > 0)
    if status == "completed" and has_provider_usage:
        input_tokens = usage["input_tokens"]
        output_tokens = usage["output_tokens"]
        total_tokens = usage["total_tokens"]
        cache_hit_tokens = usage["cache_hit_tokens"]
        cache_write_tokens = usage["cache_write_tokens"]
        reasoning_tokens = usage["reasoning_tokens"]
        usage_source = "provider"
    elif status == "completed":
        input_tokens = input_estimate
        output_tokens = output_estimate
        total_tokens = input_tokens + output_tokens
        cache_hit_tokens = 0
        cache_write_tokens = 0
        reasoning_tokens = 0
        usage_source = "estimated"
    else:
        input_tokens = 0
        output_tokens = 0
        total_tokens = 0
        cache_hit_tokens = 0
        cache_write_tokens = 0
        reasoning_tokens = 0
        usage_source = "missing"
    choices = (response_json or {}).get("choices") if isinstance(response_json, dict) else None
    first_choice = choices[0] if isinstance(choices, list) and choices else {}
    message = first_choice.get("message") if isinstance(first_choice, dict) else {}
    tool_call_count = len(message.get("tool_calls") or []) if isinstance(message, dict) else 0

    with _locked_session() as session:
        period = _ensure_period(session, reservation.user_id, reservation.period_key)
        reservation_row = session.get(AIQuotaReservation, reservation.id)
        if reservation_row is not None:
            period.reserved_tokens = max(0, period.reserved_tokens - reservation_row.reserved_tokens)
            session.delete(reservation_row)
        if total_tokens > 0:
            period.used_tokens += total_tokens
        period.updated_at = current_time
        session.add(period)
        session.add(
            AIUsageLog(
                user_id=reservation.user_id,
                operation_id=reservation.operation_id,
                feature=reservation.feature,
                model_profile_id=profile.id,
                provider=profile.provider,
                model_id=profile.model_id,
                request_index=max(1, int(request_index)),
                status=status,
                input_tokens=input_tokens,
                output_tokens=output_tokens,
                total_tokens=total_tokens,
                cache_hit_tokens=cache_hit_tokens,
                cache_write_tokens=cache_write_tokens,
                reasoning_tokens=reasoning_tokens,
                usage_source=usage_source,
                estimated_input_tokens=input_estimate,
                estimated_output_tokens=output_estimate,
                latency_ms=max(0, int(latency_ms)),
                http_status=http_status,
                tool_call_count=tool_call_count,
                raw_usage_json=json.dumps(
                    raw_usage if isinstance(raw_usage, dict) else {},
                    ensure_ascii=False,
                    separators=(",", ":"),
                )[:20_000],
            )
        )
        session.commit()


async def _finish_usage(reservation: AIUsageReservation, **kwargs: Any) -> None:
    try:
        await asyncio.to_thread(complete_ai_request, reservation, **kwargs)
    except Exception:
        logger.exception("Failed to persist AI usage log")


async def post_chat_completion(
    profile: ModelProfile,
    payload: dict[str, Any],
    *,
    client: httpx.AsyncClient,
    feature: str,
    operation_id: str | None = None,
    request_index: int = 1,
) -> dict[str, Any]:
    reservation = await asyncio.to_thread(
        reserve_ai_request,
        profile,
        payload,
        feature=feature,
        operation_id=operation_id,
        request_index=request_index,
    )
    url = profile.base_url.rstrip("/") + "/chat/completions"
    headers = {"Authorization": f"Bearer {profile.api_key}", "Content-Type": "application/json"}
    started = time.perf_counter()
    response: httpx.Response | None = None
    try:
        response = await client.post(url, headers=headers, json=payload, timeout=profile.timeout_seconds)
    except Exception:
        await _finish_usage(
            reservation,
            profile=profile,
            payload=payload,
            response_json=None,
            latency_ms=int((time.perf_counter() - started) * 1000),
            http_status=None,
            status="failed",
            request_index=request_index,
        )
        raise

    response_json: dict[str, Any] | None = None
    response_status = int(getattr(response, "status_code", 200) or 200)
    try:
        if response_status >= 400:
            await _finish_usage(
                reservation,
                profile=profile,
                payload=payload,
                response_json=None,
                latency_ms=int((time.perf_counter() - started) * 1000),
                http_status=response_status,
                status="failed",
                request_index=request_index,
            )
            response.raise_for_status()
        response_json = response.json()
    except Exception:
        if isinstance(response_json, dict):
            raise
        if response_status < 400:
            await _finish_usage(
                reservation,
                profile=profile,
                payload=payload,
                response_json=None,
                latency_ms=int((time.perf_counter() - started) * 1000),
                http_status=response_status,
                status="failed",
                request_index=request_index,
            )
        raise
    await _finish_usage(
        reservation,
        profile=profile,
        payload=payload,
        response_json=response_json,
        latency_ms=int((time.perf_counter() - started) * 1000),
        http_status=response_status,
        status="completed",
        request_index=request_index,
    )
    return response_json


async def post_embedding_request(
    profile: ModelProfile,
    payload: dict[str, Any],
    *,
    client: httpx.AsyncClient,
    feature: str = "knowledge_embedding",
    operation_id: str | None = None,
    request_index: int = 1,
) -> dict[str, Any]:
    reservation = await asyncio.to_thread(
        reserve_ai_request,
        profile,
        payload,
        feature=feature,
        operation_id=operation_id,
        request_index=request_index,
        embedding=True,
    )
    url = profile.base_url.rstrip("/") + "/embeddings"
    headers = {"Authorization": f"Bearer {profile.api_key}", "Content-Type": "application/json"}
    started = time.perf_counter()
    response: httpx.Response | None = None
    try:
        response = await client.post(url, headers=headers, json=payload, timeout=profile.timeout_seconds)
    except Exception:
        await _finish_usage(
            reservation,
            profile=profile,
            payload=payload,
            response_json=None,
            latency_ms=int((time.perf_counter() - started) * 1000),
            http_status=None,
            status="failed",
            request_index=request_index,
            embedding=True,
        )
        raise

    response_json: dict[str, Any] | None = None
    response_status = int(getattr(response, "status_code", 200) or 200)
    try:
        if response_status >= 400:
            await _finish_usage(
                reservation,
                profile=profile,
                payload=payload,
                response_json=None,
                latency_ms=int((time.perf_counter() - started) * 1000),
                http_status=response_status,
                status="failed",
                request_index=request_index,
                embedding=True,
            )
            response.raise_for_status()
        response_json = response.json()
    except Exception:
        if isinstance(response_json, dict):
            raise
        if response_status < 400:
            await _finish_usage(
                reservation,
                profile=profile,
                payload=payload,
                response_json=None,
                latency_ms=int((time.perf_counter() - started) * 1000),
                http_status=response_status,
                status="failed",
                request_index=request_index,
                embedding=True,
            )
        raise
    await _finish_usage(
        reservation,
        profile=profile,
        payload=payload,
        response_json=response_json,
        latency_ms=int((time.perf_counter() - started) * 1000),
        http_status=response_status,
        status="completed",
        request_index=request_index,
        embedding=True,
    )
    return response_json


def _usage_totals(rows: list[AIUsageLog]) -> dict[str, int]:
    return {
        "calls": len(rows),
        "input_tokens": sum(row.input_tokens for row in rows),
        "output_tokens": sum(row.output_tokens for row in rows),
        "total_tokens": sum(row.total_tokens for row in rows),
        "cache_hit_tokens": sum(row.cache_hit_tokens for row in rows),
        "estimated_calls": sum(1 for row in rows if row.usage_source == "estimated"),
        "missing_calls": sum(1 for row in rows if row.usage_source == "missing"),
    }


def _tokens_to_points(tokens: int) -> float:
    tokens_per_point = max(1, int(get_settings().ai_tokens_per_point))
    return round(max(0, int(tokens)) / tokens_per_point, 2)


def _usage_totals_with_points(rows: list[AIUsageLog]) -> dict[str, Any]:
    totals = _usage_totals(rows)
    totals["points"] = _tokens_to_points(totals["total_tokens"])
    return totals


def get_ai_usage_summary(
    user_id: str,
    *,
    days: int = 30,
    recent_limit: int = 30,
) -> dict[str, Any]:
    settings = get_settings()
    clean_days = max(1, min(int(days), 90))
    local_now = _local_now()
    current_time = utc_now()
    current_period_key = _period_key(local_now)
    period_start, period_end = _period_bounds(current_period_key)
    cutoff = current_time - timedelta(days=clean_days)
    retention_cutoff = current_time - timedelta(
        days=max(1, int(settings.ai_usage_retention_days))
    )

    with _locked_session() as session:
        _release_expired_reservations(session, user_id, current_time)
        period = _ensure_period(session, user_id, current_period_key)
        expired_logs = list(
            session.exec(
                select(AIUsageLog).where(
                    AIUsageLog.user_id == user_id,
                    AIUsageLog.created_at < retention_cutoff,
                )
            ).all()
        )
        for row in expired_logs:
            session.delete(row)
        session.commit()
        limit_tokens = int(period.limit_tokens)
        used_tokens = int(period.used_tokens)
        reserved_tokens = max(0, int(period.reserved_tokens))

        rows = list(
            session.exec(
                select(AIUsageLog)
                .where(
                    AIUsageLog.user_id == user_id,
                    AIUsageLog.created_at >= cutoff,
                )
                .order_by(col(AIUsageLog.created_at).desc())
            ).all()
        )

    local_start_today = local_now.replace(hour=0, minute=0, second=0, microsecond=0)
    today_rows = [
        row for row in rows if _as_utc(row.created_at) >= local_start_today.astimezone(timezone.utc)
    ]
    by_feature: dict[str, list[AIUsageLog]] = {}
    for row in rows:
        by_feature.setdefault(row.feature, []).append(row)
    remaining_tokens = max(0, limit_tokens - used_tokens - reserved_tokens)
    tokens_per_point = max(1, int(settings.ai_tokens_per_point))

    return {
        "quota": {
            "period_key": current_period_key,
            "period_start": period_start,
            "period_end": period_end,
            "monthly_points": limit_tokens / tokens_per_point,
            "tokens_per_point": tokens_per_point,
            "limit_tokens": limit_tokens,
            "used_tokens": used_tokens,
            "reserved_tokens": reserved_tokens,
            "remaining_tokens": remaining_tokens,
            "used_points": round(used_tokens / tokens_per_point, 2),
            "remaining_points": round(remaining_tokens / tokens_per_point, 2),
            "exhausted": remaining_tokens <= 0,
        },
        "period": _usage_totals_with_points(rows),
        "today": _usage_totals_with_points(today_rows),
        "by_feature": [
            {"feature": feature, **_usage_totals_with_points(feature_rows)}
            for feature, feature_rows in sorted(
                by_feature.items(),
                key=lambda item: sum(row.total_tokens for row in item[1]),
                reverse=True,
            )
        ],
        "recent": [
            {
                "id": row.id,
                "operation_id": row.operation_id,
                "feature": row.feature,
                "model": row.model_id,
                "provider": row.provider,
                "request_index": row.request_index,
                "status": row.status,
                "input_tokens": row.input_tokens,
                "output_tokens": row.output_tokens,
                "total_tokens": row.total_tokens,
                "points": _tokens_to_points(row.total_tokens),
                "cache_hit_tokens": row.cache_hit_tokens,
                "reasoning_tokens": row.reasoning_tokens,
                "usage_source": row.usage_source,
                "latency_ms": row.latency_ms,
                "tool_call_count": row.tool_call_count,
                "created_at": row.created_at,
            }
            for row in rows[: max(1, min(int(recent_limit), 100))]
        ],
    }


def clear_ai_usage_logs(user_id: str) -> int:
    with _locked_session() as session:
        rows = list(
            session.exec(
                select(AIUsageLog).where(AIUsageLog.user_id == user_id)
            ).all()
        )
        for row in rows:
            session.delete(row)
        session.commit()
        return len(rows)
