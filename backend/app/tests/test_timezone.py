from datetime import datetime, timezone
from zoneinfo import ZoneInfo

from fastapi.testclient import TestClient
from sqlmodel import Session, SQLModel, create_engine, select

from app import main
from app.models import AuthSession, Event, User
from app.services.event_butler import build_event_context
from app.utils import hash_password


def _client(tmp_path):
    engine = create_engine(
        f"sqlite:///{tmp_path / 'tz_test.db'}",
        connect_args={"check_same_thread": False},
    )
    SQLModel.metadata.create_all(engine)
    with Session(engine) as session:
        user = User(username="tz-user", password_hash=hash_password("test-password"))
        session.add(user)
        session.commit()
        session.refresh(user)
        session.add(AuthSession(token="tz-token", user_id=user.id))
        session.commit()

    def override_session():
        with Session(engine) as session:
            yield session

    main.app.dependency_overrides[main.get_session] = override_session
    client = TestClient(main.app)
    client.headers["Authorization"] = "Bearer tz-token"
    return client, engine


def test_user_timezone_preference_and_event_utc_storage_and_ai_local_context(tmp_path):
    client, engine = _client(tmp_path)
    try:
        prefs = client.get("/settings/preferences").json()
        assert prefs["timezone"] == ""
        with Session(engine) as session:
            tz_user = session.exec(select(User).where(User.username == "tz-user")).one()
            assert main._user_timezone(tz_user) == "Asia/Shanghai"

        invalid = client.patch("/settings/preferences", json={"timezone": "Invalid/Nowhere"})
        assert invalid.status_code == 422

        saved = client.patch("/settings/preferences", json={"timezone": "America/New_York"})
        assert saved.status_code == 200
        assert saved.json()["timezone"] == "America/New_York"

        # Naive time 18:30 in New York (winter = UTC-5) must be stored as 23:30 UTC.
        created = client.post(
            "/events",
            json={"title": "纽约下午6点半", "deadline_at": "2026-12-20T18:30", "reminder_enabled": False},
        )
        assert created.status_code == 200, created.text
        ev = created.json()
        deadline_dt = datetime.fromisoformat(ev["deadline_at"].replace("Z", "+00:00"))
        assert deadline_dt.astimezone(timezone.utc).hour == 23
        assert deadline_dt.astimezone(timezone.utc).minute == 30
        assert deadline_dt.astimezone(ZoneInfo("America/New_York")).hour == 18
        assert deadline_dt.astimezone(ZoneInfo("Asia/Shanghai")).strftime("%H:%M") == "07:30"

        with Session(engine) as session:
            user = session.exec(select(User).where(User.username == "tz-user")).one()
            events = list(session.exec(select(Event).where(Event.user_id == user.id)).all())
            ctx = build_event_context(
                user_id=user.id,
                events=events,
                now=datetime(2026, 12, 20, 12, 0, tzinfo=timezone.utc),
                timezone_name="America/New_York",
            )
            payload = ctx.prompt_payload()
            assert payload["timezone"] == "America/New_York"
            assert payload["context_generated_at"].endswith("-05:00")
            assert payload["events"][0]["deadline_at"].endswith("-05:00")
            assert "T18:30" in payload["events"][0]["deadline_at"]

        # Switching timezone does not change stored instant, only its local representation.
        client.patch("/settings/preferences", json={"timezone": "Asia/Shanghai"})
        again = client.get("/events").json()[0]
        deadline_again = datetime.fromisoformat(again["deadline_at"].replace("Z", "+00:00"))
        assert deadline_again.astimezone(timezone.utc) == deadline_dt.astimezone(timezone.utc)
        assert deadline_again.astimezone(ZoneInfo("Asia/Shanghai")).strftime("%H:%M") == "07:30"

        explicit = client.post(
            "/events",
            json={"title": "北京10:30", "deadline_at": "2026-12-21T10:30:00+08:00"},
        ).json()
        explicit_dt = datetime.fromisoformat(explicit["deadline_at"].replace("Z", "+00:00"))
        assert explicit_dt.astimezone(timezone.utc).hour == 2
        assert explicit_dt.astimezone(timezone.utc).minute == 30
    finally:
        main.app.dependency_overrides.pop(main.get_session, None)
