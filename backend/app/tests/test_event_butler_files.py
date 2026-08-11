from datetime import datetime, timezone

from fastapi.testclient import TestClient
from sqlmodel import Session, SQLModel, create_engine

from app import main
from app.models import AuthSession, ButlerConversation, ButlerMessage, User
from app.services.event_butler import GeneratedArtifact
from app.utils import hash_password


def test_generated_file_download_is_persisted_and_user_scoped(monkeypatch, tmp_path):
    engine = create_engine(f"sqlite:///{tmp_path / 'files.db'}", connect_args={"check_same_thread": False})
    SQLModel.metadata.create_all(engine)
    file_root = tmp_path / "butler-files"
    monkeypatch.setattr(main, "BUTLER_FILE_DIR", file_root)
    monkeypatch.setattr(main, "init_db", lambda: None)
    monkeypatch.setattr(main, "seed_defaults", lambda *_args, **_kwargs: None)
    monkeypatch.setattr(main, "start_backup_scheduler", lambda: None)

    def override_session():
        with Session(engine) as session:
            yield session

    main.app.dependency_overrides[main.get_session] = override_session
    try:
        with Session(engine) as session:
            owner = User(username="file-owner", password_hash=hash_password("password"))
            other = User(username="file-other", password_hash=hash_password("password"))
            session.add(owner)
            session.add(other)
            session.commit()
            session.refresh(owner)
            session.refresh(other)
            conversation = ButlerConversation(user_id=owner.id)
            session.add(conversation)
            session.commit()
            session.refresh(conversation)
            message = ButlerMessage(
                conversation_id=conversation.id,
                user_id=owner.id,
                role="assistant",
                content="文件已生成",
            )
            session.add(message)
            owner_token = "owner-file-token"
            other_token = "other-file-token"
            session.add(AuthSession(token=owner_token, user_id=owner.id))
            session.add(AuthSession(token=other_token, user_id=other.id))
            stored = main._store_butler_artifacts(
                session=session,
                user_id=owner.id,
                conversation_id=conversation.id,
                message_id=message.id,
                artifacts=(
                    GeneratedArtifact(
                        name="计划.md",
                        mime_type="text/markdown",
                        content="# 计划".encode("utf-8"),
                        modified_at=datetime.now(timezone.utc),
                    ),
                ),
            )
            session.commit()
            file_id = stored[0].id

        with TestClient(main.app) as client:
            response = client.get(
                f"/event-butler/files/{file_id}/download",
                headers={"Authorization": f"Bearer {owner_token}"},
            )
            assert response.status_code == 200
            assert response.content == "# 计划".encode("utf-8")
            assert "filename*=utf-8''%E8%AE%A1%E5%88%92.md" in response.headers["content-disposition"]

            forbidden = client.get(
                f"/event-butler/files/{file_id}/download",
                headers={"Authorization": f"Bearer {other_token}"},
            )
            assert forbidden.status_code == 404
    finally:
        main.app.dependency_overrides.pop(main.get_session, None)
        main.AUTH_TOKENS.clear()
