import asyncio
import json
from datetime import datetime, timedelta, timezone

import pytest
from sqlmodel import Session, SQLModel, create_engine, select

from app.models import ButlerConversation, Event, ModelProfile, Note, User
from app.services import page_assistant
from app.services.page_assistant import (
    EphemeralPageTaskStore,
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
    assert page_assistant.resolve_page_skill("calendar").id == "calendar.agenda.v1"
    with pytest.raises(page_assistant.PageAssistantError):
        page_assistant.resolve_page_skill("butler")
    assert "delete_event" not in PAGE_SKILLS["events.overview.v1"].tools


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
