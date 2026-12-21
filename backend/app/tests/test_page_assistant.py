import asyncio
import json
from pathlib import Path
import time
from datetime import datetime, timedelta, timezone
from uuid import uuid4

import pytest
from fastapi.testclient import TestClient
from sqlmodel import Session, SQLModel, create_engine, select

from app import main
from app.models import Anniversary, Birthday, ButlerConversation, Event, Holiday, ModelProfile, Note, Source, SourceType, User
from app.services import page_assistant
from app.services.notes import refresh_note_knowledge_index
from app.services.page_assistant import (
    EphemeralPageTaskStore,
    PageAssistantTaskManager,
    PageAssistantRunner,
    PageAssistantToolError,
    PageToolbox,
    PAGE_SKILLS,
    create_ephemeral_page_task,
    replace_note_content_preserving_images,
    replace_text_in_html,
)


def _engine():
    engine = create_engine("sqlite:///:memory:", connect_args={"check_same_thread": False})
    SQLModel.metadata.create_all(engine)
    return engine


def _user(session: Session, name: str) -> User:
    user = User(username=name, password_hash="test")
    session.add(user)
    session.commit()
    session.refresh(user)
    return user


def _note(session: Session, user: User, html: str = "<p>旧内容</p>") -> Note:
    note = Note(
        user_id=user.id,
        title="项目复盘",
        content_html=html,
        plain_text="旧内容",
        tags_json='["工作"]',
    )
    session.add(note)
    session.commit()
    session.refresh(note)
    return note


def test_page_skills_are_scoped_and_butler_has_no_floating_skill():
    assert page_assistant.resolve_page_skill("notes").id == "note.editor.v1"
    assert page_assistant.resolve_page_skill("notes", "knowledge").id == "knowledge.personal.v1"
    assert page_assistant.resolve_page_skill("notes", "birthdays").id == "birthday.records.v1"
    assert page_assistant.resolve_page_skill("notes", "anniversaries").id == "anniversary.records.v1"
    assert page_assistant.resolve_page_skill("notes", "holidays").id == "holiday.records.v1"
    assert page_assistant.resolve_page_skill("calendar").id == "calendar.agenda.v1"
    with pytest.raises(page_assistant.PageAssistantError):
        page_assistant.resolve_page_skill("butler")
    assert "delete_event" not in PAGE_SKILLS["events.overview.v1"].tools


def test_birthday_page_skill_lists_creates_and_updates_birthdays():
    engine = _engine()
    with Session(engine) as session:
        user = _user(session, "birthday-user")
        other = _user(session, "birthday-other")
        session.add(Birthday(user_id=other.id, name="别人的生日", birth_month=5, birth_day=6))
        session.commit()
        task = create_ephemeral_page_task(
            EphemeralPageTaskStore(),
            session,
            user_id=user.id,
            view="notes",
            page_kind="birthdays",
            page_label="生日",
        )
        assert task.skill_id == "birthday.records.v1"
        toolbox = PageToolbox(
            session=session,
            task=task,
            skill=PAGE_SKILLS[task.skill_id],
        )
        created = asyncio.run(
            toolbox.execute(
                "create_birthday",
                {
                    "name": "小林",
                    "calendar_type": "lunar",
                    "birth_month": 8,
                    "birth_day": 15,
                    "reminder_time": "",
                },
            )
        )
        assert created["status"] == "created"
        assert created["birthday"]["reminder_time"] == "10:00"
        birthday_id = created["birthday"]["id"]
        events = toolbox.drain_events()
        assert events[-1]["resource_type"] == "birthday"
        assert events[-1]["action"] == "created"

        listed = asyncio.run(toolbox.execute("list_birthdays", {"query": "小林"}))
        assert [item["name"] for item in listed["birthdays"]] == ["小林"]
        assert all(item["name"] != "别人的生日" for item in listed["birthdays"])

        updated = asyncio.run(
            toolbox.execute(
                "update_birthday",
                {
                    "birthday_id": birthday_id,
                    "reminder_time": "09:30",
                    "notes": "喜欢蛋糕",
                },
            )
        )
        assert updated["status"] == "applied"
        assert updated["birthday"]["reminder_time"] == "09:30"
        events = toolbox.drain_events()
        assert events[-1]["resource_type"] == "birthday"
        assert events[-1]["action"] == "updated"


def test_anniversary_page_skill_lists_creates_and_updates_anniversaries():
    engine = _engine()
    with Session(engine) as session:
        user = _user(session, "anniversary-user")
        other = _user(session, "anniversary-other")
        session.add(Anniversary(user_id=other.id, name="别人的纪念日", anniversary_month=5, anniversary_day=6))
        session.commit()
        task = create_ephemeral_page_task(
            EphemeralPageTaskStore(),
            session,
            user_id=user.id,
            view="notes",
            page_kind="anniversaries",
            page_label="纪念日",
        )
        assert task.skill_id == "anniversary.records.v1"
        toolbox = PageToolbox(session=session, task=task, skill=PAGE_SKILLS[task.skill_id])
        created = asyncio.run(
            toolbox.execute(
                "create_anniversary",
                {
                    "name": "结婚纪念日",
                    "calendar_type": "lunar",
                    "anniversary_month": 8,
                    "anniversary_day": 15,
                    "reminder_time": "",
                },
            )
        )
        assert created["status"] == "created"
        assert created["anniversary"]["reminder_time"] == "10:00"
        anniversary_id = created["anniversary"]["id"]
        events = toolbox.drain_events()
        assert events[-1]["resource_type"] == "anniversary"
        assert events[-1]["action"] == "created"

        listed = asyncio.run(toolbox.execute("list_anniversaries", {"query": "结婚"}))
        assert [item["name"] for item in listed["anniversaries"]] == ["结婚纪念日"]
        assert all(item["name"] != "别人的纪念日" for item in listed["anniversaries"])

        updated = asyncio.run(
            toolbox.execute(
                "update_anniversary",
                {
                    "anniversary_id": anniversary_id,
                    "reminder_time": "09:30",
                    "notes": "一起吃晚饭",
                },
            )
        )
        assert updated["status"] == "applied"
        assert updated["anniversary"]["reminder_time"] == "09:30"
        events = toolbox.drain_events()
        assert events[-1]["resource_type"] == "anniversary"
        assert events[-1]["action"] == "updated"


