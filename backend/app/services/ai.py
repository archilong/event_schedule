import base64
import json
import re
from datetime import datetime, timedelta, timezone
from typing import Any
from zoneinfo import ZoneInfo

import httpx
from sqlmodel import Session, select

from app.config import get_settings
from app.model_capabilities import normalize_model_capabilities
from app.models import ModelProfile, Priority
from app.schemas import ExtractedEventDraft
from app.services.ai_usage import post_chat_completion
from app.services.http_client import get_http_client
from app.services.relative_dates import (
    adjust_event_datetime,
    has_explicit_date,
    has_tomorrow_keyword,
    is_early_morning,
)
from app.timezone_utils import normalize_timezone_name


SYSTEM_PROMPT = """你是一个中文事件日程抽取引擎。你的任务是从聊天通知、文档内容或语音转写中抽取需要创建日程的事件。

只输出 JSON，不要输出 Markdown。JSON schema:
{
  "events": [
    {
      "title": "事件名称",
      "issued_at": "ISO-8601 datetime or null",
      "deadline_at": "ISO-8601 datetime or null",
      "start_at": "ISO-8601 datetime or null",
      "tag_suggestion": {"parent": "生活|学习|工作|家务|其他", "child": "可选子标签或 null"},
      "priority": "low|normal|high|urgent",
      "location": "地点或 null",
      "participants": ["相关人员"],
      "notes": "补充说明",
      "confidence": {"title": 0.0, "issued_at": 0.0, "deadline_at": 0.0, "tag": 0.0},
      "evidence": [{"field": "deadline_at", "quote": "来源原文片段"}],
      "warnings": ["不确定之处"]
    }
  ]
}

规则：
- 不确定时返回 null 和 warning，不要编造。
- 相对日期必须基于用户提供的 source_time 解析。
- 如果 source_time 是凌晨（00:00-05:59），用户说的“明天”通常实际指当天，应按 source_time 的当天处理，并写入 warnings。
- 如果只有日期没有具体时间，默认当天 23:59，并在 warnings 说明。
- 如果文本不是事件通知，返回 {"events": []}。
- 一段内容有多个事件时返回多个 event。
"""


class LLMUnavailable(RuntimeError):
    pass


def get_default_profile(session: Session, user_id: str, profile_id: str | None = None) -> ModelProfile | None:
    if profile_id:
        profile = session.get(ModelProfile, profile_id)
        return profile if profile and profile.user_id == user_id else None
    profile = session.exec(
        select(ModelProfile).where(ModelProfile.user_id == user_id, ModelProfile.is_default == True)  # noqa: E712
    ).first()
    if profile:
        return profile
    return session.exec(select(ModelProfile).where(ModelProfile.user_id == user_id)).first()


def get_vision_profile(
    session: Session,
    user_id: str,
    preferred_profile_id: str | None = None,
) -> ModelProfile | None:
    """Choose a usable vision profile for image uploads.

    Image uploads must not be trapped on a text-only default model when the
    same account already has a configured vision-capable model. An explicitly
    requested vision profile wins; otherwise prefer the default profile and
    then any configured vision profile.
    """
    preferred = get_default_profile(session, user_id, preferred_profile_id)
    profiles = list(
        session.exec(
            select(ModelProfile).where(ModelProfile.user_id == user_id)
        ).all()
    )
    for profile in profiles:
        normalize_model_capabilities(profile)
    if preferred is not None:
        normalize_model_capabilities(preferred)
    if session.dirty:
        session.commit()
    if (
        preferred
        and preferred.supports_vision
        and preferred.supports_text
        and preferred.api_key
    ):
        return preferred

    candidates = [
        profile
        for profile in profiles
        if profile.supports_vision
        and profile.supports_text
        and profile.api_key
    ]
    candidates.sort(
        key=lambda profile: (
            bool(profile.is_default),
            bool(profile.system_model_id),
            profile.created_at,
        ),
        reverse=True,
    )
    if candidates:
        return candidates[0]
    return preferred


