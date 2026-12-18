from fastapi.testclient import TestClient
from sqlmodel import Session, SQLModel, create_engine

from app import main
from app.models import AuthSession, User
from app.utils import hash_password


def _client_with_user(tmp_path):
    engine = create_engine(
        f"sqlite:///{tmp_path / 'anniversaries.db'}",
        connect_args={"check_same_thread": False},
    )
    SQLModel.metadata.create_all(engine)
    with Session(engine) as session:
        user = User(username="anniversary-user", password_hash=hash_password("test-password"))
        session.add(user)
        session.commit()
        session.refresh(user)
        session.add(AuthSession(token="anniversary-token", user_id=user.id))
        other_user = User(username="anniversary-other", password_hash=hash_password("other-password"))
        session.add(other_user)
        session.commit()
        session.refresh(other_user)
        session.add(AuthSession(token="other-anniversary-token", user_id=other_user.id))
        session.commit()

    def override_session():
        with Session(engine) as session:
            yield session

    main.app.dependency_overrides[main.get_session] = override_session
    client = TestClient(main.app)
    client.headers["Authorization"] = "Bearer anniversary-token"
    return client


def test_anniversary_crud_defaults_reminder_and_isolates_users(tmp_path):
    client = _client_with_user(tmp_path)
    try:
        created = client.post(
            "/anniversaries",
            json={
                "name": "结婚纪念日",
                "calendar_type": "solar",
                "anniversary_month": 10,
                "anniversary_day": 1,
            },
        )
        assert created.status_code == 200, created.text
        body = created.json()
        assert body["reminder_enabled"] is True
        assert body["reminder_time"] == "10:00"

        updated = client.patch(
            f"/anniversaries/{body['id']}",
            json={
                "calendar_type": "lunar",
                "anniversary_month": 8,
                "anniversary_day": 15,
                "is_leap_month": True,
                "reminder_time": "09:30",
            },
        )
        assert updated.status_code == 200
        assert updated.json()["calendar_type"] == "lunar"
        assert updated.json()["is_leap_month"] is True
        assert updated.json()["reminder_time"] == "09:30"

        invalid = client.post(
            "/anniversaries",
            json={"name": "错误日期", "calendar_type": "solar", "anniversary_month": 2, "anniversary_day": 31},
        )
        assert invalid.status_code == 422

        assert client.get("/anniversaries").json()[0]["id"] == body["id"]
        assert client.get("/bootstrap").json()["anniversaries"][0]["id"] == body["id"]
        snapshot = client.get("/sync/snapshot").json()
        assert snapshot["anniversaries"][0]["name"] == "结婚纪念日"

        client.headers["Authorization"] = "Bearer other-anniversary-token"
        assert client.get("/anniversaries").json() == []
        assert client.get("/bootstrap").json()["anniversaries"] == []
        assert client.patch(f"/anniversaries/{body['id']}", json={"name": "不应修改"}).status_code == 404
        assert client.delete(f"/anniversaries/{body['id']}").status_code == 404

        client.headers["Authorization"] = "Bearer anniversary-token"
        assert client.delete(f"/anniversaries/{body['id']}").status_code == 200
        assert client.get("/anniversaries").json() == []
    finally:
        main.app.dependency_overrides.pop(main.get_session, None)
        client.close()


def test_snapshot_restores_anniversaries(tmp_path):
    client = _client_with_user(tmp_path)
    try:
        uploaded = client.put(
            "/sync/snapshot",
            json={
                "events": [],
                "tags": [],
                "birthdays": [],
                "anniversaries": [{
                    "id": "local-anniversary-1",
                    "name": "入职纪念日",
                    "calendar_type": "solar",
                    "anniversary_month": 7,
                    "anniversary_day": 20,
                    "anniversary_year": 2020,
                    "reminder_enabled": True,
                    "reminder_time": "08:30",
                    "notes": "第一份工作",
                }],
                "notes": [],
            },
        )
        assert uploaded.status_code == 200, uploaded.text
        snapshot = client.get("/sync/snapshot").json()
        assert snapshot["anniversaries"][0]["id"] == "local-anniversary-1"
        assert snapshot["anniversaries"][0]["anniversary_year"] == 2020
        assert snapshot["anniversaries"][0]["reminder_time"] == "08:30"
    finally:
        main.app.dependency_overrides.pop(main.get_session, None)
        client.close()


def test_snapshot_skips_invalid_anniversary_dates(tmp_path):
    client = _client_with_user(tmp_path)
    try:
        uploaded = client.put(
            "/sync/snapshot",
            json={
                "events": [],
                "tags": [],
                "birthdays": [],
                "anniversaries": [
                    {
                        "id": "bad-date",
                        "name": "错误日期",
                        "calendar_type": "solar",
                        "anniversary_month": 2,
                        "anniversary_day": 31,
                    },
                    {
                        "id": "good-date",
                        "name": "正常日期",
                        "calendar_type": "lunar",
                        "anniversary_month": 8,
                        "anniversary_day": 15,
                        "reminder_time": "bad",
                    },
                ],
                "notes": [],
            },
        )
        assert uploaded.status_code == 200, uploaded.text
        snapshot = client.get("/sync/snapshot").json()
        assert [item["id"] for item in snapshot["anniversaries"]] == ["good-date"]
        assert snapshot["anniversaries"][0]["reminder_time"] == "10:00"
        assert client.get("/anniversaries").json()[0]["id"] == "good-date"
    finally:
        main.app.dependency_overrides.pop(main.get_session, None)
        client.close()
