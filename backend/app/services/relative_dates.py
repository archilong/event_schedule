from datetime import datetime, timedelta, tzinfo
import re
from zoneinfo import ZoneInfo


EARLY_MORNING_CUTOFF_HOUR = 6


def _resolve_zone(timezone_or_name: str | tzinfo | None) -> tzinfo:
    if isinstance(timezone_or_name, tzinfo):
        return timezone_or_name
    return ZoneInfo(timezone_or_name or "Asia/Shanghai")


def is_early_morning(value: datetime, timezone_name: str | tzinfo = "Asia/Shanghai") -> bool:
    """Return whether a local timestamp falls in the early-morning window."""
    local_zone = _resolve_zone(timezone_name)
    local_value = value.astimezone(local_zone) if value.tzinfo else value.replace(tzinfo=local_zone)
    return local_value.hour < EARLY_MORNING_CUTOFF_HOUR


def adjust_event_datetime(
    value: datetime,
    reference_time: datetime,
    *,
    timezone_name: str | tzinfo = "Asia/Shanghai",
    source_text: str = "",
    require_tomorrow_keyword: bool = True,
) -> datetime:
    """Apply early-morning relative-day correction for event deadlines/starts."""
    if not is_early_morning(reference_time, timezone_name):
        return value
    if require_tomorrow_keyword and not has_tomorrow_keyword(source_text):
        return value
    if has_explicit_date(source_text):
        return value
    local_zone = _resolve_zone(timezone_name)
    reference_local = (
        reference_time.astimezone(local_zone)
        if reference_time.tzinfo
        else reference_time.replace(tzinfo=local_zone)
    )
    value_local = value.astimezone(local_zone) if value.tzinfo else value.replace(tzinfo=local_zone)
    tomorrow = reference_local.date() + timedelta(days=1)
    if value_local.date() != tomorrow:
        return value
    adjusted_local = value_local.replace(
        year=reference_local.year,
        month=reference_local.month,
        day=reference_local.day,
    )
    return adjusted_local.astimezone(value.tzinfo) if value.tzinfo else adjusted_local.replace(tzinfo=None)


def shift_event_datetime(
    value: datetime,
    reference_time: datetime,
    *,
    timezone_name: str | tzinfo = "Asia/Shanghai",
    source_text: str = "",
    require_tomorrow_keyword: bool = True,
) -> datetime:
    """Correction used by LLM tool calls: early-morning “tomorrow” means today."""
    return adjust_event_datetime(
        value,
        reference_time,
        timezone_name=timezone_name,
        source_text=source_text,
        require_tomorrow_keyword=require_tomorrow_keyword,
    )


def has_explicit_date(text: str) -> bool:
    return bool(
        re.search(
            r"(?:\d{4}\s*[-/年]\s*\d{1,2}|\d{1,2}\s*月\s*\d{1,2}|(?<!\d)(?:0?[1-9]|1[0-2])\s*[-/]\s*(?:0?[1-9]|[12]\d|3[01])(?!\d))",
            text,
        )
    )


def has_tomorrow_keyword(text: str) -> bool:
    return "明天" in text or "明日" in text