async def extract_events_with_llm(
    content: str,
    source_time: datetime,
    session: Session,
    user_id: str,
    profile_id: str | None = None,
) -> tuple[list[ExtractedEventDraft], str, bool, list[str]]:
    profile = get_default_profile(session, user_id, profile_id)
    if not profile or not profile.api_key:
        drafts = rule_based_extract(content, source_time)
        return drafts, "", True, ["未配置模型 API Key，已使用本地规则解析作为 fallback。"]

    return await extract_events_with_profile(content, source_time, profile)


async def extract_events_with_profile(
    content: str,
    source_time: datetime,
    profile: ModelProfile,
    timezone_name: str | None = None,
) -> tuple[list[ExtractedEventDraft], str, bool, list[str]]:
    tz_name = normalize_timezone_name(timezone_name, get_settings().app_timezone)
    if not profile.api_key:
        drafts = rule_based_extract(content, source_time, tz_name)
        return drafts, "", True, ["未配置模型 API Key，已使用本地规则解析作为 fallback。"]

    zone = ZoneInfo(tz_name)
    local_source_time = source_time.astimezone(zone) if source_time.tzinfo else source_time.replace(tzinfo=zone)
    user_prompt = {
        "source_time": local_source_time.isoformat(),
        "timezone": tz_name,
        "content": content,
    }

    return await _extract_drafts_from_messages(
        profile,
        [
            {"role": "system", "content": SYSTEM_PROMPT},
            {"role": "user", "content": json.dumps(user_prompt, ensure_ascii=False)},
        ],
        fallback_content=content,
        source_time=source_time,
        timezone_name=tz_name,
    )


async def extract_events_from_image_with_llm(
    image_bytes: bytes,
    mime_type: str,
    source_time: datetime,
    session: Session,
    user_id: str,
    profile_id: str | None = None,
) -> tuple[list[ExtractedEventDraft], str, bool, list[str]]:
    profile = get_default_profile(session, user_id, profile_id)
    return await extract_events_from_image_with_profile(
        image_bytes,
        mime_type,
        source_time,
        profile,
    )


async def extract_events_from_image_with_profile(
    image_bytes: bytes,
    mime_type: str,
    source_time: datetime,
    profile: ModelProfile | None,
    timezone_name: str | None = None,
) -> tuple[list[ExtractedEventDraft], str, bool, list[str]]:
    if not profile or not profile.api_key:
        return [], "", True, ["未配置可用的图片识别模型 API Key。"]
    if not profile.supports_vision:
        return [], "", True, [f"{profile.name} 未启用原生图片识别能力。"]

    tz_name = normalize_timezone_name(timezone_name, get_settings().app_timezone)
    zone = ZoneInfo(tz_name)
    local_source_time = source_time.astimezone(zone) if source_time.tzinfo else source_time.replace(tzinfo=zone)
    image_data = base64.b64encode(image_bytes).decode("ascii")
    instruction = {
        "source_time": local_source_time.isoformat(),
        "timezone": tz_name,
        "instruction": "识别图片中的通知、日程和截止时间，并按系统要求抽取事件。",
    }
    messages = [
        {"role": "system", "content": SYSTEM_PROMPT},
        {
            "role": "user",
            "content": [
                {"type": "text", "text": json.dumps(instruction, ensure_ascii=False)},
                {
                    "type": "image_url",
                    "image_url": {"url": f"data:{mime_type or 'image/jpeg'};base64,{image_data}"},
                },
            ],
        },
    ]
    return await _extract_drafts_from_messages(
        profile,
        messages,
        fallback_content=None,
        source_time=source_time,
        timezone_name=timezone_name,
    )


async def transcribe_audio_with_llm(
    audio_bytes: bytes,
    audio_format: str,
    profile: ModelProfile,
) -> tuple[str, list[str]]:
    if not profile.api_key:
        return "", ["未配置可用的音频识别模型 API Key。"]
    if not profile.supports_audio:
        return "", [f"{profile.name} 未启用原生音频识别能力。"]

    normalized_format = audio_format.lower().lstrip(".") or "wav"
    audio_data = base64.b64encode(audio_bytes).decode("ascii")
    messages = [
        {"role": "system", "content": "你是语音转写引擎。请只返回语音中的原文，不要总结，不要输出 Markdown。"},
        {
            "role": "user",
            "content": [
                {"type": "text", "text": "请完整转写这段音频。"},
                {
                    "type": "input_audio",
                    "input_audio": {"data": audio_data, "format": normalized_format},
                },
            ],
        },
    ]
    try:
        transcript = await _post_chat_completion(
            profile,
            messages,
            json_response=False,
            feature="audio_transcription",
        )
    except Exception as exc:
        return "", [f"模型原生音频识别失败：{_format_model_error(exc)}"]
    if not transcript.strip():
        return "", ["模型未返回语音转写内容。"]
    return transcript.strip(), []


