from fastapi.testclient import TestClient
from sqlmodel import Session, SQLModel, create_engine

from app import main
from app.models import AuthSession, User
from app.utils import hash_password


def _client_with_user(tmp_path):
    engine = create_engine(
        f"sqlite:///{tmp_path / 'birthdays.db'}",
        connect_args={"check_same_thread": False},
    )
    SQLModel.metadata.create_all(engine)
    with Session(engine) as session:
        user = User(username="birthday-user", password_hash=hash_password("test-password"))
        session.add(user)
        session.commit()
        session.refresh(user)
        session.add(AuthSession(token="birthday-token", user_id=user.id))
        other_user = User(username="birthday-other", password_hash=hash_password("other-password"))
        session.add(other_user)
        session.commit()
        session.refresh(other_user)
        session.add(AuthSession(token="other-birthday-token", user_id=other_user.id))
        session.commit()
        user_id = user.id

    def override_session():
        with Session(engine) as session:
            yield session

    main.app.dependency_overrides[main.get_session] = override_session
    client = TestClient(main.app)
    client.headers["Authorization"] = "Bearer birthday-token"
    return client, user_id


def test_birthday_crud_defaults_reminder_to_ten_am_and_isolates_users(tmp_path):
    client, user_id = _client_with_user(tmp_path)
    try:
        created = client.post(
            "/birthdays",
            json={
                "name": "小林",
                "calendar_type": "solar",
                "birth_month": 8,
                "birth_day": 15,
            },
        )
        assert created.status_code == 200
        body = created.json()
        assert body["reminder_enabled"] is True
        assert body["reminder_time"] == "10:00"

        updated = client.patch(
            f"/birthdays/{body['id']}",
            json={"calendar_type": "lunar", "birth_month": 8, "birth_day": 15, "is_leap_month": True, "reminder_time": "09:30"},
        )
        assert updated.status_code == 200
        assert updated.json()["calendar_type"] == "lunar"
        assert updated.json()["is_leap_month"] is True
        assert updated.json()["reminder_time"] == "09:30"

        invalid = client.post(
            "/birthdays",
            json={"name": "错误日期", "calendar_type": "solar", "birth_month": 2, "birth_day": 31},
        )
        assert invalid.status_code == 422

        assert client.get("/birthdays").json()[0]["id"] == body["id"]
        assert client.get("/bootstrap").json()["birthdays"][0]["id"] == body["id"]
        client.headers["Authorization"] = "Bearer other-birthday-token"
        assert client.get("/birthdays").json() == []
        assert client.get("/bootstrap").json()["birthdays"] == []
        assert client.patch(
            f"/birthdays/{body['id']}",
            json={"name": "不应修改"},
        ).status_code == 404
        assert client.delete(f"/birthdays/{body['id']}").status_code == 404
        client.headers["Authorization"] = "Bearer birthday-token"
        assert client.delete(f"/birthdays/{body['id']}").status_code == 200
        assert client.get("/birthdays").json() == []
    finally:
        main.app.dependency_overrides.pop(main.get_session, None)
        client.close()
