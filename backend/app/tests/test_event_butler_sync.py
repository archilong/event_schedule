import asyncio
import threading
import time
from datetime import datetime, timedelta, timezone
from uuid import uuid4

from fastapi.testclient import TestClient
from sqlmodel import Session, SQLModel, create_engine, select

from app import main
from app.models import Birthday, ButlerMessage, ButlerTurn, ModelProfile
from app.services.event_butler import CreatedBirthdaySpec, EventButlerModelError, EventButlerReply


def _wait_for(predicate, timeout=4.0):
    deadline = time.monotonic() + timeout
    while time.monotonic() < deadline:
        if predicate():
            return True
        time.sleep(0.03)
    return False


def _setup_client(monkeypatch, tmp_path):
    engine = create_engine(
        f"sqlite:///{tmp_path / f'butler-sync-{uuid4().hex}.db'}",
        connect_args={"check_same_thread": False},
    )
    SQLModel.metadata.create_all(engine)
    monkeypatch.setattr(main, "engine", engine)
    monkeypatch.setattr(main, "init_db", lambda: None)
    monkeypatch.setattr(main, "seed_defaults", lambda *_args, **_kwargs: None)
    monkeypatch.setattr(main, "start_backup_scheduler", lambda: None)
    monkeypatch.setattr(main, "UPLOAD_DIR", tmp_path / "uploads")
    monkeypatch.setattr(main, "BUTLER_FILE_DIR", tmp_path / "butler_files")

    def override_session():
        with Session(engine) as session:
            yield session

    main.app.dependency_overrides[main.get_session] = override_session
    return engine


def _register_user(client: TestClient, engine):
    username = f"butler-sync-{uuid4().hex}"
    password = "butler-sync-password"
    registered = client.post(
        "/auth/register",
        json={"username": username, "password": password},
    )
    assert registered.status_code == 200, registered.text
    payload = registered.json()
    with Session(engine) as session:
        profile = ModelProfile(
            user_id=payload["user"]["id"],
            name="test-model",
            provider="openai",
            base_url="https://example.com/v1",
            model_id="test-model",
            api_key="test-key",
            supports_text=True,
            supports_vision=True,
            use_ocr=False,
            is_default=True,
        )
        session.add(profile)
        session.commit()
    return username, password, payload["token"]


def _create_conversation(client: TestClient, headers: dict[str, str], title: str) -> str:
    created = client.post(
        "/event-butler/conversations",
        headers=headers,
        json={"title": title},
    )
    assert created.status_code == 200, created.text
    return created.json()["id"]


