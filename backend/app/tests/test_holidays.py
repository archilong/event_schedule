from fastapi.testclient import TestClient
from sqlmodel import Session, SQLModel, create_engine

from app import main
from app.models import AuthSession, User
from app.solar_terms import solar_term_day, solar_term_month_day
from app.utils import hash_password


def _client_with_user(tmp_path):
    engine = create_engine(
        f"sqlite:///{tmp_path / 'holidays.db'}",
        connect_args={"check_same_thread": False},
    )
    SQLModel.metadata.create_all(engine)
    with Session(engine) as session:
        user = User(username="holiday-user", password_hash=hash_password("test-password"))
        session.add(user)
        session.commit()
        session.refresh(user)
        session.add(AuthSession(token="holiday-token", user_id=user.id))
        other_user = User(username="holiday-other", password_hash=hash_password("other-password"))
        session.add(other_user)
        session.commit()
        session.refresh(other_user)
        session.add(AuthSession(token="other-holiday-token", user_id=other_user.id))
        session.commit()

    def override_session():
        with Session(engine) as session:
            yield session

    main.app.dependency_overrides[main.get_session] = override_session
    client = TestClient(main.app)
    client.headers["Authorization"] = "Bearer holiday-token"
    return client


def test_holiday_crud_defaults_archive_restore_and_isolation(tmp_path):
    client = _client_with_user(tmp_path)
    try:
        created = client.post(
            "/holidays",
            json={
                "name": "端午节",
                "calendar_type": "lunar",
                "month": 5,
                "day": 5,
            },
        )
        assert created.status_code == 200, created.text
        body = created.json()
        assert body["reminder_enabled"] is True
        assert body["show_on_calendar"] is True
        assert body["reminder_time"] == "10:00"
        assert body["deleted_at"] is None

        updated = client.patch(
            f"/holidays/{body['id']}",
            json={
                "reminder_time": "09:30",
                "show_on_calendar": False,
                "reminder_enabled": False,
            },
        )
        assert updated.status_code == 200
        assert updated.json()["reminder_time"] == "09:30"
        assert updated.json()["show_on_calendar"] is False
        assert updated.json()["reminder_enabled"] is False

        invalid = client.post(
            "/holidays",
            json={"name": "错误日期", "calendar_type": "solar", "month": 2, "day": 31},
        )
        assert invalid.status_code == 422

        archived = client.delete(f"/holidays/{body['id']}")
        assert archived.status_code == 200
        bootstrap_holidays = client.get("/bootstrap").json()["holidays"]
        assert body["id"] not in {item["id"] for item in bootstrap_holidays}
        assert len(bootstrap_holidays) == 47
        snapshot = client.get("/sync/snapshot").json()
        archived_item = next(item for item in snapshot["holidays"] if item["id"] == body["id"])
        assert archived_item["deleted_at"] is not None

        restored = client.post(f"/holidays/{body['id']}/restore")
        assert restored.status_code == 200
        assert restored.json()["deleted_at"] is None
        restored_bootstrap = client.get("/bootstrap").json()["holidays"]
        assert body["id"] in {item["id"] for item in restored_bootstrap}

        client.headers["Authorization"] = "Bearer other-holiday-token"
        other_holidays = client.get("/holidays").json()
        assert len(other_holidays) == 48
        assert all(item["builtin_key"] for item in other_holidays)
        assert body["id"] not in {item["id"] for item in other_holidays}
        assert client.patch(f"/holidays/{body['id']}", json={"name": "不应修改"}).status_code == 404
        assert client.delete(f"/holidays/{body['id']}").status_code == 404
    finally:
        main.app.dependency_overrides.pop(main.get_session, None)
        client.close()


def test_holiday_preferences_and_snapshot_roundtrip(tmp_path):
    client = _client_with_user(tmp_path)
    try:
        prefs = client.patch(
            "/settings/preferences",
            json={"holiday_reminder_enabled": False, "holiday_calendar_enabled": False},
        )
        assert prefs.status_code == 200
        assert prefs.json()["holiday_reminder_enabled"] is False
        assert prefs.json()["holiday_calendar_enabled"] is False
        assert prefs.json()["knowledge_auto_refine"] is True
        holidays = client.get("/holidays").json()
        assert len(holidays) == 48
        assert all(item["reminder_enabled"] is False for item in holidays)
        assert all(item["show_on_calendar"] is False for item in holidays)

        uploaded = client.put(
            "/sync/snapshot",
            json={
                "events": [],
                "tags": [],
                "birthdays": [],
                "anniversaries": [],
                "holidays": [{
                    "id": "local-holiday-1",
                    "name": "元旦",
                    "calendar_type": "solar",
                    "month": 1,
                    "day": 1,
                    "reminder_enabled": True,
                    "reminder_time": "08:00",
                    "show_on_calendar": True,
                    "notes": "新年第一天",
                }],
                "notes": [],
                "preferences": {
                    "knowledge_auto_refine": True,
                    "holiday_reminder_enabled": True,
                    "holiday_calendar_enabled": False,
                },
            },
        )
        assert uploaded.status_code == 200, uploaded.text
        snapshot = client.get("/sync/snapshot").json()
        assert snapshot["holidays"][0]["id"] == "local-holiday-1"
        assert snapshot["holidays"][0]["reminder_time"] == "08:00"
        assert snapshot["preferences"]["holiday_reminder_enabled"] is True
        assert snapshot["preferences"]["holiday_calendar_enabled"] is False
        assert snapshot["holidays"][0]["reminder_enabled"] is True
        assert snapshot["holidays"][0]["show_on_calendar"] is True
    finally:
        main.app.dependency_overrides.pop(main.get_session, None)
        client.close()


