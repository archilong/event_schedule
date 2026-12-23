import asyncio
from datetime import datetime, timezone
from types import SimpleNamespace

from sqlmodel import Session, SQLModel, create_engine
from sqlmodel import select

from app import db
from app.models import KnowledgeCard, ModelProfile, Note, User, utc_now
from app.services import notes
from app.services.event_butler import EventAnalysisToolkit, NoteOperationCollector, build_event_context
from app.services.notes import (
    knowledge_overview,
    markdown_to_html,
    refresh_note_knowledge_index,
    sanitize_note_html,
    search_knowledge,
)
from app.utils import hash_password


def test_note_html_sanitizer_keeps_safe_rich_content_and_removes_scripts():
    cleaned = sanitize_note_html(
        '<h2>标题</h2><script>alert(1)</script>'
        '<p onclick="evil()"><strong>正文</strong><img src="/notes/assets/a/token" onerror="evil()"></p>'
        '<img src="javascript:alert(1)">'
    )
    assert "<script" not in cleaned
    assert "onclick" not in cleaned
    assert "onerror" not in cleaned
    assert "javascript:" not in cleaned
    assert '<h2>标题</h2>' in cleaned
    assert 'src="/notes/assets/a/token"' in cleaned
    assert "<strong>正文</strong>" in cleaned


def test_note_html_sanitizer_preserves_checklists_image_sizing_and_alignment_safely():
    cleaned = sanitize_note_html(
        '<ul class="note-checklist evil-class"><li class="note-checklist-item is-checked" onclick="evil()">'
        '<input type="checkbox" checked onchange="evil()">已完成项</li>'
        '<li><input type="text" value="hack">未完成项</li></ul>'
        '<img src="/notes/assets/a/b" style="width:50%;position:fixed;inset:0;background:url(javascript:alert(1))" data-align="left">'
        '<p style="text-align:center;color:red" onclick="evil()">居中</p><hr onclick="evil()">'
    )
    assert '<ul class="note-checklist">' in cleaned
    assert 'class="is-checked note-checklist-item"' in cleaned or 'class="note-checklist-item is-checked"' in cleaned
    assert '<input type="checkbox" checked>' in cleaned
    assert 'type="text"' not in cleaned
    assert "onclick" not in cleaned and "onchange" not in cleaned
    assert 'style="width:50%;max-width:100%;"' in cleaned
    assert 'data-align="left"' in cleaned
    assert 'style="text-align:center;"' in cleaned
    assert "<hr>" in cleaned
    assert "position:fixed" not in cleaned and "javascript:" not in cleaned

    plain = notes.plain_text_from_html(
        '<ul class="note-checklist"><li><input type="checkbox" checked>已办</li>'
        '<li><input type="checkbox">待办</li></ul>'
    )
    assert "☑" in plain and "已办" in plain
    assert "☐" in plain and "待办" in plain


def test_markdown_to_html_converts_ai_checklists_to_interactive_checkboxes():
    html = markdown_to_html("## 本周待办\n\n- [ ] 写总结\n- [x] 发邮件\n\n- 普通项目\n- 第二项")
    assert html.count("<input type=\"checkbox\"") == 2
    assert '<input type="checkbox" checked>' in html
    assert 'class="note-checklist"' in html
    assert "</check>" not in html
    assert "<ul><li>普通项目</li><li>第二项</li></ul>" in html
    plain = notes.plain_text_from_html(html)
    assert "写总结" in plain and "发邮件" in plain and "☐" in plain and "☑" in plain