async def _extract_drafts_from_messages(
    profile: ModelProfile,
    messages: list[dict[str, Any]],
    fallback_content: str | None,
    source_time: datetime,
    timezone_name: str | None = None,
) -> tuple[list[ExtractedEventDraft], str, bool, list[str]]:
    try:
        raw = await _post_chat_completion(profile, messages, json_response=True)
    except Exception as exc:
        if fallback_content is not None:
            drafts = rule_based_extract(fallback_content, source_time, timezone_name)
            return drafts, "", True, [f"模型调用失败，已使用本地规则解析：{_format_model_error(exc)}"]
        return [], "", True, [f"模型图片识别失败：{_format_model_error(exc)}"]

    try:
        parsed = json.loads(raw)
    except json.JSONDecodeError:
        parsed = _extract_json_object(raw)

    drafts = drafts_from_model_output(parsed)
    if not drafts:
        if fallback_content is not None:
            drafts = rule_based_extract(fallback_content, source_time, timezone_name)
            return drafts, raw, True, ["模型未返回可创建事件，已尝试本地规则解析。"]
        return [], raw, True, ["模型完成了图片识别，但没有返回可创建事件。"]
    if fallback_content is not None:
        _apply_rule_deadline_corrections(drafts, fallback_content, source_time, timezone_name)
    else:
        _adjust_model_drafts_for_early_morning(drafts, "", source_time, timezone_name)
    return drafts, raw, False, []


async def _post_chat_completion(
    profile: ModelProfile,
    messages: list[dict[str, Any]],
    json_response: bool,
    *,
    feature: str = "event_extract",
) -> str:
    payload: dict[str, Any] = {
        "model": profile.model_id,
        "messages": messages,
        "max_tokens": 4_096,
    }
    payload.update(_chat_completion_options(profile))
    if json_response and profile.supports_json:
        payload["response_format"] = {"type": "json_object"}

    data = await post_chat_completion(
        profile,
        payload,
        client=get_http_client(),
        feature=feature,
    )
    return _message_content_text(data["choices"][0]["message"].get("content"))


def _message_content_text(content: Any) -> str:
    if isinstance(content, str):
        return content
    if isinstance(content, list):
        return "\n".join(
            str(item.get("text", ""))
            for item in content
            if isinstance(item, dict) and item.get("text")
        )
    return str(content or "")


def _chat_completion_options(profile: ModelProfile) -> dict[str, Any]:
    provider = profile.provider.lower()
    model_id = profile.model_id.lower()
    if provider in {"moonshot", "kimi"}:
        options: dict[str, Any] = {}
        if "kimi-k2.6" in model_id or "kimi-k2.5" in model_id:
            options["thinking"] = {"type": "disabled"}
            return options
        options["temperature"] = profile.temperature
        return options
    return {"temperature": profile.temperature}


def _format_model_error(exc: Exception) -> str:
    if isinstance(exc, httpx.HTTPStatusError):
        response_text = exc.response.text.strip()
        if len(response_text) > 600:
            response_text = response_text[:600] + "..."
        return f"HTTP {exc.response.status_code} {response_text or exc.response.reason_phrase}"
    return str(exc)


