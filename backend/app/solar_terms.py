from datetime import datetime
import math
from zoneinfo import ZoneInfo

from app.config import get_settings
from app.solar_terms_table import SOLAR_TERM_DAY_TABLE


SOLAR_TERM_KEYS = (
    "solar-term-xiaohan",
    "solar-term-dahan",
    "solar-term-lichun",
    "solar-term-yushui",
    "solar-term-jingzhe",
    "solar-term-chunfen",
    "solar-term-qingming",
    "solar-term-guyu",
    "solar-term-lixia",
    "solar-term-xiaoman",
    "solar-term-mangzhong",
    "solar-term-xiazhi",
    "solar-term-xiaoshu",
    "solar-term-dashu",
    "solar-term-liqiu",
    "solar-term-chushu",
    "solar-term-bailu",
    "solar-term-qiufen",
    "solar-term-hanlu",
    "solar-term-shuangjiang",
    "solar-term-lidong",
    "solar-term-xiaoxue",
    "solar-term-daxue",
    "solar-term-dongzhi",
)

_SOLAR_TERM_INDEX_BY_KEY = {
    key: index + 1
    for index, key in enumerate(SOLAR_TERM_KEYS)
}


def solar_term_day(year: int, index: int) -> int | None:
    if year < 1900 or year > 2100 or index < 1 or index > 24:
        return None
    row = SOLAR_TERM_DAY_TABLE[year - 1900]
    infos = [
        str(int(row[offset:offset + 5], 16))
        for offset in range(0, 30, 5)
    ]
    days: list[str] = []
    for info in infos:
        days.extend((info[0:1], info[1:3], info[3:4], info[4:6]))
    try:
        day = int(days[index - 1])
    except (IndexError, ValueError):
        return None
    return day if 1 <= day <= 31 else None


def solar_term_month_day(builtin_key: str | None, year: int) -> tuple[int, int] | None:
    if not builtin_key:
        return None
    index = _SOLAR_TERM_INDEX_BY_KEY.get(builtin_key)
    if not index:
        return None
    day = solar_term_day(year, index)
    if day is None:
        return None
    return math.ceil(index / 2), day


def resolve_holiday_month_day(
    builtin_key: str | None,
    month: int,
    day: int,
    *,
    year: int | None = None,
) -> tuple[int, int]:
    resolved_year = year
    if resolved_year is None:
        resolved_year = datetime.now(ZoneInfo(get_settings().app_timezone)).year
    resolved = solar_term_month_day(builtin_key, resolved_year)
    return resolved or (month, day)
