import asyncio
from uuid import uuid4

import pytest
from fastapi.testclient import TestClient
from sqlalchemy.pool import StaticPool
from sqlmodel import Session, SQLModel, create_engine, select

from app import main
from app.models import AIQuotaPeriod, AIUsageLog, ModelProfile, User
from app.services import ai_usage
from app.utils import hash_password


def _engine():
    engine = create_engine(
        "sqlite://",
        connect_args={"check_same_thread": False},
        poolclass=StaticPool,
    )
    SQLModel.metadata.create_all(engine)
    return engine


def _user_and_profile(engine) -> tuple[str, ModelProfile]:
    with Session(engine) as session:
        user = User(username="meter-user", password_hash=hash_password("password"))
        session.add(user)
        session.commit()
        session.refresh(user)
        profile = ModelProfile(
            user_id=user.id,
            name="meter",
            provider="deepseek",
            base_url="https://model.example/v1",
            model_id="deepseek-test",
            api_key="test-key",
        )
        session.add(profile)
        session.commit()
        session.refresh(profile)
        return user.id, profile


def _payload() -> dict:
    return {
        "model": "deepseek-test",
        "messages": [{"role": "user", "content": "你好"}],
        "max_tokens": 500,
    }


def _response(*, usage: dict | None = None) -> dict:
    response = {"choices": [{"message": {"content": "完成"}}]}
    if usage is not None:
        response["usage"] = usage
    return response


def test_provider_usage_is_logged_and_combined_into_monthly_points(monkeypatch):
    engine = _engine()
    monkeypatch.setattr(ai_usage, "engine", engine)
    user_id, profile = _user_and_profile(engine)

    reservation = ai_usage.reserve_ai_request(
        profile,
        _payload(),
        feature="event_butler",
        operation_id="turn-1",
    )
    ai_usage.complete_ai_request(
        reservation,
        profile=profile,
        payload=_payload(),
        response_json=_response(
            usage={
                "prompt_tokens": 6_000,
                "completion_tokens": 1_000,
                "total_tokens": 7_000,
                "prompt_tokens_details": {"cached_tokens": 2_000},
            }
        ),
        latency_ms=123,
        http_status=200,
        status="completed",
    )

    with Session(engine) as session:
        row = session.exec(select(AIUsageLog)).one()
        period = session.exec(
            select(AIQuotaPeriod).where(AIQuotaPeriod.user_id == user_id)
        ).one()
        assert row.usage_source == "provider"
        assert row.input_tokens == 6_000
        assert row.output_tokens == 1_000
        assert row.total_tokens == 7_000
        assert row.cache_hit_tokens == 2_000
        assert row.operation_id == "turn-1"
        assert period.used_tokens == 7_000
        assert period.reserved_tokens == 0

    summary = ai_usage.get_ai_usage_summary(user_id)
    assert summary["quota"]["used_tokens"] == 7_000
    assert summary["quota"]["remaining_tokens"] == 9_993_000
    assert summary["quota"]["used_points"] == 0.7
    assert summary["period"]["cache_hit_tokens"] == 2_000
    assert summary["period"]["points"] == 0.7
    assert summary["today"]["points"] == 0.7
    assert summary["by_feature"][0]["points"] == 0.7
    assert summary["recent"][0]["points"] == 0.7
    assert summary["by_feature"][0]["feature"] == "event_butler"


def test_missing_provider_usage_is_clearly_marked_as_estimated(monkeypatch):
    engine = _engine()
    monkeypatch.setattr(ai_usage, "engine", engine)
    user_id, profile = _user_and_profile(engine)

    reservation = ai_usage.reserve_ai_request(
        profile,
        _payload(),
        feature="page_assistant",
    )
    ai_usage.complete_ai_request(
        reservation,
        profile=profile,
        payload=_payload(),
        response_json=_response(),
        latency_ms=50,
        http_status=200,
        status="completed",
    )

    with Session(engine) as session:
        row = session.exec(select(AIUsageLog)).one()
        period = session.exec(
            select(AIQuotaPeriod).where(AIQuotaPeriod.user_id == user_id)
        ).one()
        assert row.usage_source == "estimated"
        assert row.total_tokens > 0
        assert period.used_tokens == row.total_tokens


def test_reservations_block_concurrent_requests_after_quota_is_exhausted(monkeypatch):
    engine = _engine()
    monkeypatch.setattr(ai_usage, "engine", engine)
    monkeypatch.setattr(ai_usage, "_monthly_limit_tokens", lambda: 700)
    user_id, profile = _user_and_profile(engine)

    first = ai_usage.reserve_ai_request(profile, _payload(), feature="event_butler")
    assert 0 < first.reserved_tokens < 700
    with pytest.raises(ai_usage.AIQuotaExceededError):
        ai_usage.reserve_ai_request(profile, _payload(), feature="event_butler")

    ai_usage.complete_ai_request(
        first,
        profile=profile,
        payload=_payload(),
        response_json=_response(
            usage={
                "prompt_tokens": 40,
                "completion_tokens": 20,
                "total_tokens": 60,
            }
        ),
        latency_ms=10,
        http_status=200,
        status="completed",
    )
    with Session(engine) as session:
        period = session.exec(
            select(AIQuotaPeriod).where(AIQuotaPeriod.user_id == user_id)
        ).one()
        assert period.used_tokens == 60
        assert period.reserved_tokens == 0

    second = ai_usage.reserve_ai_request(profile, _payload(), feature="event_butler")
    assert second.reserved_tokens == first.reserved_tokens