def test_holiday_page_skill_lists_creates_and_updates_holidays():
    engine = _engine()
    with Session(engine) as session:
        user = _user(session, "holiday-page-user")
        other = _user(session, "holiday-page-other")
        session.add(Holiday(user_id=other.id, name="别人的节日", month=5, day=6))
        session.commit()
        task = create_ephemeral_page_task(
            EphemeralPageTaskStore(),
            session,
            user_id=user.id,
            view="notes",
            page_kind="holidays",
            page_label="节日",
        )
        assert task.skill_id == "holiday.records.v1"
        assert task.page_label == "节日"
        toolbox = PageToolbox(session=session, task=task, skill=PAGE_SKILLS[task.skill_id])
        created = asyncio.run(
            toolbox.execute(
                "create_holiday",
                {
                    "name": "重阳节",
                    "calendar_type": "lunar",
                    "month": 9,
                    "day": 9,
                    "reminder_time": "",
                },
            )
        )
        assert created["status"] == "created"
        assert created["holiday"]["reminder_time"] == "10:00"
        assert created["holiday"]["show_on_calendar"] is True
        holiday_id = created["holiday"]["id"]
        events = toolbox.drain_events()
        assert events[-1]["resource_type"] == "holiday"
        assert events[-1]["action"] == "created"

        listed = asyncio.run(toolbox.execute("list_holidays", {"query": "重阳"}))
        assert [item["name"] for item in listed["holidays"]] == ["重阳节"]
        assert all(item["name"] != "别人的节日" for item in listed["holidays"])

        updated = asyncio.run(
            toolbox.execute(
                "update_holiday",
                {
                    "holiday_id": holiday_id,
                    "reminder_time": "09:30",
                    "show_on_calendar": False,
                },
            )
        )
        assert updated["status"] == "applied"
        assert updated["holiday"]["reminder_time"] == "09:30"
        assert updated["holiday"]["show_on_calendar"] is False


def test_holiday_page_skill_reports_dynamic_solar_term_dates():
    engine = _engine()
    with Session(engine) as session:
        user = _user(session, "holiday-term-user")
        session.add(Holiday(
            user_id=user.id,
            name="冬至",
            calendar_type="solar",
            month=12,
            day=22,
            builtin_key="solar-term-dongzhi",
        ))
        session.commit()
        task = create_ephemeral_page_task(
            EphemeralPageTaskStore(),
            session,
            user_id=user.id,
            view="notes",
            page_kind="holidays",
            page_label="节日",
        )
        toolbox = PageToolbox(session=session, task=task, skill=PAGE_SKILLS[task.skill_id])
        listed = asyncio.run(toolbox.execute("list_holidays", {"query": "冬至"}))
        assert listed["holidays"][0]["name"] == "冬至"
        assert (listed["holidays"][0]["month"], listed["holidays"][0]["day"]) == (12, 22)


def test_page_task_attachment_snapshot_and_vision_runner(monkeypatch, tmp_path):
    engine = _engine()
    with Session(engine) as session:
        user = _user(session, "page-vision-user")
        image_path = tmp_path / "birthday.png"
        image_path.write_bytes(b"\x89PNG\r\n\x1a\nbirthday-image")
        source = Source(
            user_id=user.id,
            type=SourceType.image,
            original_name="birthday.png",
            content_text="",
            file_path=str(image_path),
        )
        session.add(source)
        session.commit()
        session.refresh(source)
        profile = ModelProfile(
            user_id=user.id,
            name="vision",
            provider="openai",
            base_url="https://example.com/v1",
            model_id="vision-model",
            api_key="test-key",
            supports_vision=True,
            use_ocr=False,
        )
        store = EphemeralPageTaskStore()
        task = create_ephemeral_page_task(
            store,
            session,
            user_id=user.id,
            view="notes",
            page_kind="birthdays",
            page_label="生日",
        )
        attachments = [{"name": "birthday.png", "kind": "image", "source_id": source.id}]
        task, turn, created = store.start_turn(
            user.id,
            task.id,
            "",
            "vision-turn-1",
            attachments,
        )
        assert created is True
        assert turn.content == page_assistant.default_page_attachment_prompt(
            "birthday.records.v1"
        )
        snapshot = store.snapshot(user.id, task.id)
        assert snapshot["turns"][0]["attachments"] == attachments

        captured_messages: list[dict[str, object]] = []

        async def fake_call(profile_arg, messages, tools):
            del profile_arg, tools
            captured_messages.extend(messages)
            return {"content": "图片已识别。"}

        monkeypatch.setattr(page_assistant, "_call_chat_model", fake_call)

        async def collect():
            runner = PageAssistantRunner(profile)
            return [
                event
                async for event in runner.stream(
                    session=session,
                    task=task,
                    question=turn.content,
                    attachments=turn.attachments,
                )
            ]

        events = asyncio.run(collect())
        assert events[-1]["type"] == "task.completed"
        last_user = next(
            message
            for message in reversed(captured_messages)
            if message.get("role") == "user"
        )
        content = last_user["content"]
        assert isinstance(content, list)
        assert any(
            isinstance(part, dict)
            and part.get("type") == "image_url"
            and str(part["image_url"]["url"]).startswith("data:image/png;base64,")
            for part in content
        )


