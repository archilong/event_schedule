from datetime import datetime

from fastapi.testclient import TestClient
from sqlmodel import Session, SQLModel, create_engine

from app import main
from app.models import AuthSession, User
from app.utils import hash_password


def _client(tmp_path):
    engine = create_engine(
        f"sqlite:///{tmp_path / 'sync.db'}",
        connect_args={"check_same_thread": False},
    )
    SQLModel.metadata.create_all(engine)
    with Session(engine) as session:
        user = User(username="sync-user", password_hash=hash_password("test-password"))
        session.add(user)
        session.commit()
        session.refresh(user)
        session.add(AuthSession(token="sync-token", user_id=user.id))
        session.commit()

    def override_session():
        with Session(engine) as session:
            yield session

    main.app.dependency_overrides[main.get_session] = override_session
    client = TestClient(main.app)
    client.headers["Authorization"] = "Bearer sync-token"
    return client


def test_snapshot_upload_replaces_cloud_workspace_and_is_scoped_to_user(tmp_path):
    client = _client(tmp_path)
    try:
        payload = {
            "events": [{
                "id": "local-event-1",
                "title": "离线事件",
                "start_at": "2026-12-20T09:00:00+08:00",
                "deadline_at": "2026-12-20T10:00:00+08:00",
                "status": "pending",
                "priority": "normal",
                "tag_id": "local-tag-child",
            }],
            "tags": [
                {"id": "local-tag-child", "name": "离线子标签", "color": "#3b82f6", "parent_id": "local-tag-1"},
                {"id": "local-tag-1", "name": "离线标签", "color": "#3b82f6"},
            ],
            "birthdays": [{
                "id": "local-birthday-1",
                "name": "小林",
                "calendar_type": "lunar",
                "birth_month": 8,
                "birth_day": 15,
                "reminder_enabled": True,
                "reminder_time": "10:00",
            }],
            "notes": [{
                "id": "local-note-1",
                "title": "离线笔记",
                "content_html": "<p>离线内容</p>",
                "knowledge_enabled": True,
            }],
            "preferences": {"knowledge_auto_refine": False},
        }
        uploaded = client.put("/sync/snapshot", json=payload)
        assert uploaded.status_code == 200, uploaded.text
        snapshot = client.get("/sync/snapshot").json()
        assert snapshot["events"][0]["id"] == "local-event-1"
        assert isinstance(snapshot["events"][0]["urgency_level"], str)
        assert snapshot["events"][0]["urgency_level"]
        assert isinstance(snapshot["events"][0]["urgency_score"], int)
        assert isinstance(snapshot["events"][0]["remaining_seconds"], int)
        assert snapshot["events"][0]["source_type"] is None
        assert {item["id"]: item["name"] for item in snapshot["tags"]} == {
            "local-tag-1": "离线标签",
            "local-tag-child": "离线子标签",
        }
        assert snapshot["birthdays"][0]["name"] == "小林"
        assert snapshot["notes"][0]["title"] == "离线笔记"
        assert snapshot["preferences"]["knowledge_auto_refine"] is False

        replaced = client.put("/sync/snapshot", json={"events": [], "tags": [], "birthdays": [], "notes": []})
        assert replaced.status_code == 200
        empty = client.get("/sync/snapshot").json()
        assert empty["events"] == []
        assert empty["tags"] == []
        assert empty["birthdays"] == []
        assert empty["notes"] == []
    finally:
        main.app.dependency_overrides.pop(main.get_session, None)
        client.close()


def test_snapshot_upload_cleans_invalid_references(tmp_path):
    client = _client(tmp_path)
    try:
        invalid_tag = client.put("/sync/snapshot", json={
            "events": [{
                "id": "event-with-missing-tag",
                "title": "无标签事件",
                "deadline_at": "2026-12-20T10:00:00+08:00",
                "tag_id": "missing-tag",
            }],
            "tags": [],
            "birthdays": [],
            "notes": [],
        })
        assert invalid_tag.status_code == 200
        tag_snapshot = client.get("/sync/snapshot").json()
        assert tag_snapshot["events"][0]["tag_id"] is None

        invalid_reminder = client.put("/sync/snapshot", json={
            "events": [{
                "id": "event-with-late-reminder",
                "title": "提醒晚于截止",
                "deadline_at": "2026-12-20T10:00:00+08:00",
                "reminder_enabled": True,
                "reminder_at": "2026-12-20T11:00:00+08:00",
            }],
            "tags": [],
            "birthdays": [],
            "notes": [],
        })
        assert invalid_reminder.status_code == 200
        reminder_snapshot = client.get("/sync/snapshot").json()
        assert reminder_snapshot["events"][0]["reminder_enabled"] is False
        assert reminder_snapshot["events"][0]["reminder_at"] is None

        original = client.put("/sync/snapshot", json={
            "events": [{
                "id": "original-event",
                "title": "原有事件",
                "deadline_at": "2026-12-20T10:00:00+08:00",
            }],
            "tags": [],
            "birthdays": [],
            "notes": [],
        })
        assert original.status_code == 200
        cleaned = client.put("/sync/snapshot", json={
            "events": [],
            "tags": [],
            "birthdays": [],
            "notes": [{
                "id": "bad-note",
                "title": "错误笔记",
                "content_html": "<p>不应提交</p>",
                "linked_event_id": "missing-event",
            }],
        })
        assert cleaned.status_code == 200
        preserved = client.get("/sync/snapshot").json()
        assert preserved["notes"][0]["linked_event_id"] is None
    finally:
        main.app.dependency_overrides.pop(main.get_session, None)
        client.close()


