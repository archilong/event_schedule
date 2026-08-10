import concurrent.futures
from datetime import datetime, timedelta, timezone
from uuid import uuid4

from fastapi.testclient import TestClient
from sqlmodel import Session, SQLModel, create_engine

from app import main


def test_same_user_can_use_multiple_sessions_concurrently(monkeypatch, tmp_path):
    engine = create_engine(f"sqlite:///{tmp_path / 'events.db'}", connect_args={"check_same_thread": False})
    SQLModel.metadata.create_all(engine)
    monkeypatch.setattr(main, "init_db", lambda: None)
    monkeypatch.setattr(main, "seed_defaults", lambda *_args, **_kwargs: None)
    monkeypatch.setattr(main, "start_backup_scheduler", lambda: None)

    def override_session():
        with Session(engine) as session:
            yield session

    main.app.dependency_overrides[main.get_session] = override_session
    username = f"multi-session-{uuid4().hex}"
    password = "password123"

    try:
        with TestClient(main.app) as client:
            first_login = client.post("/auth/register", json={"username": username, "password": password})
            assert first_login.status_code == 200
            second_login = client.post("/auth/login", json={"username": username, "password": password})
            assert second_login.status_code == 200

            tokens = [first_login.json()["token"], second_login.json()["token"]]
            monkeypatch.setattr(
                main,
                "seed_user_workspace",
                lambda *_args, **_kwargs: (_ for _ in ()).throw(AssertionError("bootstrap must be read-only")),
            )

            def create_event(index: int):
                issued_at = datetime.now(timezone.utc)
                return client.post(
                    "/events",
                    headers={"Authorization": f"Bearer {tokens[index]}"},
                    json={
                        "title": f"Concurrent event {index}",
                        "start_at": issued_at.isoformat(),
                        "deadline_at": (issued_at + timedelta(days=1)).isoformat(),
                        "status": "pending",
                        "priority": "normal",
                        "confidence": 1,
                        "extraction_method": "manual",
                        "participants": [],
                        "warnings": [],
                    },
                )

            with concurrent.futures.ThreadPoolExecutor(max_workers=2) as executor:
                write_responses = list(executor.map(create_event, range(2)))

            assert [response.status_code for response in write_responses] == [200, 200]

            def load_bootstrap(token: str):
                return client.get("/bootstrap", headers={"Authorization": f"Bearer {token}"})

            with concurrent.futures.ThreadPoolExecutor(max_workers=2) as executor:
                responses = list(executor.map(load_bootstrap, tokens))

            assert [response.status_code for response in responses] == [200, 200]
            for response in responses:
                payload = response.json()
                assert payload["tags"]
                assert {event["title"] for event in payload["events"]} >= {"Concurrent event 0", "Concurrent event 1"}
    finally:
        main.app.dependency_overrides.pop(main.get_session, None)
        main.AUTH_TOKENS.clear()