def test_birthday_image_ocr_can_create_birthday_record(monkeypatch, tmp_path):
    engine = _engine()
    with Session(engine) as session:
        user = _user(session, "page-image-birthday-user")
        image_path = tmp_path / "friend.png"
        image_path.write_bytes(b"fake-image")
        source = Source(
            user_id=user.id,
            type=SourceType.image,
            original_name="friend.png",
            content_text="",
            file_path=str(image_path),
        )
        session.add(source)
        session.commit()
        session.refresh(source)
        profile = ModelProfile(
            user_id=user.id,
            name="text-only",
            provider="openai",
            base_url="https://example.com/v1",
            model_id="text-model",
            api_key="test-key",
            supports_vision=False,
            use_ocr=True,
        )
        task = create_ephemeral_page_task(
            EphemeralPageTaskStore(),
            session,
            user_id=user.id,
            view="notes",
            page_kind="birthdays",
            page_label="生日",
        )

        async def fake_ocr(path):
            assert path == image_path
            return ("姓名：小林\n生日：农历八月十五\n", [])

        calls = 0

        async def fake_call(profile_arg, messages, tools):
            nonlocal calls
            del profile_arg, tools
            calls += 1
            if calls == 1:
                assert any(
                    "小林" in str(message.get("content") or "")
                    for message in messages
                    if message.get("role") == "user"
                )
                return {
                    "content": "",
                    "tool_calls": [
                        {
                            "id": "birthday-image-call-1",
                            "function": {
                                "name": "create_birthday",
                                "arguments": json.dumps(
                                    {
                                        "name": "小林",
                                        "calendar_type": "lunar",
                                        "birth_month": 8,
                                        "birth_day": 15,
                                    },
                                    ensure_ascii=False,
                                ),
                            },
                        }
                    ],
                }
            return {"content": "已为小林创建农历八月十五的生日记录。"}

        monkeypatch.setattr(page_assistant, "extract_text_from_image", fake_ocr)
        monkeypatch.setattr(page_assistant, "_call_chat_model", fake_call)

        async def collect():
            runner = PageAssistantRunner(profile)
            return [
                event
                async for event in runner.stream(
                    session=session,
                    task=task,
                    question="请识别图片里的生日并创建",
                    attachments=[
                        {
                            "name": "friend.png",
                            "kind": "image",
                            "source_id": source.id,
                        }
                    ],
                )
            ]

        events = asyncio.run(collect())
        assert calls == 2
        assert events[-1]["type"] == "task.completed"
        birthday = session.exec(
            select(Birthday).where(Birthday.user_id == user.id)
        ).one()
        assert birthday.name == "小林"
        assert birthday.calendar_type == "lunar"
        assert birthday.birth_month == 8
        assert birthday.birth_day == 15
        assert birthday.reminder_time == "10:00"
        assert any(
            event["type"] == "resource.updated"
            and event["resource_type"] == "birthday"
            for event in events
        )


def test_page_vision_sends_original_image_even_when_ocr_enabled(monkeypatch, tmp_path):
    engine = _engine()
    with Session(engine) as session:
        user = _user(session, "page-vision-fallback-user")
        image_path = tmp_path / "handwritten.png"
        image_path.write_bytes(b"\x89PNG\r\n\x1a\nhandwritten-image")
        source = Source(
            user_id=user.id,
            type=SourceType.image,
            original_name="handwritten.png",
            content_text="",
            file_path=str(image_path),
        )
        session.add(source)
        session.commit()
        session.refresh(source)
        profile = ModelProfile(
            user_id=user.id,
            name="vision-with-ocr",
            provider="openai",
            base_url="https://example.com/v1",
            model_id="vision-model",
            api_key="test-key",
            supports_vision=True,
            use_ocr=True,
        )
        task = create_ephemeral_page_task(
            EphemeralPageTaskStore(),
            session,
            user_id=user.id,
            view="notes",
            page_kind="birthdays",
            page_label="生日",
        )

        async def fake_ocr(path):
            raise AssertionError("vision models must not fall back to OCR when an image is available")

        captured: list[dict[str, object]] = []

        async def fake_call(profile_arg, messages, tools):
            del profile_arg, tools
            captured.extend(messages)
            return {"content": "已通过视觉识别图片。"}

        monkeypatch.setattr(page_assistant, "extract_text_from_image", fake_ocr)
        monkeypatch.setattr(page_assistant, "_call_chat_model", fake_call)

        async def collect():
            runner = PageAssistantRunner(profile)
            return [
                event
                async for event in runner.stream(
                    session=session,
                    task=task,
                    question="请识别这张手写生日图片",
                    attachments=[
                        {
                            "name": "handwritten.png",
                            "kind": "image",
                            "source_id": source.id,
                        }
                    ],
                )
            ]

        events = asyncio.run(collect())
        assert events[-1]["type"] == "task.completed"
        last_user = next(
            message
            for message in reversed(captured)
            if message.get("role") == "user"
        )
        content = last_user["content"]
        assert isinstance(content, list)
        assert any(
            isinstance(part, dict) and part.get("type") == "image_url"
            for part in content
        )


