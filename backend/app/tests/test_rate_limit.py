import pytest
from fastapi import HTTPException
from fastapi.testclient import TestClient
from sqlmodel import Session, SQLModel, create_engine

from app import main
from app.services.rate_limit import SlidingWindowRateLimiter


def test_sliding_window_rate_limiter_blocks_until_window_expires():
    now = [100.0]
    limiter = SlidingWindowRateLimiter(clock=lambda: now[0])
    assert limiter.hit("key", limit=2, window_seconds=60)[0] is True
    now[0] += 1.0
    assert limiter.hit("key", limit=2, window_seconds=60)[0] is True
    allowed, retry_after = limiter.hit("key", limit=2, window_seconds=60)
    assert allowed is False
    assert 58.0 <= retry_after <= 60.0
    now[0] += 60.0
    assert limiter.hit("key", limit=2, window_seconds=60)[0] is True


def test_ai_rate_limit_returns_429_after_limit(monkeypatch):
    monkeypatch.setattr(main.settings, "ai_rate_limit_per_minute", 2)
    main.AI_RATE_LIMITER.reset()
    main._enforce_ai_rate_limit("user-1")
    main._enforce_ai_rate_limit("user-1")
    with pytest.raises(HTTPException) as exc_info:
        main._enforce_ai_rate_limit("user-1")
    assert exc_info.value.status_code == 429
    assert exc_info.value.headers["Retry-After"]


def test_login_rate_limit_returns_429(monkeypatch, tmp_path):
    engine = create_engine(
        f"sqlite:///{tmp_path / 'login-rate-limit.db'}",
        connect_args={"check_same_thread": False},
    )
    SQLModel.metadata.create_all(engine)
    monkeypatch.setattr(main, "init_db", lambda: None)
    monkeypatch.setattr(main, "seed_defaults", lambda *_args, **_kwargs: None)
    monkeypatch.setattr(main, "start_backup_scheduler", lambda: None)
    monkeypatch.setattr(main.settings, "login_rate_limit_per_minute", 2)
    monkeypatch.setattr(main.settings, "login_user_rate_limit_per_minute", 2)

    def override_session():
        with Session(engine) as session:
            yield session

    main.app.dependency_overrides[main.get_session] = override_session
    try:
        with TestClient(main.app) as client:
            for _ in range(2):
                response = client.post(
                    "/auth/login",
                    json={"username": "missing-user", "password": "wrong-password"},
                )
                assert response.status_code == 401
            blocked = client.post(
                "/auth/login",
                json={"username": "missing-user", "password": "wrong-password"},
            )
            assert blocked.status_code == 429
            assert blocked.headers["Retry-After"]
    finally:
        main.app.dependency_overrides.pop(main.get_session, None)
        main.AUTH_TOKENS.clear()