def test_markdown_conversion_is_safe_and_chunking_builds_searchable_knowledge():
    engine = create_engine("sqlite:///:memory:", connect_args={"check_same_thread": False})
    SQLModel.metadata.create_all(engine)
    with Session(engine) as session:
        user = User(username="notes-user", password_hash=hash_password("test-password"))
        session.add(user)
        session.commit()
        session.refresh(user)
        note = Note(
            user_id=user.id,
            title="项目复盘",
            content_html=markdown_to_html(
                "## 项目复盘\n\n本次发布的关键结论是：提前验证接口并保留回滚方案。\n\n"
                "## 后续行动\n\n- 补充性能监控\n- 整理用户反馈"
            ),
            plain_text="项目复盘\n本次发布的关键结论是：提前验证接口并保留回滚方案。\n后续行动\n补充性能监控 整理用户反馈",
            tags_json='["工作"]',
        )
        session.add(note)
        session.commit()
        session.refresh(note)
        card = refresh_note_knowledge_index(session, note)
        card.status = "ready"
        card.summary = "AI 生成的摘要"
        session.add(card)
        session.commit()
        assert card is not None
        overview = knowledge_overview(session, user.id)
        assert overview.note_count == 1
        assert overview.chunk_count >= 1
        result = asyncio.run(search_knowledge(session, user.id, "关键结论 回滚方案"))
        assert result.hits
        assert result.hits[0].note_id == note.id
        assert "回滚" in result.hits[0].snippet
        refreshed = refresh_note_knowledge_index(session, note)
        session.commit()
        assert refreshed is not None
        assert refreshed.status == "ready"
        assert refreshed.summary == "AI 生成的摘要"


def test_refresh_note_knowledge_with_ai_generates_card(monkeypatch, tmp_path):
    engine = create_engine(
        f"sqlite:///{tmp_path / 'knowledge-refresh.db'}",
        connect_args={"check_same_thread": False},
    )
    SQLModel.metadata.create_all(engine)
    monkeypatch.setattr(db, "engine", engine)
    with Session(engine) as session:
        user = User(
            username="knowledge-ai-user",
            password_hash="test",
            knowledge_auto_refine=True,
        )
        session.add(user)
        session.commit()
        session.refresh(user)
        profile = ModelProfile(
            user_id=user.id,
            name="test",
            provider="openai",
            base_url="https://example.com/v1",
            model_id="test-model",
            api_key="test-key",
            supports_text=True,
        )
        session.add(profile)
        session.commit()
        session.refresh(profile)
        note = Note(
            user_id=user.id,
            title="项目复盘",
            content_html="<p>关键结论</p>",
            plain_text="关键结论",
            tags_json="[]",
        )
        session.add(note)
        session.commit()
        session.refresh(note)
        user_id = user.id
        note_id = note.id

    async def fake_generate(profile_arg, note_arg, card_arg, *, client=None):
        del profile_arg, note_arg, client
        card_arg.summary = "AI 摘要"
        card_arg.topics_json = '["复盘"]'
        card_arg.keywords_json = '["关键结论"]'
        card_arg.source_hash = "hash"
        card_arg.status = "ready"
        card_arg.error_message = None
        card_arg.updated_at = utc_now()

    monkeypatch.setattr(notes, "_generate_card_with_model", fake_generate)
    asyncio.run(notes.refresh_note_knowledge_with_ai(note_id, user_id))

    with Session(engine) as session:
        card = session.exec(
            select(KnowledgeCard).where(KnowledgeCard.note_id == note_id)
        ).first()
        assert card is not None
        assert card.status == "ready"
        assert card.summary == "AI 摘要"


def test_ai_note_tools_collect_create_and_update_operations():
    context = build_event_context(
        user_id="user-a",
        events=[],
        now=datetime(2026, 12, 17, tzinfo=timezone.utc),
    )
    note = SimpleNamespace(
        user_id="user-a",
        id="note-1",
        title="会议记录",
        plain_text="原内容",
        tags_json='["工作"]',
        pinned=False,
        knowledge_enabled=True,
        updated_at=context.generated_at,
    )
    collector = NoteOperationCollector(
        [
            {
                "id": "note-1",
                "title": "会议记录",
                "plain_text": "原内容",
                "tags": ["工作"],
            }
        ],
        [],
    )
    toolkit = EventAnalysisToolkit(context, note_operations=collector)
    created = toolkit.execute(
        "create_note",
        {"title": "新笔记", "content_markdown": "## 要点\n\n- 第一项"},
    )
    updated = toolkit.execute(
        "update_note",
        {"note_id": "note-1", "content_markdown": "补充结论", "mode": "append"},
    )
    assert created["status"] == "queued"
    assert updated["mode"] == "append"
    assert len(collector.created_notes) == 1
    assert len(collector.updated_notes) == 1
    assert collector.updated_notes[0].note_id == "note-1"
    assert note.user_id == "user-a"