def test_page_task_keeps_final_reply_after_old_max_lifetime():
    store = EphemeralPageTaskStore()
    now = time.time()
    task = page_assistant.EphemeralPageTask(
        id="long-lived-page-task",
        user_id="long-lived-user",
        view="notes",
        skill_id="birthday.records.v1",
        page_label="生日",
        resource_id=None,
        created_at=now - 3 * 60 * 60,
        expires_at=now + 1,
    )
    turn = page_assistant.PageAssistantTurn(id="long-turn", content="识别图片")
    task.turns.append(turn)
    task.running_turn_id = turn.id
    store._tasks[task.id] = task

    store.apply_event(
        task.user_id,
        task.id,
        turn.id,
        {"type": "task.completed", "message": "已创建生日记录"},
    )

    snapshot = store.snapshot(task.user_id, task.id)
    assert snapshot["status"] == "completed"
    assert snapshot["turns"][0]["result"] == "已创建生日记录"


def test_knowledge_tools_list_and_read_only_enabled_notes_for_current_user():
    engine = _engine()
    with Session(engine) as session:
        user = _user(session, "knowledge-user")
        other = _user(session, "knowledge-other")
        enabled_text = "项目复盘" + "详细结论。" * 80 + "检索锚点"
        enabled = Note(
            user_id=user.id,
            title="项目复盘",
            content_html=f"<p>{enabled_text}</p>",
            plain_text=enabled_text,
            tags_json='["工作"]',
            knowledge_enabled=True,
        )
        disabled = Note(
            user_id=user.id,
            title="未收录笔记",
            content_html="<p>不应读取</p>",
            plain_text="不应读取",
            knowledge_enabled=False,
        )
        foreign = Note(
            user_id=other.id,
            title="其他账户笔记",
            content_html="<p>其他账户正文</p>",
            plain_text="其他账户正文",
            knowledge_enabled=True,
        )
        session.add_all([enabled, disabled, foreign])
        session.commit()
        session.refresh(enabled)
        session.refresh(disabled)
        session.refresh(foreign)
        refresh_note_knowledge_index(session, enabled)
        session.commit()

        task = create_ephemeral_page_task(
            EphemeralPageTaskStore(),
            session,
            user_id=user.id,
            view="notes",
            page_kind="knowledge",
            page_label="个人知识库",
        )
        toolbox = PageToolbox(
            session=session,
            task=task,
            skill=PAGE_SKILLS[task.skill_id],
        )
        listed = asyncio.run(toolbox.execute("list_personal_knowledge", {}))
        assert listed["note_count"] == 1
        assert [note["note_id"] for note in listed["notes"]] == [enabled.id]

        read = asyncio.run(
            toolbox.execute(
                "get_personal_knowledge_note",
                {"note_id": enabled.id},
            )
        )
        assert read["title"] == "项目复盘"
        assert "详细结论" in read["content"]
        for blocked_id in (disabled.id, foreign.id):
            with pytest.raises(PageAssistantToolError):
                asyncio.run(
                    toolbox.execute(
                        "get_personal_knowledge_note",
                        {"note_id": blocked_id},
                    )
                )

        searched = asyncio.run(
            toolbox.execute(
                "search_personal_knowledge",
                {"query": "检索锚点"},
            )
        )
        assert searched["hits"]
        assert "检索锚点" in searched["hits"][0]["snippet"]
        assert len(searched["hits"][0]["snippet"]) > 240


def test_knowledge_runner_gets_compact_catalog_and_analysis_tools(monkeypatch):
    engine = _engine()
    with Session(engine) as session:
        user = _user(session, "knowledge-runner-user")
        note = Note(
            user_id=user.id,
            title="近期待办与准备清单",
            content_html="<p>先完成答辩准备，再安排新年礼物。</p>",
            plain_text="先完成答辩准备，再安排新年礼物。",
            knowledge_enabled=True,
        )
        session.add(note)
        session.commit()
        session.refresh(note)
        refresh_note_knowledge_index(session, note)
        session.commit()
        profile = ModelProfile(
            user_id=user.id,
            name="test",
            provider="openai",
            base_url="https://example.com/v1",
            model_id="test-model",
            api_key="test-key",
        )
        task = create_ephemeral_page_task(
            EphemeralPageTaskStore(),
            session,
            user_id=user.id,
            view="notes",
            page_kind="knowledge",
            page_label="个人知识库",
        )
        calls = 0

        async def fake_call(profile_arg, messages, tools):
            nonlocal calls
            del profile_arg
            calls += 1
            tool_names = {tool["function"]["name"] for tool in tools}
            assert {"list_personal_knowledge", "get_personal_knowledge_note"} <= tool_names
            if calls == 1:
                initial_context = "\n".join(
                    str(message.get("content") or "")
                    for message in messages
                    if message.get("role") in {"system", "user"}
                )
                assert "recent_notes" in initial_context
                assert "近期待办与准备清单" in initial_context
                return {
                    "content": "",
                    "tool_calls": [
                        {
                            "id": "knowledge-list-1",
                            "function": {
                                "name": "list_personal_knowledge",
                                "arguments": "{}",
                            },
                        }
                    ],
                }
            if calls == 2:
                tool_results = [
                    str(message.get("content") or "")
                    for message in messages
                    if message.get("role") == "tool"
                ]
                assert any(note.id in result for result in tool_results)
                return {
                    "content": "",
                    "tool_calls": [
                        {
                            "id": "knowledge-read-1",
                            "function": {
                                "name": "get_personal_knowledge_note",
                                "arguments": json.dumps(
                                    {"note_id": note.id},
                                    ensure_ascii=False,
                                ),
                            },
                        }
                    ],
                }
            return {"content": "基于《近期待办与准备清单》的分析已完成。"}

        monkeypatch.setattr(page_assistant, "_call_chat_model", fake_call)

        async def collect():
            runner = PageAssistantRunner(profile)
            return [
                event
                async for event in runner.stream(
                    session=session,
                    task=task,
                    question="请分析我知识库中最近的主要内容",
                )
            ]

        events = asyncio.run(collect())
        completed = next(event for event in events if event["type"] == "task.completed")
        assert "分析已完成" in completed["message"]
        assert {"list_personal_knowledge", "get_personal_knowledge_note"} <= set(
            completed["tools"]
        )


