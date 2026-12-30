from fastapi.testclient import TestClient
from sqlmodel import Session, SQLModel, create_engine

from app import main
from app.models import AuthSession, User
from app.utils import hash_password


def _client(tmp_path):
    engine = create_engine(
        f"sqlite:///{tmp_path / 'advance.db'}",
        connect_args={"check_same_thread": False},
    )
    SQLModel.metadata.create_all(engine)
    with Session(engine) as session:
        user = User(username="advance-user", password_hash=hash_password("test-password"))
        session.add(user)
        session.commit()
        session.refresh(user)
        session.add(AuthSession(token="advance-token", user_id=user.id))
        session.commit()

    def override_session():
        with Session(engine) as session:
            yield session

    main.app.dependency_overrides[main.get_session] = override_session
    client = TestClient(main.app)
    client.headers["Authorization"] = "Bearer advance-token"
    return client


def test_birthday_and_anniversary_support_advance_days_and_snapshot_roundtrip(tmp_path):
    client = _client(tmp_path)
    try:
        birthday = client.post(
            "/birthdays",
            json={"name": "妈妈", "birth_month": 5, "birth_day": 12, "reminder_days_before": 3},
        )
        assert birthday.status_code == 200, birthday.text
        assert birthday.json()["reminder_days_before"] == 3

        anniversary = client.post(
            "/anniversaries",
            json={"name": "在一起", "anniversary_month": 10, "anniversary_day": 1},
        )
        assert anniversary.status_code == 200, anniversary.text
        assert anniversary.json()["reminder_days_before"] == 0

        updated = client.patch(
            f"/anniversaries/{anniversary.json()['id']}",
            json={"reminder_days_before": 7},
        )
        assert updated.status_code == 200, updated.text
        assert updated.json()["reminder_days_before"] == 7

        invalid = client.post(
            "/birthdays",
            json={"name": "越界", "birth_month": 1, "birth_day": 1, "reminder_days_before": 31},
        )
        assert invalid.status_code == 422

        snapshot = client.get("/sync/snapshot").json()
        snap_birthday = next(item for item in snapshot["birthdays"] if item["name"] == "妈妈")
        snap_anniversary = next(item for item in snapshot["anniversaries"] if item["name"] == "在一起")
        assert snap_birthday["reminder_days_before"] == 3
        assert snap_anniversary["reminder_days_before"] == 7

        snap_birthday["reminder_days_before"] = 1
        uploaded = client.put(
            "/sync/snapshot",
            json={
                "events": snapshot["events"],
                "tags": snapshot["tags"],
                "birthdays": [snap_birthday],
                "anniversaries": [snap_anniversary],
                "notes": snapshot["notes"],
            },
        )
        assert uploaded.status_code == 200, uploaded.text
        after = client.get("/sync/snapshot").json()
        assert after["birthdays"][0]["reminder_days_before"] == 1
        assert after["anniversaries"][0]["reminder_days_before"] == 7
        assert client.get("/bootstrap").json()["birthdays"][0]["reminder_days_before"] == 1
    finally:
        main.app.dependency_overrides.pop(main.get_session, None)
        client.close()



def test_timezone_aliases_normalize_to_canonical_zone(tmp_path):
    client = _client(tmp_path)
    try:
        response = client.patch("/settings/preferences", json={"timezone": "Etc/GMT-8"})
        assert response.status_code == 200, response.text
        snapshot = client.get("/sync/snapshot").json()
        assert snapshot["preferences"]["timezone"] == "Asia/Shanghai"
    finally:
        main.app.dependency_overrides.pop(main.get_session, None)
        client.close()



def test_holiday_advance_days_roundtrip_and_knowledge_sources_collector():
    from app.services.event_butler import NoteOperationCollector

    collector = NoteOperationCollector([], [{
        "note_id": "note-1",
        "note_title": "论文计划",
        "heading_path": "进度",
        "chunk_text": "预答辩初稿需要在周五前交给导师审阅",
    }])
    result = collector.search_knowledge("预答辩", limit=5)
    assert result["count"] == 1
    assert len(collector.knowledge_sources) == 1
    assert collector.knowledge_sources[0]["note_id"] == "note-1"
    assert collector.knowledge_sources[0]["note_title"] == "论文计划"
    assert "预答辩" in collector.knowledge_sources[0]["snippet"]
    # Repeating same note does not duplicate references
    collector.search_knowledge("预答辩", limit=5)
    assert len(collector.knowledge_sources) == 1



def test_holiday_advance_days_persisted(tmp_path):
    client = _client(tmp_path)
    try:
        created = client.post(
            "/holidays",
            json={"name": "中秋团圆", "calendar_type": "solar", "month": 9, "day": 25, "reminder_days_before": 2},
        )
        assert created.status_code == 200, created.text
        assert created.json()["reminder_days_before"] == 2
        snap = client.get("/sync/snapshot").json()
        assert any(item["name"] == "中秋团圆" and item["reminder_days_before"] == 2 for item in snap["holidays"])
    finally:
        main.app.dependency_overrides.pop(main.get_session, None)
        client.close()