def drafts_from_model_output(parsed: dict[str, Any]) -> list[ExtractedEventDraft]:
    events = parsed.get("events", [])
    if not isinstance(events, list):
        return []

    drafts: list[ExtractedEventDraft] = []
    for item in events:
        if not isinstance(item, dict):
            continue
        deadline = _parse_datetime(item.get("deadline_at"))
        issued = _parse_datetime(item.get("issued_at"))
        start = _parse_datetime(item.get("start_at"))
        confidence = item.get("confidence") if isinstance(item.get("confidence"), dict) else {}
        warnings = item.get("warnings") if isinstance(item.get("warnings"), list) else []
        evidence = item.get("evidence") if isinstance(item.get("evidence"), list) else []
        participants = item.get("participants") if isinstance(item.get("participants"), list) else []
        priority = item.get("priority") or Priority.normal
        if priority not in {p.value for p in Priority}:
            priority = Priority.normal

        drafts.append(
            ExtractedEventDraft(
                title=str(item.get("title") or "未命名事件"),
                issued_at=issued,
                deadline_at=deadline,
                start_at=start,
                tag_suggestion=item.get("tag_suggestion") if isinstance(item.get("tag_suggestion"), dict) else None,
                priority=Priority(priority),
                location=item.get("location"),
                participants=[str(p) for p in participants],
                notes=item.get("notes"),
                confidence={str(k): float(v) for k, v in confidence.items() if _is_number(v)},
                evidence=[e for e in evidence if isinstance(e, dict)],
                warnings=[str(w) for w in warnings],
                can_create=bool(deadline),
            )
        )
    return drafts


def rule_based_extract(content: str, source_time: datetime, timezone_name: str | None = None) -> list[ExtractedEventDraft]:
    text = " ".join(content.split())
    if not text:
        return []

    deadline = _find_deadline(text, source_time, timezone_name)
    title = _make_title(text)
    tag = _guess_tag(text)
    warnings: list[str] = []
    if not deadline:
        deadline = _default_day_end(source_time, timezone_name)
        warnings.append("未识别到具体日期，已暂按今天 23:59，请在创建前确认或修改。")
    elif not _has_explicit_time_hint(text):
        warnings.append("原文没有说明具体时间，已默认截止时间为当天 23:59。")

    issued_at = source_time
    confidence = {
        "title": 0.55,
        "issued_at": 0.5,
        "deadline_at": 0.62 if _has_explicit_date_hint(text) else 0.3,
        "tag": 0.45,
    }
    return [
        ExtractedEventDraft(
            title=title,
            issued_at=issued_at,
            deadline_at=deadline,
            start_at=issued_at,
            tag_suggestion=tag,
            priority=_priority_from_deadline(deadline, source_time),
            confidence=confidence,
            evidence=[{"field": "deadline_at", "quote": text[:160]}] if deadline else [],
            warnings=warnings,
            can_create=bool(deadline),
        )
    ]


def _apply_rule_deadline_corrections(
    drafts: list[ExtractedEventDraft],
    content: str,
    source_time: datetime,
    timezone_name: str | None = None,
) -> None:
    tz_name = normalize_timezone_name(timezone_name, get_settings().app_timezone)
    text = " ".join(content.split())
    rule_deadline = _find_deadline(text, source_time, tz_name)
    has_date_hint = _has_explicit_date_hint(text)
    has_time_hint = _has_explicit_time_hint(text)
    if not rule_deadline:
        fallback_deadline = _default_day_end(source_time, tz_name)
        for draft in drafts:
            if not draft.deadline_at:
                draft.deadline_at = fallback_deadline
                draft.can_create = True
            draft.warnings.append("未识别到具体日期，已暂按今天 23:59，请在创建前确认或修改。")
            draft.confidence["deadline_at"] = min(float(draft.confidence.get("deadline_at", 0.3) or 0.3), 0.3)
        return

    for draft in drafts:
        if not draft.deadline_at:
            draft.deadline_at = adjust_event_datetime(
                rule_deadline,
                source_time,
                timezone_name=tz_name,
                source_text=text,
                require_tomorrow_keyword=False,
            )
            draft.can_create = True
            draft.warnings.append("已根据原文明确时间补全截止时间。")
            if has_date_hint and not has_time_hint:
                draft.warnings.append("原文没有说明具体时间，已默认截止时间为当天 23:59。")
            if has_tomorrow_keyword(text):
                if is_early_morning(source_time, tz_name):
                    draft.warnings.append("当前处于凌晨，已将“明天”按今天处理。")
            continue
        model_deadline = _ensure_aware(draft.deadline_at)
        normalized_rule = _ensure_aware(rule_deadline)
        early_morning_tomorrow = (
            is_early_morning(source_time, tz_name)
            and has_tomorrow_keyword(text)
            and not has_explicit_date(text)
        )
        adjusted_model_deadline = adjust_event_datetime(
            model_deadline,
            source_time,
            timezone_name=tz_name,
            source_text=text,
            require_tomorrow_keyword=True,
        )
        local_zone = ZoneInfo(tz_name)
        if adjusted_model_deadline != model_deadline:
            draft.deadline_at = adjusted_model_deadline
            draft.warnings.append("当前处于凌晨，已将“明天”按今天处理。")
            draft.can_create = True
        elif (
            early_morning_tomorrow
            and normalized_rule.astimezone(local_zone).date() != model_deadline.astimezone(local_zone).date()
        ):
            draft.deadline_at = rule_deadline
            draft.warnings.append("当前处于凌晨，已将“明天”按今天处理。")
            draft.can_create = True
            continue
        if (
            (has_time_hint or (has_date_hint and not has_time_hint))
            and model_deadline.date() == normalized_rule.date()
            and abs((model_deadline - normalized_rule).total_seconds()) >= 3600
        ):
            draft.deadline_at = rule_deadline
            draft.can_create = True
            if has_time_hint:
                draft.warnings.append("模型返回时间与原文明确时间不一致，已按原文修正。")
            else:
                draft.warnings.append("原文没有说明具体时间，已默认截止时间为当天 23:59。")
            deadline_confidence = float(draft.confidence.get("deadline_at", 0.0) or 0.0)
            draft.confidence["deadline_at"] = max(deadline_confidence, 0.82)