def test_knowledge_search_reuses_identical_query_instead_of_repeating():
    engine = _engine()
    with Session(engine) as session:
        user = _user(session, "knowledge-repeat-user")
        task = create_ephemeral_page_task(
            EphemeralPageTaskStore(),
            session,
            user_id=user.id,
            view="notes",
            page_kind="knowledge",
            page_label="个人知识库",
        )
        toolbox = PageToolbox(
            session=session,
            task=task,
            skill=PAGE_SKILLS[task.skill_id],
        )
        first = asyncio.run(
            toolbox.execute("search_personal_knowledge", {"query": "不存在的主题"})
        )
        second = asyncio.run(
            toolbox.execute("search_personal_knowledge", {"query": "不存在的主题"})
        )
        assert first["hits"] == []
        assert second["repeated"] is True
        assert "不要再次搜索" in second["guidance"]


def test_replace_text_preserves_rich_format_and_full_rewrite_keeps_images():
    original = '<p>项目<strong>复盘</strong>内容</p><p><img src="/notes/assets/a/token" alt="图"></p>'
    replaced = replace_text_in_html(original, "复盘", "总结")
    assert "<strong>总结</strong>" in replaced
    assert 'src="/notes/assets/a/token"' in replaced

    rewritten = replace_note_content_preserving_images(
        original,
        "<h2>新结构</h2><p>新正文</p>",
    )
    assert "新正文" in rewritten
    assert 'src="/notes/assets/a/token"' in rewritten


def test_ephemeral_note_task_mutates_current_note_and_emits_live_resource_event():
    engine = _engine()
    with Session(engine) as session:
        user = _user(session, "page-user")
        note = _note(session, user)
        store = EphemeralPageTaskStore()
        task = create_ephemeral_page_task(
            store,
            session,
            user_id=user.id,
            view="notes",
            page_kind="notes",
            resource_id=note.id,
            page_label="客户端传入但会被服务端覆盖",
        )
        toolbox = PageToolbox(
            session=session,
            task=task,
            skill=PAGE_SKILLS[task.skill_id],
        )
        asyncio.run(
            toolbox.execute(
                "replace_note_text",
                {"old_text": "旧内容", "new_text": "新内容"},
            )
        )
        session.refresh(note)
        assert "新内容" in note.content_html
        assert task.mutation_count == 1
        emitted = toolbox.drain_events()
        assert emitted[0]["type"] == "resource.updated"
        assert emitted[0]["resource_type"] == "note"
        assert emitted[0]["resource"]["id"] == note.id
        assert store.get(user.id, task.id).id == task.id


def test_full_note_rewrite_requires_an_explicit_user_instruction():
    engine = _engine()
    with Session(engine) as session:
        user = _user(session, "rewrite-user")
        note = _note(session, user)
        task = create_ephemeral_page_task(
            EphemeralPageTaskStore(),
            session,
            user_id=user.id,
            view="notes",
            resource_id=note.id,
        )
        toolbox = PageToolbox(
            session=session,
            task=task,
            skill=PAGE_SKILLS[task.skill_id],
            user_question="把最后一句改短一点",
        )
        with pytest.raises(PageAssistantToolError):
            asyncio.run(
                toolbox.execute(
                    "replace_note_content",
                    {"content_markdown": "整篇新内容"},
                )
            )


def test_event_tools_cannot_touch_events_outside_the_page_scope():
    engine = _engine()
    with Session(engine) as session:
        user = _user(session, "event-user")
        other = _user(session, "other-user")
        now = datetime.now(timezone.utc)
        allowed = Event(
            user_id=user.id,
            title="允许修改",
            issued_at=now,
            deadline_at=now + timedelta(days=1),
        )
        denied = Event(
            user_id=user.id,
            title="页面范围外",
            issued_at=now,
            deadline_at=now + timedelta(days=2),
        )
        foreign = Event(
            user_id=other.id,
            title="其他账户",
            issued_at=now,
            deadline_at=now + timedelta(days=3),
        )
        session.add_all([allowed, denied, foreign])
        session.commit()
        store = EphemeralPageTaskStore()
        task = create_ephemeral_page_task(
            store,
            session,
            user_id=user.id,
            view="events",
            visible_event_ids=[allowed.id, foreign.id],
        )
        assert task.allowed_event_ids == {allowed.id}
        empty_scope_task = create_ephemeral_page_task(
            store,
            session,
            user_id=user.id,
            view="events",
            visible_event_ids=[],
            scope_to_visible_events=True,
        )
        assert empty_scope_task.allowed_event_ids == set()
        toolbox = PageToolbox(
            session=session,
            task=task,
            skill=PAGE_SKILLS[task.skill_id],
        )
        with pytest.raises(PageAssistantToolError):
            asyncio.run(
                toolbox.execute(
                    "complete_event",
                    {"event_id": denied.id},
                )
            )
        with pytest.raises(PageAssistantToolError):
            asyncio.run(
                toolbox.execute(
                    "complete_event",
                    {"event_id": foreign.id},
                )
            )
        result = asyncio.run(
            toolbox.execute(
                "complete_event",
                {"event_id": allowed.id},
            )
        )
        assert result["status"] == "applied"
        assert toolbox.drain_events()[0]["resource"]["id"] == allowed.id


