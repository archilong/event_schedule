import concurrent.futures
from uuid import uuid4

from fastapi.testclient import TestClient
from sqlmodel import Session, SQLModel, create_engine

from app import main


def test_same_user_can_use_multiple_sessions_concurrently(monkeypatch, tmp_path):
    engine = create_engine(f"sqlite:///{tmp_path / 'events.db'}", connect_args={"check_same_thread": False})
    SQLModel.metadata.create_all(engine)
    monkeypatch.setattr(main, "init_db", lambda: None)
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

            def load_bootstrap(token: str):
                return client.get("/bootstrap", headers={"Authorization": f"Bearer {token}"})

            with concurrent.futures.ThreadPoolExecutor(max_workers=2) as executor:
                responses = list(executor.map(load_bootstrap, tokens))

            assert [response.status_code for response in responses] == [200, 200]
            for response in responses:
                payload = response.json()
                assert payload["tags"]
                assert "events" in payload
    finally:
        main.app.dependency_overrides.pop(main.get_session, None)
        main.AUTH_TOKENS.clear()