def _find_deadline(text: str, source_time: datetime, timezone_name: str | None = None) -> datetime | None:
    tz_name = normalize_timezone_name(timezone_name, get_settings().app_timezone)
    zone = ZoneInfo(tz_name)
    base = source_time.astimezone(zone) if source_time.tzinfo else source_time.replace(tzinfo=zone)

    patterns = [
        r"(?P<month>\d{1,2})\s*月\s*(?P<day>\d{1,2})\s*[日号]?(?:\s*(?P<hour>\d{1,2})[:：点时](?P<minute>\d{1,2})?)?",
        r"(?P<year>\d{4})[-/年](?P<month>\d{1,2})[-/月](?P<day>\d{1,2})(?:[日号]?\s*(?P<hour>\d{1,2})[:：点时](?P<minute>\d{1,2})?)?",
    ]
    for pattern in patterns:
        match = re.search(pattern, text)
        if not match:
            continue
        year = int(match.groupdict().get("year") or base.year)
        month = int(match.group("month"))
        day = int(match.group("day"))
        hour = int(match.groupdict().get("hour") or 23)
        minute = int(match.groupdict().get("minute") or 59)
        try:
            deadline = datetime(year, month, day, hour, minute, tzinfo=zone)
            if deadline < base - timedelta(days=180) and not match.groupdict().get("year"):
                deadline = deadline.replace(year=year + 1)
            return deadline.astimezone(timezone.utc)
        except ValueError:
            continue

    weekday_map = {
        "周一": 0,
        "星期一": 0,
        "周二": 1,
        "星期二": 1,
        "周三": 2,
        "星期三": 2,
        "周四": 3,
        "星期四": 3,
        "周五": 4,
        "星期五": 4,
        "周六": 5,
        "星期六": 5,
        "周日": 6,
        "星期日": 6,
        "周天": 6,
        "星期天": 6,
    }
    for label, weekday in weekday_map.items():
        if label in text:
            days = (weekday - base.weekday()) % 7
            if "下" in text[max(0, text.find(label) - 2) : text.find(label)]:
                days = days + 7 if days == 0 else days
            hour, minute = _find_time(text)
            target = base + timedelta(days=days)
            return target.replace(hour=hour, minute=minute, second=0, microsecond=0).astimezone(timezone.utc)

    relative = {
        "今天": 0,
        "今日": 0,
        "明天": 1,
        "明日": 1,
        "后天": 2,
    }
    for label, offset in relative.items():
        if label in text:
            hour, minute = _find_time(text)
            if label in {"明天", "明日"} and base.hour < 6:
                offset = 0
            target = base + timedelta(days=offset)
            return target.replace(hour=hour, minute=minute, second=0, microsecond=0).astimezone(timezone.utc)

    return None