def test_runner_streams_resource_change_before_completion_without_butler_history(monkeypatch):
    engine = _engine()
    with Session(engine) as session:
        user = _user(session, "stream-user")
        note = _note(session, user)
        store = EphemeralPageTaskStore()
        task = create_ephemeral_page_task(
            store,
            session,
            user_id=user.id,
            view="notes",
            page_kind="notes",
            resource_id=note.id,
        )
        profile = ModelProfile(
            user_id=user.id,
            name="test",
            provider="openai",
            base_url="https://example.com/v1",
            model_id="test-model",
            api_key="test-key",
        )
        calls = 0

        async def fake_call(profile_arg, messages, tools):
            nonlocal calls
            del profile_arg, messages, tools
            calls += 1
            if calls == 1:
                return {
                    "content": "",
                    "tool_calls": [
                        {
                            "id": "call-1",
                            "function": {
                                "name": "replace_note_text",
                                "arguments": json.dumps(
                                    {"old_text": "旧内容", "new_text": "流式修改"},
                                    ensure_ascii=False,
                                ),
                            },
                        }
                    ],
                }
            return {"content": "已经完成当前笔记修改。"}

        monkeypatch.setattr(page_assistant, "_call_chat_model", fake_call)

        async def collect():
            runner = PageAssistantRunner(profile)
            return [
                event
                async for event in runner.stream(
                    session=session,
                    task=task,
                    question="把旧内容改成流式修改",
                )
            ]

        events = asyncio.run(collect())
        event_types = [event["type"] for event in events]
        assert event_types.index("resource.updated") < event_types.index("task.completed")
        resource_event = next(event for event in events if event["type"] == "resource.updated")
        assert "流式修改" in resource_event["resource"]["content_html"]
        assert events[-1]["message"] == "已经完成当前笔记修改。"
        assert session.exec(select(ButlerConversation)).all() == []
        assert store.get(user.id, task.id).history[-1]["role"] == "assistant"


def test_closed_task_is_removed_from_memory_store():
    store = EphemeralPageTaskStore()
    engine = _engine()
    with Session(engine) as session:
        user = _user(session, "close-user")
        note = _note(session, user)
        task = create_ephemeral_page_task(
            store,
            session,
            user_id=user.id,
            view="notes",
            resource_id=note.id,
        )
        store.delete(user.id, task.id)
        with pytest.raises(page_assistant.PageAssistantTaskNotFound):
            store.get(user.id, task.id)


def test_page_tasks_keep_independent_turns_and_snapshots_after_ui_and_background_events():
    engine = _engine()
    store = EphemeralPageTaskStore()
    with Session(engine) as session:
        user = _user(session, "independent-page-user")
        first_note = _note(session, user, html="<p>第一页</p>")
        second_note = _note(session, user, html="<p>第二页</p>")
        first_task = create_ephemeral_page_task(
            store,
            session,
            user_id=user.id,
            view="notes",
            resource_id=first_note.id,
        )
        second_task = create_ephemeral_page_task(
            store,
            session,
            user_id=user.id,
            view="notes",
            resource_id=second_note.id,
        )

        task, turn, created = store.start_turn(
            user.id,
            first_task.id,
            "修改第一页",
            "client-turn-1",
        )
        assert created is True
        assert turn.id == "client-turn-1"
        running = store.snapshot(user.id, first_task.id)
        assert running["status"] == "running"
        assert running["turns"][0]["content"] == "修改第一页"

        store.apply_event(
            user.id,
            task.id,
            turn.id,
            {"type": "status", "message": "正在修改当前笔记"},
        )
        store.apply_event(
            user.id,
            task.id,
            turn.id,
            {"type": "task.completed", "message": "第一页已处理"},
        )
        completed = store.snapshot(user.id, first_task.id)
        assert completed["status"] == "completed"
        assert completed["turns"][0]["status"] == "completed"
        assert completed["turns"][0]["result"] == "第一页已处理"

        untouched = store.snapshot(user.id, second_task.id)
        assert untouched["status"] == "idle"
        assert untouched["turns"] == []