def test_message_is_persisted_immediately_and_reply_completes_in_background(
    monkeypatch,
    tmp_path,
):
    engine = _setup_client(monkeypatch, tmp_path)
    started = threading.Event()
    release = threading.Event()

    class BlockingButler:
        def __init__(self, _profile):
            pass

        async def chat(self, **kwargs):
            started.set()
            await asyncio.to_thread(release.wait, 5)
            return EventButlerReply(content="后台完成", engine="test")

    monkeypatch.setattr(main, "EventButlerService", BlockingButler)
    try:
        with TestClient(main.app) as client:
            username, password, token = _register_user(client, engine)
            headers = {"Authorization": f"Bearer {token}"}
            conversation_id = _create_conversation(client, headers, "同步会话")

            began = time.monotonic()
            submitted = client.post(
                f"/event-butler/conversations/{conversation_id}/messages",
                headers=headers,
                json={
                    "content": "第一台设备发送",
                    "client_turn_id": "device-a-turn-1",
                },
            )
            elapsed = time.monotonic() - began
            assert submitted.status_code == 200, submitted.text
            assert elapsed < 1.0
            submitted_payload = submitted.json()
            assert submitted_payload["assistant_message"] is None
            assert submitted_payload["user_message"]["content"] == "第一台设备发送"

            assert started.wait(2)
            second_login = client.post(
                "/auth/login",
                json={"username": username, "password": password},
            )
            second_headers = {
                "Authorization": f"Bearer {second_login.json()['token']}"
            }
            issued_at = datetime.now(timezone.utc)
            concurrent_write = client.post(
                "/events",
                headers=second_headers,
                json={
                    "title": "AI 生成期间的并发写入",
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
            assert concurrent_write.status_code == 200, concurrent_write.text
            initial = client.get(
                "/event-butler/sync?cursor=0",
                headers=second_headers,
            )
            assert initial.status_code == 200
            initial_payload = initial.json()
            assert any(
                message["content"] == "第一台设备发送"
                for message in initial_payload["messages"]
            )
            assert not any(
                message["role"] == "assistant"
                for message in initial_payload["messages"]
            )
            cursor = initial_payload["cursor"]

            release.set()
            completed_payload = None
            for _ in range(80):
                polled = client.get(
                    f"/event-butler/sync?cursor={cursor}",
                    headers=second_headers,
                )
                assert polled.status_code == 200
                completed_payload = polled.json()
                if any(
                    message["role"] == "assistant"
                    and message["content"] == "后台完成"
                    for message in completed_payload["messages"]
                ):
                    break
                time.sleep(0.03)
            assert completed_payload is not None
            assert any(
                message["content"] == "后台完成"
                for message in completed_payload["messages"]
            )
            assert any(
                turn["status"] == "completed"
                for turn in completed_payload["turns"]
            )

            with Session(engine) as session:
                user_messages = session.exec(
                    select(ButlerMessage).where(ButlerMessage.role == "user")
                ).all()
                assert len(user_messages) == 1
    finally:
        main.app.dependency_overrides.pop(main.get_session, None)


def test_client_turn_id_is_idempotent_across_devices(monkeypatch, tmp_path):
    engine = _setup_client(monkeypatch, tmp_path)
    release = threading.Event()

    class BlockingButler:
        def __init__(self, _profile):
            pass

        async def chat(self, **kwargs):
            await asyncio.to_thread(release.wait, 5)
            return EventButlerReply(content="只生成一次", engine="test")

    monkeypatch.setattr(main, "EventButlerService", BlockingButler)
    try:
        with TestClient(main.app) as client:
            _, _, token = _register_user(client, engine)
            headers = {"Authorization": f"Bearer {token}"}
            conversation_id = _create_conversation(client, headers, "幂等会话")

            first = client.post(
                f"/event-butler/conversations/{conversation_id}/messages",
                headers=headers,
                json={
                    "content": "重试也只发一次",
                    "client_turn_id": "same-turn-id",
                },
            )
            second = client.post(
                f"/event-butler/conversations/{conversation_id}/messages",
                headers=headers,
                json={
                    "content": "重试也只发一次",
                    "client_turn_id": "same-turn-id",
                },
            )
            assert first.status_code == 200
            assert second.status_code == 200
            assert first.json()["turn"]["id"] == second.json()["turn"]["id"]
            assert first.json()["user_message"]["id"] == second.json()["user_message"]["id"]
            with Session(engine) as session:
                turns = session.exec(select(ButlerTurn)).all()
                messages = session.exec(
                    select(ButlerMessage).where(ButlerMessage.role == "user")
                ).all()
                assert len(turns) == 1
                assert len(messages) == 1
            release.set()
    finally:
        main.app.dependency_overrides.pop(main.get_session, None)


def test_legacy_request_without_client_turn_id_still_waits_for_full_reply(
    monkeypatch,
    tmp_path,
):
    engine = _setup_client(monkeypatch, tmp_path)

    class InstantButler:
        def __init__(self, _profile):
            pass

        async def chat(self, **kwargs):
            return EventButlerReply(content="兼容回复", engine="test")

    monkeypatch.setattr(main, "EventButlerService", InstantButler)
    try:
        with TestClient(main.app) as client:
            _, _, token = _register_user(client, engine)
            headers = {"Authorization": f"Bearer {token}"}
            conversation_id = _create_conversation(client, headers, "旧客户端兼容")
            submitted = client.post(
                f"/event-butler/conversations/{conversation_id}/messages",
                headers=headers,
                json={"content": "旧客户端消息"},
            )
            assert submitted.status_code == 200, submitted.text
            payload = submitted.json()
            assert payload["turn"]["status"] == "completed"
            assert payload["assistant_message"]["content"] == "兼容回复"
    finally:
        main.app.dependency_overrides.pop(main.get_session, None)


def test_upload_persists_message_before_extraction_and_ai_finish(monkeypatch, tmp_path):
    engine = _setup_client(monkeypatch, tmp_path)
    captured_question: dict[str, str] = {}
    release = threading.Event()

    class UploadButler:
        def __init__(self, _profile):
            pass

        async def chat(self, **kwargs):
            captured_question["value"] = kwargs["question"]
            await asyncio.to_thread(release.wait, 5)
            return EventButlerReply(content="附件处理完成", engine="test")

    monkeypatch.setattr(main, "EventButlerService", UploadButler)
    try:
        with TestClient(main.app) as client:
            _, _, token = _register_user(client, engine)
            headers = {"Authorization": f"Bearer {token}"}
            conversation_id = _create_conversation(client, headers, "附件同步")

            uploaded = client.post(
                f"/event-butler/conversations/{conversation_id}/messages/upload",
                headers=headers,
                data={
                    "content": "请分析附件",
                    "client_turn_id": "upload-turn-1",
                },
                files=[
                    (
                        "files",
                        ("todo.txt", "明天提交报告".encode("utf-8"), "text/plain"),
                    )
                ],
            )
            assert uploaded.status_code == 200, uploaded.text
            assert uploaded.json()["assistant_message"] is None
            assert uploaded.json()["user_message"]["attachments"][0]["name"] == "todo.txt"

            assert _wait_for(lambda: "value" in captured_question)
            assert "明天提交报告" in captured_question["value"]
            visible = client.get("/event-butler/sync?cursor=0", headers=headers)
            assert visible.status_code == 200
            assert any(
                message["content"] == "请分析附件"
                and message["attachments"][0]["name"] == "todo.txt"
                for message in visible.json()["messages"]
            )
            release.set()
    finally:
        main.app.dependency_overrides.pop(main.get_session, None)


def test_upload_birthdays_are_persisted_for_the_uploading_user(monkeypatch, tmp_path):
    engine = _setup_client(monkeypatch, tmp_path)

    class BirthdayButler:
        def __init__(self, _profile):
            pass

        async def chat(self, **kwargs):
            assert kwargs["image_data_urls"]
            return EventButlerReply(
                content="已记录图片里的生日。",
                engine="test",
                created_birthdays=(
                    CreatedBirthdaySpec(
                        name="小林",
                        calendar_type="lunar",
                        birth_month=8,
                        birth_day=15,
                    ),
                ),
            )

    monkeypatch.setattr(main, "EventButlerService", BirthdayButler)
    try:
        with TestClient(main.app) as client:
            _, _, token = _register_user(client, engine)
            headers = {"Authorization": f"Bearer {token}"}
            conversation_id = _create_conversation(client, headers, "图片生日")
            uploaded = client.post(
                f"/event-butler/conversations/{conversation_id}/messages/upload",
                headers=headers,
                data={
                    "content": "根据这张图片创建生日",
                    "client_turn_id": "birthday-upload-turn",
                },
                files=[
                    (
                        "files",
                        ("birthday.png", b"\x89PNG\r\n\x1a\nbirthday", "image/png"),
                    )
                ],
            )
            assert uploaded.status_code == 200, uploaded.text
            def birthday_persisted():
                with Session(engine) as session:
                    return bool(session.exec(select(Birthday)).all())

            assert _wait_for(birthday_persisted)
            with Session(engine) as session:
                items = session.exec(select(Birthday)).all()
                assert [(item.name, item.calendar_type) for item in items] == [
                    ("小林", "lunar")
                ]
    finally:
        main.app.dependency_overrides.pop(main.get_session, None)


def test_legacy_deepseek_flash_profile_is_upgraded_before_image_upload(monkeypatch, tmp_path):
    engine = _setup_client(monkeypatch, tmp_path)

    class VisionButler:
        def __init__(self, _profile):
            pass

        async def chat(self, **kwargs):
            assert kwargs["image_data_urls"]
            return EventButlerReply(content="视觉图片处理完成", engine="test")

    monkeypatch.setattr(main, "EventButlerService", VisionButler)
    try:
        with TestClient(main.app) as client:
            _, _, token = _register_user(client, engine)
            headers = {"Authorization": f"Bearer {token}"}
            with Session(engine) as session:
                profile = session.exec(
                    select(ModelProfile).where(ModelProfile.is_default == True)  # noqa: E712
                ).first()
                assert profile is not None
                profile.provider = "deepseek"
                profile.model_id = "deepseek-v4.1-flash"
                profile.supports_vision = False
                profile.use_ocr = True
                session.add(profile)
                session.commit()
            conversation_id = _create_conversation(client, headers, "旧配置图片生日")
            uploaded = client.post(
                f"/event-butler/conversations/{conversation_id}/messages/upload",
                headers=headers,
                data={
                    "content": "识别图片中的生日",
                    "client_turn_id": "legacy-vision-upload",
                },
                files=[
                    (
                        "files",
                        ("birthday.png", b"\x89PNG\r\n\x1a\nbirthday", "image/png"),
                    )
                ],
            )
            assert uploaded.status_code == 200, uploaded.text
            assert _wait_for(
                lambda: bool(
                    client.get("/event-butler/sync?cursor=0", headers=headers).json()["messages"]
                )
            )
            with Session(engine) as session:
                profile = session.exec(
                    select(ModelProfile).where(ModelProfile.is_default == True)  # noqa: E712
                ).first()
                assert profile is not None
                assert profile.supports_vision is True
                assert profile.use_ocr is False
    finally:
        main.app.dependency_overrides.pop(main.get_session, None)


def test_same_conversation_is_serial_and_different_conversations_run_in_parallel(
    monkeypatch,
    tmp_path,
):
    engine = _setup_client(monkeypatch, tmp_path)
    release_first = threading.Event()
    started: dict[str, float] = {}
    finished: dict[str, float] = {}

    class OrderedButler:
        def __init__(self, _profile):
            pass

        async def chat(self, **kwargs):
            question = kwargs["question"]
            started[question] = time.monotonic()
            if question == "same-1":
                await asyncio.to_thread(release_first.wait, 5)
            await asyncio.sleep(0.03)
            finished[question] = time.monotonic()
            return EventButlerReply(content=f"回复:{question}", engine="test")

    monkeypatch.setattr(main, "EventButlerService", OrderedButler)
    try:
        with TestClient(main.app) as client:
            _, _, token = _register_user(client, engine)
            headers = {"Authorization": f"Bearer {token}"}
            first_conversation = _create_conversation(client, headers, "会话 A")
            second_conversation = _create_conversation(client, headers, "会话 B")

            first = client.post(
                f"/event-butler/conversations/{first_conversation}/messages",
                headers=headers,
                json={"content": "same-1", "client_turn_id": "same-1"},
            )
            assert first.status_code == 200
            assert _wait_for(lambda: "same-1" in started)

            second = client.post(
                f"/event-butler/conversations/{first_conversation}/messages",
                headers=headers,
                json={"content": "same-2", "client_turn_id": "same-2"},
            )
            other = client.post(
                f"/event-butler/conversations/{second_conversation}/messages",
                headers=headers,
                json={"content": "other-1", "client_turn_id": "other-1"},
            )
            assert second.status_code == 200
            assert other.status_code == 200
            assert _wait_for(lambda: "other-1" in started)
            time.sleep(0.12)
            assert "same-2" not in started

            release_first.set()
            assert _wait_for(lambda: "same-2" in started)
            assert finished["same-1"] <= started["same-2"]

            def first_conversation_completed():
                with Session(engine) as session:
                    turns = session.exec(
                        select(ButlerTurn).where(
                            ButlerTurn.conversation_id == first_conversation
                        )
                    ).all()
                    return len(turns) == 2 and all(
                        turn.status == "completed" for turn in turns
                    )

            assert _wait_for(first_conversation_completed)
            ordered_messages = client.get(
                f"/event-butler/conversations/{first_conversation}/messages",
                headers=headers,
            )
            assert ordered_messages.status_code == 200
            assert [item["content"] for item in ordered_messages.json()] == [
                "same-1",
                "回复:same-1",
                "same-2",
                "回复:same-2",
            ]
    finally:
        main.app.dependency_overrides.pop(main.get_session, None)


def test_failed_turn_is_visible_and_can_be_retried(monkeypatch, tmp_path):
    engine = _setup_client(monkeypatch, tmp_path)
    state = {"fail": True}

    class RetryButler:
        def __init__(self, _profile):
            pass

        async def chat(self, **kwargs):
            if state["fail"]:
                state["fail"] = False
                raise EventButlerModelError("模型暂时不可用")
            return EventButlerReply(content="重试成功", engine="test")

    monkeypatch.setattr(main, "EventButlerService", RetryButler)
    try:
        with TestClient(main.app) as client:
            _, _, token = _register_user(client, engine)
            headers = {"Authorization": f"Bearer {token}"}
            conversation_id = _create_conversation(client, headers, "失败重试")
            submitted = client.post(
                f"/event-butler/conversations/{conversation_id}/messages",
                headers=headers,
                json={"content": "请回复", "client_turn_id": "retry-turn"},
            )
            assert submitted.status_code == 200
            turn_id = submitted.json()["turn"]["id"]

            def turn_failed():
                with Session(engine) as session:
                    turn = session.get(ButlerTurn, turn_id)
                    return bool(turn and turn.status == "failed")

            assert _wait_for(turn_failed)
            initial = client.get("/event-butler/sync?cursor=0", headers=headers)
            assert initial.status_code == 200
            initial_payload = initial.json()
            assert any(
                turn["id"] == turn_id
                and turn["status"] == "failed"
                and "模型暂时不可用" in turn["error"]
                for turn in initial_payload["turns"]
            )
            assert any(
                message["role"] == "user" and message["content"] == "请回复"
                for message in initial_payload["messages"]
            )
            cursor = initial_payload["cursor"]

            retried = client.post(
                f"/event-butler/conversations/{conversation_id}/turns/{turn_id}/retry",
                headers=headers,
            )
            assert retried.status_code == 200, retried.text
            assert retried.json()["turn"]["status"] == "queued"

            completed = None
            for _ in range(80):
                polled = client.get(
                    f"/event-butler/sync?cursor={cursor}",
                    headers=headers,
                )
                completed = polled.json()
                if any(
                    message["role"] == "assistant"
                    and message["content"] == "重试成功"
                    for message in completed["messages"]
                ):
                    break
                time.sleep(0.03)
            assert completed is not None
            assert any(
                message["content"] == "重试成功" for message in completed["messages"]
            )
            with Session(engine) as session:
                user_messages = session.exec(
                    select(ButlerMessage).where(ButlerMessage.role == "user")
                ).all()
                assert len(user_messages) == 1
    finally:
        main.app.dependency_overrides.pop(main.get_session, None)


def test_sync_cursor_reports_conversation_deletion(monkeypatch, tmp_path):
    engine = _setup_client(monkeypatch, tmp_path)

    class InstantButler:
        def __init__(self, _profile):
            pass

        async def chat(self, **kwargs):
            return EventButlerReply(content="完成", engine="test")

    monkeypatch.setattr(main, "EventButlerService", InstantButler)
    try:
        with TestClient(main.app) as client:
            _, _, token = _register_user(client, engine)
            headers = {"Authorization": f"Bearer {token}"}
            empty_sync = client.get("/event-butler/sync?cursor=0", headers=headers)
            assert empty_sync.status_code == 200
            assert empty_sync.json()["cursor"] > 0
            unchanged = client.get(
                f"/event-butler/sync?cursor={empty_sync.json()['cursor']}",
                headers=headers,
            )
            assert unchanged.status_code == 200
            assert unchanged.json()["conversations"] == []
            assert unchanged.json()["messages"] == []

            conversation_id = _create_conversation(client, headers, "待删除")
            initial = client.get("/event-butler/sync?cursor=0", headers=headers)
            cursor = initial.json()["cursor"]

            deleted = client.delete(
                f"/event-butler/conversations/{conversation_id}",
                headers=headers,
            )
            assert deleted.status_code == 200
            incremental = client.get(
                f"/event-butler/sync?cursor={cursor}",
                headers=headers,
            )
            assert incremental.status_code == 200
            assert conversation_id in incremental.json()["deleted_conversation_ids"]
    finally:
        main.app.dependency_overrides.pop(main.get_session, None)
