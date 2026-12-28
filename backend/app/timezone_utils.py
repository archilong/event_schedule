from __future__ import annotations

from datetime import datetime, timezone
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError


DEFAULT_TIMEZONE = "Asia/Shanghai"


def normalize_timezone_name(value: str | None, fallback: str = DEFAULT_TIMEZONE) -> str:
    raw = (value or "").strip()
    if not raw:
        raw = fallback
    try:
        ZoneInfo(raw)
        return raw
    except (ZoneInfoNotFoundError, ValueError, KeyError):
        try:
            ZoneInfo(fallback)
            return fallback
        except Exception:
            return DEFAULT_TIMEZONE


def resolve_zone(value: str | None, fallback: str = DEFAULT_TIMEZONE) -> ZoneInfo:
    return ZoneInfo(normalize_timezone_name(value, fallback))


def coerce_utc(value: datetime | None, *, default_zone: str = DEFAULT_TIMEZONE) -> datetime | None:
    """Treat naive datetimes as belonging to default_zone, then convert to UTC."""
    if value is None:
        return None
    zone = resolve_zone(default_zone)
    aware = value.replace(tzinfo=zone) if value.tzinfo is None else value
    return aware.astimezone(timezone.utc)


def format_local_iso(value: datetime | None, timezone_name: str) -> str | None:
    utc_value = coerce_utc(value)
    if utc_value is None:
        return None
    return utc_value.astimezone(resolve_zone(timezone_name)).isoformat()


def local_day_key(value: datetime | None, timezone_name: str) -> str | None:
    utc_value = coerce_utc(value)
    if utc_value is None:
        return None
    return utc_value.astimezone(resolve_zone(timezone_name)).strftime("%Y-%m-%d")
