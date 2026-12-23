from fastapi.testclient import TestClient
from sqlmodel import Session, SQLModel, create_engine

from app import main
from app.models import AuthSession, User
from app.utils import hash_password


def _client_with_user(tmp_path):
    engine = create_engine(
        f"sqlite:///{tmp_path / 'note_groups.db'}",
        connect_args={"check_same_thread": False},
    )
    SQLModel.metadata.create_all(engine)
    with Session(engine) as session:
        user = User(username="group-user", password_hash=hash_password("test-password"))
        session.add(user)
        session.commit()
        session.refresh(user)
        session.add(AuthSession(token="group-token", user_id=user.id))
        other_user = User(username="group-other", password_hash=hash_password("other-password"))
        session.add(other_user)
        session.commit()
        session.refresh(other_user)
        session.add(AuthSession(token="other-group-token", user_id=other_user.id))
        session.commit()

    def override_session():
        with Session(engine) as session:
            yield session

    main.app.dependency_overrides[main.get_session] = override_session
    client = TestClient(main.app)
    client.headers["Authorization"] = "Bearer group-token"
    return client


def test_note_groups_crud_assignment_deletion_isolation_and_snapshot(tmp_path):
    client = _client_with_user(tmp_path)
    try:
        created_group = client.post("/note-groups", json={"name": "工作复盘", "color": "#10b981"})
        assert created_group.status_code == 200, created_group.text
        group_id = created_group.json()["id"]

        duplicate = client.post("/note-groups", json={"name": "工作复盘"})
        assert duplicate.status_code == 200
        assert duplicate.json()["id"] == group_id

        note_resp = client.post(
            "/notes",
            json={"title": "季度总结", "content_html": "<p>复盘内容</p>", "group_id": group_id},
        )
        assert note_resp.status_code == 200
        note_id = note_resp.json()["id"]
        assert note_resp.json()["group_id"] == group_id

        # Checklist HTML with checkbox must survive end-to-end without being stripped
        checklist_html = '<ul class="note-checklist"><li class="note-checklist-item is-checked"><input type="checkbox" checked>已办</li><li class="note-checklist-item"><input type="checkbox">待办</li></ul>'
        patched_html = client.patch(
            f"/notes/{note_id}",
            json={"content_html": checklist_html, "group_id": group_id},
        )
        assert patched_html.status_code == 200
        assert 'type="checkbox"' in patched_html.json()["content_html"]
        assert 'note-checklist' in patched_html.json()["content_html"]

        listed_groups = client.get("/note-groups")
        assert listed_groups.status_code == 200
        assert any(item["id"] == group_id and item["note_count"] == 1 for item in listed_groups.json())

        renamed = client.patch(f"/note-groups/{group_id}", json={"name": "季度项目"})
        assert renamed.status_code == 200
        assert renamed.json()["name"] == "季度项目"

        # Other user cannot assign note to this group or delete this group
        other = TestClient(main.app)
        other.headers["Authorization"] = "Bearer other-group-token"
        other_note = other.post("/notes", json={"title": "别人的笔记", "group_id": group_id}).json()
        assert other_note["group_id"] is None
        assert other.delete(f"/note-groups/{group_id}").status_code == 404

        snapshot = client.get("/sync/snapshot")
        assert snapshot.status_code == 200
        assert any(item["id"] == group_id for item in snapshot.json()["note_groups"])
        snap_note = next(item for item in snapshot.json()["notes"] if item["id"] == note_id)
        assert snap_note["group_id"] == group_id
        assert 'type="checkbox"' in snap_note["content_html"]

        restored = client.put("/sync/snapshot", json={
            "events": [], "tags": [], "birthdays": [], "anniversaries": [],
            "note_groups": [{"id": group_id, "name": "快照分组", "color": "#3b82f6", "sort_order": 0}],
            "notes": [{"id": note_id, "title": "季度总结", "content_html": checklist_html, "group_id": group_id}],
        })
        assert restored.status_code == 200, restored.text
        assert client.get(f"/notes/{note_id}").json()["group_id"] == group_id

        deleted = client.delete(f"/note-groups/{group_id}")
        assert deleted.status_code == 200
        note_after = client.get(f"/notes/{note_id}").json()
        assert note_after["group_id"] is None
        assert all(item["id"] != group_id for item in client.get("/note-groups").json())
    finally:
        main.app.dependency_overrides.clear()