def test_partial_remaining_quota_blocks_full_request_instead_of_overspending(monkeypatch):
    engine = _engine()
    monkeypatch.setattr(ai_usage, "engine", engine)
    monkeypatch.setattr(ai_usage, "_monthly_limit_tokens", lambda: 200)
    _user_id, profile = _user_and_profile(engine)

    with pytest.raises(ai_usage.AIQuotaExceededError):
        ai_usage.reserve_ai_request(profile, _payload(), feature="event_butler")

    with Session(engine) as session:
        periods = list(session.exec(select(AIQuotaPeriod)).all())
        assert all(period.used_tokens == 0 and period.reserved_tokens == 0 for period in periods)


def test_failed_call_releases_reservation_and_clearing_logs_keeps_quota(monkeypatch):
    engine = _engine()
    monkeypatch.setattr(ai_usage, "engine", engine)
    user_id, profile = _user_and_profile(engine)

    failed = ai_usage.reserve_ai_request(profile, _payload(), feature="event_butler")
    ai_usage.complete_ai_request(
        failed,
        profile=profile,
        payload=_payload(),
        response_json=None,
        latency_ms=10,
        http_status=500,
        status="failed",
    )
    with Session(engine) as session:
        period = session.exec(
            select(AIQuotaPeriod).where(AIQuotaPeriod.user_id == user_id)
        ).one()
        assert period.used_tokens == 0
        assert period.reserved_tokens == 0

    succeeded = ai_usage.reserve_ai_request(profile, _payload(), feature="event_butler")
    ai_usage.complete_ai_request(
        succeeded,
        profile=profile,
        payload=_payload(),
        response_json=_response(
            usage={
                "prompt_tokens": 300,
                "completion_tokens": 200,
                "total_tokens": 500,
            }
        ),
        latency_ms=10,
        http_status=200,
        status="completed",
    )
    assert ai_usage.clear_ai_usage_logs(user_id) == 2
    summary = ai_usage.get_ai_usage_summary(user_id)
    assert summary["period"]["calls"] == 0
    assert summary["quota"]["used_tokens"] == 500


def test_exhausted_quota_blocks_provider_call_before_network(monkeypatch):
    engine = _engine()
    monkeypatch.setattr(ai_usage, "engine", engine)
    monkeypatch.setattr(ai_usage, "_monthly_limit_tokens", lambda: 0)
    _user_id, profile = _user_and_profile(engine)

    class UnexpectedClient:
        async def post(self, *args, **kwargs):
            raise AssertionError("quota exhaustion must stop the model request before HTTP")

    with pytest.raises(ai_usage.AIQuotaExceededError):
        asyncio.run(
            ai_usage.post_chat_completion(
                profile,
                _payload(),
                client=UnexpectedClient(),
                feature="event_butler",
            )
        )


def test_ai_usage_endpoint_starts_each_account_with_monthly_quota(monkeypatch, tmp_path):
    engine = create_engine(
        f"sqlite:///{tmp_path / f'ai-usage-{uuid4().hex}.db'}",
        connect_args={"check_same_thread": False},
    )
    SQLModel.metadata.create_all(engine)
    monkeypatch.setattr(main, "engine", engine)
    monkeypatch.setattr(ai_usage, "engine", engine)
    monkeypatch.setattr(main, "init_db", lambda: None)
    monkeypatch.setattr(main, "seed_defaults", lambda *_args, **_kwargs: None)
    monkeypatch.setattr(main, "start_backup_scheduler", lambda: None)

    def override_session():
        with Session(engine) as session:
            yield session

    main.app.dependency_overrides[main.get_session] = override_session
    try:
        with TestClient(main.app) as client:
            registered = client.post(
                "/auth/register",
                json={"username": f"meter-{uuid4().hex[:8]}", "password": "test-password"},
            )
            assert registered.status_code == 200, registered.text
            headers = {"Authorization": f"Bearer {registered.json()['token']}"}
            response = client.get("/ai-usage/summary", headers=headers)
            assert response.status_code == 200, response.text
            payload = response.json()
            assert payload["quota"]["monthly_points"] == 1000
            assert payload["quota"]["limit_tokens"] == 10_000_000
            assert payload["quota"]["remaining_points"] == 1000
            assert payload["period"]["points"] == 0
            assert payload["today"]["points"] == 0
            assert payload["recent"] == []
            cleared = client.delete("/ai-usage/logs", headers=headers)
            assert cleared.status_code == 200
    finally:
        main.app.dependency_overrides.pop(main.get_session, None)