def test_holiday_master_switch_updates_active_holidays_only(tmp_path):
    client = _client_with_user(tmp_path)
    try:
        holidays = client.get("/holidays").json()
        active = next(item for item in holidays if item["builtin_key"] == "solar-new-year")
        archived = next(item for item in holidays if item["builtin_key"] == "christmas")
        client.patch(f"/holidays/{archived['id']}", json={"reminder_enabled": True, "show_on_calendar": True})
        assert client.delete(f"/holidays/{archived['id']}").status_code == 200

        prefs = client.patch(
            "/settings/preferences",
            json={"holiday_reminder_enabled": False, "holiday_calendar_enabled": False},
        )
        assert prefs.status_code == 200, prefs.text

        by_id = {item["id"]: item for item in client.get("/holidays").json()}
        assert by_id[active["id"]]["reminder_enabled"] is False
        assert by_id[active["id"]]["show_on_calendar"] is False
        assert by_id[archived["id"]]["reminder_enabled"] is True
        assert by_id[archived["id"]]["show_on_calendar"] is True
    finally:
        main.app.dependency_overrides.pop(main.get_session, None)
        client.close()


def test_existing_account_bootstrap_and_snapshot_seed_builtin_holidays(tmp_path):
    client = _client_with_user(tmp_path)
    try:
        bootstrap = client.get("/bootstrap").json()
        assert len(bootstrap["holidays"]) == 48
        assert {item["name"] for item in bootstrap["holidays"]} >= {"春节", "国庆节", "圣诞节"}
        assert {item["name"] for item in bootstrap["holidays"]} >= {"立春", "清明", "夏至", "冬至"}
        assert {item["builtin_key"] for item in bootstrap["holidays"]} >= {
            "solar-term-lichun",
            "solar-term-dongzhi",
        }

        snapshot = client.get("/sync/snapshot").json()
        assert len(snapshot["holidays"]) == 48
    finally:
        main.app.dependency_overrides.pop(main.get_session, None)
        client.close()


def test_solar_term_dates_match_builtin_calendar():
    assert solar_term_day(2026, 1) == 5
    assert solar_term_day(2026, 24) == 22
    assert solar_term_month_day("solar-term-dongzhi", 2026) == (12, 22)
    assert solar_term_month_day("solar-term-dongzhi", 2025) == (12, 21)
    assert solar_term_month_day("solar-new-year", 2026) is None


def test_holiday_api_resolves_solar_term_date_for_current_year(tmp_path):
    client = _client_with_user(tmp_path)
    try:
        holidays = client.get("/holidays").json()
        dongzhi = next(item for item in holidays if item["builtin_key"] == "solar-term-dongzhi")
        assert (dongzhi["month"], dongzhi["day"]) == solar_term_month_day("solar-term-dongzhi", 2026)
        assert dongzhi["name"] == "冬至"
    finally:
        main.app.dependency_overrides.pop(main.get_session, None)
        client.close()


def test_snapshot_omitting_holidays_preserves_existing_holidays(tmp_path):
    client = _client_with_user(tmp_path)
    try:
        custom = client.post(
            "/holidays",
            json={
                "name": "我的纪念节",
                "calendar_type": "solar",
                "month": 6,
                "day": 18,
                "reminder_time": "09:15",
            },
        )
        assert custom.status_code == 200, custom.text
        custom_id = custom.json()["id"]

        uploaded = client.put(
            "/sync/snapshot",
            json={
                "events": [],
                "tags": [],
                "birthdays": [],
                "anniversaries": [],
                "notes": [],
                "preferences": {"knowledge_auto_refine": True},
            },
        )
        assert uploaded.status_code == 200, uploaded.text
        holiday_ids = {item["id"] for item in client.get("/sync/snapshot").json()["holidays"]}
        assert custom_id in holiday_ids
    finally:
        main.app.dependency_overrides.pop(main.get_session, None)
        client.close()