def test_page_task_manager_runs_turn_in_background_after_request_returns(monkeypatch, tmp_path):
    database_path = tmp_path / "page-assistant.db"
    engine = create_engine(
        f"sqlite:///{database_path}",
        connect_args={"check_same_thread": False},
    )
    SQLModel.metadata.create_all(engine)
    with Session(engine) as session:
        user = _user(session, "background-page-user")
        note = _note(session, user, html="<p>后台内容</p>")
        profile = ModelProfile(
            user_id=user.id,
            name="test",
            provider="openai",
            base_url="https://example.com/v1",
            model_id="test-model",
            api_key="test-key",
        )
        session.add(profile)
        session.commit()
        session.refresh(profile)
        store = EphemeralPageTaskStore()
        task = create_ephemeral_page_task(
            store,
            session,
            user_id=user.id,
            view="notes",
            resource_id=note.id,
        )
        user_id = user.id
        profile_id = profile.id
        task_id = task.id

    monkeypatch.setattr(page_assistant, "engine", engine)

    async def fake_call(profile_arg, messages, tools):
        del profile_arg, messages, tools
        await asyncio.sleep(0.02)
        return {"content": "后台处理完成。"}

    monkeypatch.setattr(page_assistant, "_call_chat_model", fake_call)
    manager = PageAssistantTaskManager(store)

    async def scenario():
        initial = manager.start_turn(
            user_id=user_id,
            task_id=task_id,
            content="请处理当前笔记",
            model_profile_id=profile_id,
            client_turn_id="background-turn-1",
        )
        assert initial["status"] == "running"
        assert initial["turns"][0]["content"] == "请处理当前笔记"
        await asyncio.sleep(0.08)
        completed = store.snapshot(user_id, task_id)
        assert completed["status"] == "completed"
        assert completed["turns"][0]["result"] == "后台处理完成。"
        await manager.shutdown()

    asyncio.run(scenario())


def test_page_assistant_api_returns_immediately_and_polling_returns_background_reply(monkeypatch, tmp_path):
    engine = create_engine(
        f"sqlite:///{tmp_path / 'page-api.db'}",
        connect_args={"check_same_thread": False},
    )
    SQLModel.metadata.create_all(engine)
    monkeypatch.setattr(main, "init_db", lambda: None)
    monkeypatch.setattr(main, "seed_defaults", lambda *_args, **_kwargs: None)
    monkeypatch.setattr(main, "start_backup_scheduler", lambda: None)
    monkeypatch.setattr(page_assistant, "engine", engine)

    def override_session():
        with Session(engine) as session:
            yield session

    main.app.dependency_overrides[main.get_session] = override_session

    async def fake_call(profile_arg, messages, tools):
        del profile_arg, messages, tools
        await asyncio.sleep(0.5)
        return {"content": "后台回复已经完成。"}

    monkeypatch.setattr(page_assistant, "_call_chat_model", fake_call)
    username = f"page-api-{uuid4().hex}"
    try:
        with TestClient(main.app) as client:
            registered = client.post(
                "/auth/register",
                json={"username": username, "password": "{{SECRET_6a5b1a8e}}"},
            )
            assert registered.status_code == 200
            token = registered.json()["token"]
            headers = {"Authorization": f"Bearer {token}"}
            with Session(engine) as session:
                user = session.exec(select(User).where(User.username == username)).one()
                note = Note(
                    user_id=user.id,
                    title="接口测试笔记",
                    content_html="<p>原有内容</p>",
                    plain_text="原有内容",
                    knowledge_enabled=False,
                )
                profile = ModelProfile(
                    user_id=user.id,
                    name="test",
                    provider="openai",
                    base_url="https://example.com/v1",
                    model_id="test-model",
                    api_key="test-key",
                )
                session.add(note)
                session.add(profile)
                session.commit()
                session.refresh(note)
                note_id = note.id
                profile_id = profile.id

            created = client.post(
                "/page-assistant/tasks",
                headers=headers,
                json={
                    "view": "notes",
                    "resource_id": note_id,
                    "page_label": "接口测试笔记",
                },
            )
            assert created.status_code == 200
            task_id = created.json()["task_id"]
            assert created.json()["turns"] == []

            submitted = client.post(
                f"/page-assistant/tasks/{task_id}/messages",
                headers=headers,
                json={
                    "content": "请处理当前笔记",
                    "client_turn_id": "api-turn-1",
                    "model_profile_id": profile_id,
                },
            )
            assert submitted.status_code == 200, submitted.text
            submitted_payload = submitted.json()
            assert submitted_payload["status"] == "running"
            assert submitted_payload["turns"][0]["id"] == "api-turn-1"
            assert submitted_payload["turns"][0]["content"] == "请处理当前笔记"

            patched = client.patch(
                f"/notes/{note_id}",
                headers=headers,
                json={"title": "多端并发修改标题"},
            )
            assert patched.status_code == 200
            still_running = client.get(
                f"/page-assistant/tasks/{task_id}",
                headers=headers,
            )
            assert still_running.status_code == 200
            assert still_running.json()["status"] == "running"

            completed_payload = None
            for _ in range(20):
                polled = client.get(
                    f"/page-assistant/tasks/{task_id}",
                    headers=headers,
                )
                assert polled.status_code == 200
                completed_payload = polled.json()
                if completed_payload["status"] == "completed":
                    break
                time.sleep(0.05)
            assert completed_payload is not None
            assert completed_payload["status"] == "completed"
            assert completed_payload["turns"][0]["result"] == "后台回复已经完成。"
    finally:
        main.app.dependency_overrides.pop(main.get_session, None)
        main.PAGE_TASK_STORE.clear()