def _find_time(text: str) -> tuple[int, int]:
    match = re.search(r"(?P<period>凌晨|早上|上午|中午|下午|晚上|晚)?\s*(?P<hour>\d{1,2})\s*[:：点时]\s*(?P<minute>\d{1,2})?", text)
    if match:
        hour = int(match.group("hour"))
        minute = int(match.group("minute") or 0)
        return _normalize_hour(hour, match.group("period")), minute

    chinese_hour = r"(?P<hour>零|〇|一|二|两|三|四|五|六|七|八|九|十|十一|十二|十三|十四|十五|十六|十七|十八|十九|二十|二十一|二十二|二十三|二十四)"
    chinese_minute = r"(?P<minute>半|一刻|三刻|零|〇|一|二|两|三|四|五|六|七|八|九|十|十一|十二|十三|十四|十五|十六|十七|十八|十九|二十|二十一|二十二|二十三|二十四|二十五|二十六|二十七|二十八|二十九|三十|三十一|三十二|三十三|三十四|三十五|三十六|三十七|三十八|三十九|四十|四十一|四十二|四十三|四十四|四十五|四十六|四十七|四十八|四十九|五十|五十一|五十二|五十三|五十四|五十五|五十六|五十七|五十八|五十九)"
    match = re.search(rf"(?P<period>凌晨|早上|上午|中午|下午|晚上|晚)?\s*{chinese_hour}\s*(?:点|时)(?:\s*{chinese_minute}\s*(?:分)?)?", text)
    if match:
        hour = _parse_chinese_number(match.group("hour"))
        minute = _parse_chinese_minute(match.groupdict().get("minute"))
        return _normalize_hour(hour, match.group("period")), minute

    if "上午" in text:
        return 10, 0
    if "下午" in text:
        return 15, 0
    if "晚上" in text or "晚" in text:
        return 20, 0
    return 23, 59


def _has_explicit_time_hint(text: str) -> bool:
    if re.search(r"(凌晨|早上|上午|中午|下午|晚上|晚)?\s*\d{1,2}\s*[:：点时]\s*\d{0,2}", text):
        return True
    chinese_hour = r"(零|〇|一|二|两|三|四|五|六|七|八|九|十|十一|十二|十三|十四|十五|十六|十七|十八|十九|二十|二十一|二十二|二十三|二十四)"
    if re.search(rf"(凌晨|早上|上午|中午|下午|晚上|晚)?\s*{chinese_hour}\s*(点|时)", text):
        return True
    return any(period in text for period in ["凌晨", "早上", "上午", "中午", "下午", "晚上"])


def _has_explicit_date_hint(text: str) -> bool:
    if has_explicit_date(text):
        return True
    if any(label in text for label in ["今天", "今日", "明天", "明日", "后天", "周一", "周二", "周三", "周四", "周五", "周六", "周日", "周天", "星期"]):
        return True
    return False


def _adjust_model_drafts_for_early_morning(
    drafts: list[ExtractedEventDraft],
    content: str,
    source_time: datetime,
    timezone_name: str | None = None,
) -> None:
    """Apply the early-morning “tomorrow means today” rule to LLM output."""
    tz_name = normalize_timezone_name(timezone_name, get_settings().app_timezone)
    if not drafts or not is_early_morning(source_time, tz_name):
        return
    if content and not has_tomorrow_keyword(content):
        return
    for draft in drafts:
        evidence_text = " ".join(
            str(item.get("quote") or "")
            for item in draft.evidence
            if isinstance(item, dict)
        )
        if content:
            source_text = content
        elif evidence_text:
            source_text = evidence_text
        else:
            source_text = ""
        if not source_text or not has_tomorrow_keyword(source_text):
            continue
        if has_explicit_date(source_text):
            continue
        if draft.deadline_at is not None:
            adjusted = adjust_event_datetime(
                draft.deadline_at,
                source_time,
                timezone_name=tz_name,
                source_text=source_text,
                require_tomorrow_keyword=True,
            )
            if adjusted != draft.deadline_at:
                draft.deadline_at = adjusted
                draft.can_create = True
                draft.warnings.append("当前处于凌晨，已将“明天”按今天处理。")
        if draft.start_at is not None:
            draft.start_at = adjust_event_datetime(
                draft.start_at,
                source_time,
                timezone_name=tz_name,
                source_text=source_text,
                require_tomorrow_keyword=True,
            )


