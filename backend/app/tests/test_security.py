from datetime import timedelta

from fastapi.testclient import TestClient
from sqlmodel import Session, SQLModel, create_engine

from app import main
from app.models import AdminSession, AuthSession, User, utc_now


def _prepare_app(monkeypatch):
    monkeypatch.setattr(main, "init_db", lambda: None)
    monkeypatch.setattr(main, "seed_defaults", lambda *_args, **_kwargs: None)
    monkeypatch.setattr(main, "start_backup_scheduler", lambda: None)
    monkeypatch.setattr(main, "start_butler_turn_worker", lambda: None)


def test_security_headers_and_restricted_cors(monkeypatch):
    _prepare_app(monkeypatch)
    with TestClient(main.app) as client:
        response = client.get("/health", headers={"Origin": "https://evil.example"})
        assert response.status_code == 403
        assert response.headers["x-content-type-options"] == "nosniff"
        assert response.headers["x-frame-options"] == "DENY"
        assert response.headers["referrer-policy"] == "no-referrer"
        assert response.headers["cache-control"] == "no-store"
        assert "access-control-allow-origin" not in response.headers
        allowed = client.get(
            "/health",
            headers={"Origin": "https://yulongcao1616-event-schedule-api.hf.space"},
        )
        assert allowed.headers["access-control-allow-origin"] == "https://yulongcao1616-event-schedule-api.hf.space"
        assert "access-control-allow-credentials" not in allowed.headers


def test_expired_user_session_is_rejected(monkeypatch, tmp_path):
    _prepare_app(monkeypatch)
    engine = create_engine(
        f"sqlite:///{tmp_path / 'expired-user.db'}",
        connect_args={"check_same_thread": False},
    )
    SQLModel.metadata.create_all(engine)

    def override_session():
        with Session(engine) as session:
            yield session

    main.app.dependency_overrides[main.get_session] = override_session
    try:
        with Session(engine) as session:
            user = User(username="expired-user", password_hash="unused")
            session.add(user)
            session.commit()
            session.refresh(user)
            session.add(AuthSession(
                token="expired-user-token",
                user_id=user.id,
                created_at=utc_now() - timedelta(days=31),
            ))
            session.commit()

        with TestClient(main.app) as client:
            response = client.get(
                "/auth/me",
                headers={"Authorization": "Bearer expired-user-token"},
            )
            assert response.status_code == 401
            assert "过期" in response.json()["detail"]
    finally:
        main.app.dependency_overrides.pop(main.get_session, None)
        main.AUTH_TOKENS.clear()


def test_expired_admin_session_is_rejected(monkeypatch, tmp_path):
    _prepare_app(monkeypatch)
    engine = create_engine(
        f"sqlite:///{tmp_path / 'expired-admin.db'}",
        connect_args={"check_same_thread": False},
    )
    SQLModel.metadata.create_all(engine)

    def override_session():
        with Session(engine) as session:
            yield session

    main.app.dependency_overrides[main.get_session] = override_session
    try:
        with Session(engine) as session:
            session.add(AdminSession(
                token="expired-admin-token",
                username="admin",
                created_at=utc_now() - timedelta(days=8),
            ))
            session.commit()

        with TestClient(main.app) as client:
            response = client.get(
                "/admin/api/me",
                headers={"Authorization": "Bearer expired-admin-token"},
            )
            assert response.status_code == 401
    finally:
        main.app.dependency_overrides.pop(main.get_session, None)


def test_register_rejects_short_password(monkeypatch, tmp_path):
    _prepare_app(monkeypatch)
    engine = create_engine(
        f"sqlite:///{tmp_path / 'short-password.db'}",
        connect_args={"check_same_thread": False},
    )
    SQLModel.metadata.create_all(engine)

    def override_session():
        with Session(engine) as session:
            yield session

    main.app.dependency_overrides[main.get_session] = override_session
    try:
        with TestClient(main.app) as client:
            response = client.post(
                "/auth/register",
                json={"username": "short-password-user", "password": "1234567"},
            )
            assert response.status_code == 400
            assert "8" in response.json()["detail"]
    finally:
        main.app.dependency_overrides.pop(main.get_session, None)
