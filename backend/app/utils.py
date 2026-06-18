import json
import secrets
from hashlib import pbkdf2_hmac
from datetime import datetime, time, timezone
from zoneinfo import ZoneInfo

from app.models import Event, EventStatus


def dumps_json(value: object) -> str:
    return json.dumps(value, ensure_ascii=False)


def loads_json(value: str | None, default: object) -> object:
    if not value:
        return default
    try:
        return json.loads(value)
    except json.JSONDecodeError:
        return default


def ensure_aware(dt: datetime) -> datetime:
    if dt.tzinfo is None:
        return dt.replace(tzinfo=timezone.utc)
    return dt


def now_utc() -> datetime:
    return datetime.now(timezone.utc)


def remaining_seconds(event: Event, now: datetime | None = None) -> int:
    if event.status == EventStatus.done:
        return 0
    current = now or now_utc()
    return int((ensure_aware(event.deadline_at) - current).total_seconds())


def urgency_for(event: Event, now: datetime | None = None) -> tuple[str, int]:
    if event.status == EventStatus.done:
        return ("已完成", 0)
    if event.status == EventStatus.archived:
        return ("已归档", 0)

    current = now or now_utc()
    deadline = ensure_aware(event.deadline_at)
    seconds = int((deadline - current).total_seconds())

    if seconds < 0:
        return ("已逾期", 100000000 + abs(seconds))
    if seconds <= 6 * 3600:
        return ("6小时内", 90000000 - seconds)
    if seconds <= 24 * 3600:
        return ("24小时内", 80000000 - seconds)
    if deadline.date() == current.date():
        return ("今日截止", 75000000 - seconds)
    if seconds <= 3 * 24 * 3600:
        return ("3天内", 70000000 - seconds)
    if seconds <= 7 * 24 * 3600:
        return ("7天内", 60000000 - seconds)
    return ("稳定", 10000000 - min(seconds, 10000000))


def end_of_day(dt: datetime, timezone_name: str) -> datetime:
    zone = ZoneInfo(timezone_name)
    local = dt.astimezone(zone) if dt.tzinfo else dt.replace(tzinfo=zone)
    return datetime.combine(local.date(), time(23, 59, 0), tzinfo=zone)


def hash_password(password: str, salt: str | None = None) -> str:
    active_salt = salt or secrets.token_hex(16)
    digest = pbkdf2_hmac("sha256", password.encode("utf-8"), active_salt.encode("utf-8"), 120_000).hex()
    return f"{active_salt}${digest}"


def verify_password(password: str, password_hash: str) -> bool:
    try:
        salt, digest = password_hash.split("$", 1)
    except ValueError:
        return False
    expected = hash_password(password, salt).split("$", 1)[1]
    return secrets.compare_digest(expected, digest)