def _default_day_end(source_time: datetime, timezone_name: str | None = None) -> datetime:
    tz_name = normalize_timezone_name(timezone_name, get_settings().app_timezone)
    zone = ZoneInfo(tz_name)
    base = source_time.astimezone(zone) if source_time.tzinfo else source_time.replace(tzinfo=zone)
    return base.replace(hour=23, minute=59, second=0, microsecond=0).astimezone(timezone.utc)


def _normalize_hour(hour: int, period: str | None) -> int:
    if period in {"下午", "晚上", "晚"} and 1 <= hour < 12:
        return hour + 12
    if period == "中午" and 1 <= hour < 11:
        return hour + 12
    if period == "凌晨" and hour == 12:
        return 0
    return min(max(hour, 0), 23)


def _parse_chinese_minute(value: str | None) -> int:
    if not value:
        return 0
    if value == "半":
        return 30
    if value == "一刻":
        return 15
    if value == "三刻":
        return 45
    return min(_parse_chinese_number(value), 59)


def _parse_chinese_number(value: str) -> int:
    digits = {
        "零": 0,
        "〇": 0,
        "一": 1,
        "二": 2,
        "两": 2,
        "三": 3,
        "四": 4,
        "五": 5,
        "六": 6,
        "七": 7,
        "八": 8,
        "九": 9,
    }
    if value in digits:
        return digits[value]
    if value == "十":
        return 10
    if value.startswith("十"):
        return 10 + digits.get(value[1:], 0)
    if "十" in value:
        left, right = value.split("十", 1)
        return digits.get(left, 0) * 10 + (digits.get(right, 0) if right else 0)
    total = 0
    for char in value:
        total = total * 10 + digits.get(char, 0)
    return total


def _ensure_aware(value: datetime) -> datetime:
    if value.tzinfo:
        return value.astimezone(timezone.utc)
    return value.replace(tzinfo=timezone.utc)


def _make_title(text: str) -> str:
    cleaned = re.sub(r"(请|大家|同学们|各位|务必|需要|于|在|前|截止|提交|完成)", " ", text)
    cleaned = re.sub(r"\s+", " ", cleaned).strip(" ，,。；;")
    if not cleaned:
        return "待办事件"
    return cleaned[:36]


def _guess_tag(text: str) -> dict[str, str | None]:
    if any(word in text for word in ["会议", "项目", "审批", "请假", "汇报", "材料"]):
        return {"parent": "工作", "child": None}
    if any(word in text for word in ["作业", "考试", "课程", "论文", "报名", "学习"]):
        return {"parent": "学习", "child": None}
    if any(word in text for word in ["打扫", "维修", "采购", "做饭", "家"]):
        return {"parent": "家务", "child": None}
    return {"parent": "生活", "child": None}


def _priority_from_deadline(deadline: datetime | None, source_time: datetime) -> Priority:
    if not deadline:
        return Priority.normal
    seconds = (deadline - source_time).total_seconds()
    if seconds <= 24 * 3600:
        return Priority.urgent
    if seconds <= 3 * 24 * 3600:
        return Priority.high
    return Priority.normal


def _parse_datetime(value: Any) -> datetime | None:
    if not value:
        return None
    if isinstance(value, datetime):
        return value
    if not isinstance(value, str):
        return None
    try:
        normalized = value.replace("Z", "+00:00")
        return datetime.fromisoformat(normalized)
    except ValueError:
        return None


def _extract_json_object(raw: str) -> dict[str, Any]:
    start = raw.find("{")
    end = raw.rfind("}")
    if start >= 0 and end > start:
        return json.loads(raw[start : end + 1])
    raise json.JSONDecodeError("No JSON object found", raw, 0)


def _is_number(value: Any) -> bool:
    try:
        float(value)
        return True
    except (TypeError, ValueError):
        return False
