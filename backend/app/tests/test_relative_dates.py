from datetime import datetime, timezone
from zoneinfo import ZoneInfo

from app.services import ai, event_butler
from app.services.relative_dates import is_early_morning


def test_early_morning_tomorrow_is_treated_as_today():
    source = datetime(2026, 12, 20, 18, 30, tzinfo=timezone.utc)
    assert is_early_morning(source, "Asia/Shanghai")
    drafts = ai.rule_based_extract("明天下午3点前提交报告", source)
    assert len(drafts) == 1
    assert drafts[0].deadline_at.astimezone(ZoneInfo("Asia/Shanghai")).day == 21


def test_non_early_morning_tomorrow_stays_tomorrow():
    source = datetime(2026, 12, 21, 1, 30, tzinfo=timezone.utc)
    assert not is_early_morning(source, "Asia/Shanghai")
    drafts = ai.rule_based_extract("明天下午3点前提交报告", source)
    assert drafts[0].deadline_at.astimezone(ZoneInfo("Asia/Shanghai")).day == 22


def test_explicit_date_is_not_shifted_by_early_morning_rule():
    source = datetime(2026, 12, 20, 18, 30, tzinfo=timezone.utc)
    drafts = ai.rule_based_extract("明天（2026-12-22）下午3点前提交报告", source)
    assert drafts[0].deadline_at.astimezone(ZoneInfo("Asia/Shanghai")).day == 22


def test_butler_create_event_collector_applies_early_morning_rule():
    source = datetime(2026, 12, 20, 18, 30, tzinfo=timezone.utc)
    collector = event_butler.CreatedEventCollector(
        ZoneInfo("Asia/Shanghai"),
        source,
        "明天下午3点提醒我提交报告",
    )
    result = collector.create_event(
        title="提交报告",
        deadline_at="2026-12-22T15:00:00+08:00",
    )
    assert result["deadline_at"].startswith("2026-12-21T15:00:00")


def test_butler_create_event_collector_keeps_explicit_date():
    source = datetime(2026, 12, 20, 18, 30, tzinfo=timezone.utc)
    collector = event_butler.CreatedEventCollector(
        ZoneInfo("Asia/Shanghai"),
        source,
        "明天（2026-12-22）下午3点提交报告",
    )
    result = collector.create_event(
        title="提交报告",
        deadline_at="2026-12-22T15:00:00+08:00",
    )
    assert result["deadline_at"].startswith("2026-12-22T15:00:00")


def test_butler_create_event_collector_only_rewrites_tomorrow_date():
    source = datetime(2026, 12, 20, 18, 30, tzinfo=timezone.utc)
    collector = event_butler.CreatedEventCollector(
        ZoneInfo("Asia/Shanghai"),
        source,
        "后天下午3点提醒我提交报告",
    )
    result = collector.create_event(
        title="提交报告",
        deadline_at="2026-12-22T15:00:00+08:00",
    )
    assert result["deadline_at"].startswith("2026-12-22T15:00:00")


def test_butler_create_event_collector_does_not_rewrite_explicit_dates():
    source = datetime(2026, 12, 20, 18, 30, tzinfo=timezone.utc)
    collector = event_butler.CreatedEventCollector(
        ZoneInfo("Asia/Shanghai"),
        source,
        "把截止时间改到2026-12-22下午3点",
    )
    result = collector.create_event(
        title="提交报告",
        deadline_at="2026-12-22T15:00:00+08:00",
    )
    assert result["deadline_at"].startswith("2026-12-22T15:00:00")


def test_butler_create_event_collector_rewrites_early_morning_tomorrow_with_time():
    source = datetime(2026, 12, 20, 18, 30, tzinfo=timezone.utc)
    collector = event_butler.CreatedEventCollector(
        ZoneInfo("Asia/Shanghai"),
        source,
        "明天 15:00 前提交报告",
    )
    result = collector.create_event(
        title="提交报告",
        deadline_at="2026-12-22T15:00:00+08:00",
    )
    assert result["deadline_at"].startswith("2026-12-21T15:00:00")


def test_image_model_output_can_use_evidence_to_apply_early_morning_rule():
    source = datetime(2026, 12, 20, 18, 30, tzinfo=timezone.utc)
    drafts = ai.drafts_from_model_output(
        {
            "events": [
                {
                    "title": "提交报告",
                    "deadline_at": "2026-12-22T15:00:00+08:00",
                    "evidence": [{"field": "deadline_at", "quote": "明天下午3点前提交"}],
                }
            ]
        }
    )
    ai._adjust_model_drafts_for_early_morning(drafts, "", source)
    assert drafts[0].deadline_at.astimezone(ZoneInfo("Asia/Shanghai")).day == 21
    assert "已将“明天”按今天处理" in drafts[0].warnings[0]
