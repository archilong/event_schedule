from fastapi.testclient import TestClient
from sqlmodel import Session, SQLModel, create_engine

from app import main
from app.models import AuthSession, User
from app.utils import hash_password


def _client(tmp_path):
    engine = create_engine(
        f"sqlite:///{tmp_path / 'event-images.db'}",
        connect_args={"check_same_thread": False},
    )
    SQLModel.metadata.create_all(engine)
    with Session(engine) as session:
        user = User(username="event-image-user", password_hash=hash_password("test-password"))
        session.add(user)
        session.commit()
        session.refresh(user)
        session.add(AuthSession(token="event-image-token", user_id=user.id))
        session.commit()

    def override_session():
        with Session(engine) as session:
            yield session

    main.app.dependency_overrides[main.get_session] = override_session
    client = TestClient(main.app)
    client.headers["Authorization"] = "Bearer event-image-token"
    return client


def test_event_note_images_round_trip_and_snapshot(tmp_path):
    client = _client(tmp_path)
    try:
        created = client.post(
            "/events",
            json={
                "title": "带备注图片的事件",
                "deadline_at": "2026-12-25T10:00:00+08:00",
                "note_images": ["/notes/assets/one/token", "/notes/assets/two/token"],
            },
        )
        assert created.status_code == 200, created.text
        body = created.json()
        assert body["note_images"] == ["/notes/assets/one/token", "/notes/assets/two/token"]

        updated = client.patch(
            f"/events/{body['id']}",
            json={"note_images": ["/notes/assets/three/token"]},
        )
        assert updated.status_code == 200, updated.text
        assert updated.json()["note_images"] == ["/notes/assets/three/token"]

        snapshot = client.get("/sync/snapshot").json()
        assert snapshot["events"][0]["note_images"] == ["/notes/assets/three/token"]

        uploaded = client.put(
            "/sync/snapshot",
            json={
                "events": [{
                    "id": "snapshot-image-event",
                    "title": "快照事件",
                    "deadline_at": "2026-12-25T10:00:00+08:00",
                    "note_images": ["/notes/assets/four/token"],
                }],
                "tags": [],
                "birthdays": [],
                "notes": [],
            },
        )
        assert uploaded.status_code == 200, uploaded.text
        restored = client.get("/sync/snapshot").json()
        assert restored["events"][0]["note_images"] == ["/notes/assets/four/token"]
    finally:
        main.app.dependency_overrides.pop(main.get_session, None)
        client.close()


def test_event_note_images_default_to_empty_for_legacy_events(tmp_path):
    client = _client(tmp_path)
    try:
        created = client.post(
            "/events",
            json={"title": "普通事件", "deadline_at": "2026-12-25T10:00:00+08:00"},
        )
        assert created.status_code == 200, created.text
        assert created.json()["note_images"] == []
    finally:
        main.app.dependency_overrides.pop(main.get_session, None)
        client.close()