def test_snapshot_preserves_utc_offset_for_event_times(tmp_path):
    client = _client(tmp_path)
    try:
        created = client.post("/events", json={
            "title": "提醒时间回归测试",
            "start_at": "2026-12-21T10:30:00+08:00",
            "deadline_at": "2026-12-21T10:30:00+08:00",
            "reminder_enabled": True,
            "reminder_at": "2026-12-21T10:30:00+08:00",
            "status": "pending",
            "priority": "normal",
        })
        assert created.status_code == 200, created.text

        event = client.get("/events").json()[0]
        snapshot_event = client.get("/sync/snapshot").json()["events"][0]

        for field in ("start_at", "deadline_at", "reminder_at"):
            snapshot_value = snapshot_event[field]
            assert snapshot_value is not None
            assert snapshot_value.endswith("+00:00"), snapshot_value
            assert datetime.fromisoformat(snapshot_value) == datetime.fromisoformat(
                event[field].replace("Z", "+00:00")
            )
            assert datetime.fromisoformat(snapshot_value).hour == 2
            assert datetime.fromisoformat(snapshot_value).minute == 30

        updated = client.patch(f"/events/{snapshot_event['id']}", json={
            "reminder_at": "2026-12-21T10:20:00+08:00",
        })
        assert updated.status_code == 200, updated.text
        assert updated.json()["reminder_at"] == "2026-12-21T02:20:00Z"
        refreshed = client.get("/sync/snapshot").json()["events"][0]
        assert refreshed["reminder_at"] == "2026-12-21T02:20:00+00:00"
    finally:
        main.app.dependency_overrides.pop(main.get_session, None)
        client.close()


def test_snapshot_dedupes_ids_and_sanitizes_invalid_enums(tmp_path):
    client = _client(tmp_path)
    try:
        r = client.put("/sync/snapshot", json={
            "events": [
                {"id": "ev-dup", "title": "第一条", "deadline_at": "2026-12-28T10:00:00+08:00", "status": "completed", "priority": "medium", "extraction_method": "unknown"},
                {"id": "ev-dup", "title": "重复ID", "deadline_at": "2026-12-28T11:00:00+08:00"},
            ],
            "tags": [
                {"id": "tag-dup", "name": "标签A"},
                {"id": "tag-dup", "name": "标签B"},
            ],
            "birthdays": [
                {"id": "b-dup", "name": "甲"},
                {"id": "b-dup", "name": "乙"},
            ],
            "notes": [
                {"id": "n-dup", "title": "笔记1", "tags": {"bad": "type"}},
                {"id": "n-dup", "title": "笔记2"},
            ],
        })
        assert r.status_code == 200, r.text
        snap = client.get("/sync/snapshot").json()
        assert len(snap["events"]) == 1
        assert snap["events"][0]["title"] == "第一条"
        assert snap["events"][0]["status"] == "pending"
        assert snap["events"][0]["priority"] == "normal"
        assert snap["events"][0]["extraction_method"] == "manual"
        assert len(snap["tags"]) == 1
        assert len(snap["birthdays"]) == 1
        assert len(snap["notes"]) == 1

        client.patch("/settings/preferences", json={"timezone": "Asia/Shanghai"})
        assert client.get("/bootstrap").status_code == 200
    finally:
        main.app.dependency_overrides.pop(main.get_session, None)
        client.close()


def test_snapshot_repairs_previously_corrupted_enum_rows(tmp_path):
    from datetime import datetime, timezone

    engine = create_engine(
        f"sqlite:///{tmp_path / 'corrupt.db'}",
        connect_args={"check_same_thread": False},
    )
    SQLModel.metadata.create_all(engine)
    now = datetime.now(timezone.utc).replace(tzinfo=None)
    with Session(engine) as session:
        user = User(username="corrupt-user", password_hash=hash_password("test-password"))
        session.add(user)
        session.commit()
        session.refresh(user)
        session.add(AuthSession(token="corrupt-token", user_id=user.id))
        session.connection().exec_driver_sql(
            "INSERT INTO event (id, user_id, title, issued_at, deadline_at, status, priority, reminder_enabled, confidence, extraction_method, participants_json, warnings_json, note_images_json, timezone, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
            ("ev-corrupt", user.id, "脏数据事件", now.isoformat(), now.isoformat(), "completed", "medium", 0, 1.0, "bad_method", "[]", "[]", "[]", "Asia/Shanghai", now.isoformat(), now.isoformat()),
        )
        session.commit()

    def override_session():
        with Session(engine) as session:
            yield session

    main.app.dependency_overrides[main.get_session] = override_session
    client = TestClient(main.app, raise_server_exceptions=True)
    client.headers["Authorization"] = "Bearer corrupt-token"
    try:
        snap = client.get("/sync/snapshot")
        assert snap.status_code == 200, snap.text
        ev = next(item for item in snap.json()["events"] if item["id"] == "ev-corrupt")
        assert ev["status"] == "pending" and ev["priority"] == "normal"
    finally:
        main.app.dependency_overrides.pop(main.get_session, None)
        client.close()