def test_page_assistant_upload_api_starts_vision_turn(monkeypatch, tmp_path):
    engine = create_engine(
        f"sqlite:///{tmp_path / 'page-upload-api.db'}",
        connect_args={"check_same_thread": False},
    )
    SQLModel.metadata.create_all(engine)
    monkeypatch.setattr(main, "init_db", lambda: None)
    monkeypatch.setattr(main, "seed_defaults", lambda *_args, **_kwargs: None)
    monkeypatch.setattr(main, "start_backup_scheduler", lambda: None)
    monkeypatch.setattr(main, "UPLOAD_DIR", tmp_path / "uploads")
    monkeypatch.setattr(page_assistant, "engine", engine)

    def override_session():
        with Session(engine) as session:
            yield session

    main.app.dependency_overrides[main.get_session] = override_session

    async def fake_call(profile_arg, messages, tools):
        del profile_arg, messages, tools
        await asyncio.sleep(0.05)
        return {"content": "生日图片已处理。"}

    monkeypatch.setattr(page_assistant, "_call_chat_model", fake_call)
    username = f"page-upload-{uuid4().hex}"
    try:
        with TestClient(main.app) as client:
            registered = client.post(
                "/auth/register",
                json={"username": username, "password": "{{SECRET_6a5b1a8e}}"},
            )
            assert registered.status_code == 200
            headers = {"Authorization": f"Bearer {registered.json()['token']}"}
            with Session(engine) as session:
                user = session.exec(select(User).where(User.username == username)).one()
                profile = ModelProfile(
                    user_id=user.id,
                    name="vision",
                    provider="openai",
                    base_url="https://example.com/v1",
                    model_id="vision-model",
                    api_key="test-key",
                    supports_vision=True,
                    use_ocr=False,
                )
                session.add(profile)
                session.commit()
                session.refresh(profile)
                profile_id = profile.id

            created = client.post(
                "/page-assistant/tasks",
                headers=headers,
                json={
                    "view": "notes",
                    "page_kind": "birthdays",
                    "page_label": "生日",
                },
            )
            assert created.status_code == 200
            task_id = created.json()["task_id"]

            uploaded = client.post(
                f"/page-assistant/tasks/{task_id}/messages/upload",
                headers=headers,
                data={
                    "content": "请识别图片并创建生日",
                    "model_profile_id": profile_id,
                    "client_turn_id": "upload-api-turn-1",
                },
                files={
                    "files": (
                        "birthday.png",
                        b"\x89PNG\r\n\x1a\nbirthday-image",
                        "image/png",
                    )
                },
            )
            assert uploaded.status_code == 200, uploaded.text
            uploaded_payload = uploaded.json()
            assert uploaded_payload["status"] == "running"
            assert uploaded_payload["turns"][0]["attachments"][0]["name"] == "birthday.png"

            completed = None
            for _ in range(30):
                polled = client.get(
                    f"/page-assistant/tasks/{task_id}",
                    headers=headers,
                )
                assert polled.status_code == 200
                completed = polled.json()
                if completed["status"] == "completed":
                    break
                time.sleep(0.05)
            assert completed is not None
            assert completed["status"] == "completed"
            assert completed["turns"][0]["result"] == "生日图片已处理。"

            with Session(engine) as session:
                sources = session.exec(select(Source)).all()
                assert len(sources) == 1
                assert sources[0].file_path
                assert Path(sources[0].file_path).exists()
    finally:
        main.app.dependency_overrides.pop(main.get_session, None)
        main.PAGE_TASK_STORE.clear()


def test_page_task_manager_enforces_global_concurrency_and_queue_limits(monkeypatch, tmp_path):
    engine = create_engine(
        f"sqlite:///{tmp_path / 'page-assistant-concurrency.db'}",
        connect_args={"check_same_thread": False},
    )
    SQLModel.metadata.create_all(engine)
    with Session(engine) as session:
        user = _user(session, "page-concurrency-user")
        note = _note(session, user)
        profile = ModelProfile(
            user_id=user.id,
            name="test",
            provider="openai",
            base_url="https://example.com/v1",
            model_id="test-model",
            api_key="test-key",
        )
        session.add(profile)
        session.commit()
        session.refresh(profile)
        store = EphemeralPageTaskStore()
        task_ids = [
            create_ephemeral_page_task(
                store,
                session,
                user_id=user.id,
                view="notes",
                resource_id=note.id,
            ).id
            for _ in range(3)
        ]
        user_id = user.id
        profile_id = profile.id

    monkeypatch.setattr(page_assistant, "engine", engine)
    monkeypatch.setattr(page_assistant.get_settings(), "page_assistant_max_concurrency", 2)
    monkeypatch.setattr(page_assistant.get_settings(), "page_assistant_max_queue", 0)
    gate = asyncio.Event()
    active = 0
    max_active = 0

    async def fake_call(profile_arg, messages, tools):
        nonlocal active, max_active
        del profile_arg, messages, tools
        active += 1
        max_active = max(max_active, active)
        await gate.wait()
        active -= 1
        return {"content": "并发完成。"}

    monkeypatch.setattr(page_assistant, "_call_chat_model", fake_call)
    manager = PageAssistantTaskManager(store)

    async def scenario():
        for index, task_id in enumerate(task_ids[:2]):
            manager.start_turn(
                user_id=user_id,
                task_id=task_id,
                content=f"任务 {index}",
                model_profile_id=profile_id,
                client_turn_id=f"concurrency-turn-{index}",
            )
        await asyncio.sleep(0.05)
        assert max_active == 2
        with pytest.raises(page_assistant.PageAssistantTaskBusy):
            manager.start_turn(
                user_id=user_id,
                task_id=task_ids[2],
                content="超出上限",
                model_profile_id=profile_id,
                client_turn_id="concurrency-turn-2",
            )
        gate.set()
        for _ in range(40):
            if all(
                store.snapshot(user_id, task_id)["status"] == "completed"
                for task_id in task_ids[:2]
            ):
                break
            await asyncio.sleep(0.02)
        assert all(
            store.snapshot(user_id, task_id)["status"] == "completed"
            for task_id in task_ids[:2]
        )
        assert max_active == 2
        await manager.shutdown()

    asyncio.run(scenario())
