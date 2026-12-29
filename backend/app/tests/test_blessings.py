import asyncio
from fastapi.testclient import TestClient
from sqlmodel import Session, SQLModel, create_engine

from app import main
from app.models import AuthSession, ModelProfile, User
from app.services.blessing import (
    CUSTOM_REQUEST_RULES,
    GENERIC_BLESSING_RULES,
    HUMAN_BLESSING_SKILL,
    _build_prompt,
    build_local_blessing,
)
from app.schemas import BlessingGenerateRequest
from app.utils import hash_password


def _client(tmp_path):
    engine = create_engine(
        f"sqlite:///{tmp_path / 'blessings.db'}",
        connect_args={"check_same_thread": False},
    )
    SQLModel.metadata.create_all(engine)
    with Session(engine) as session:
        user = User(username="blessing-user", password_hash=hash_password("test-password"))
        session.add(user)
        session.commit()
        session.refresh(user)
        session.add(AuthSession(token="blessing-token", user_id=user.id))
        session.commit()

    def override_session():
        with Session(engine) as session:
            yield session

    main.app.dependency_overrides[main.get_session] = override_session
    client = TestClient(main.app)
    client.headers["Authorization"] = "Bearer blessing-token"
    return client


def test_local_blessing_supports_birthday_anniversary_holiday_and_styles():
    birthday = build_local_blessing(
        BlessingGenerateRequest(
            kind="birthday",
            name="小林",
            age=25,
            recipient="小林",
            custom_request="提一下他喜欢摄影",
            style="lively",
            length="long",
            emoji=True,
        )
    )
    assert "生日快乐" in birthday and "小林" in birthday and "🎂" in birthday

    anniversary = build_local_blessing(
        BlessingGenerateRequest(
            kind="anniversary",
            name="在一起",
            elapsed_days=520,
            style="classic",
            length="medium",
            emoji=False,
            recipient="阿雪",
            custom_request="写给恋人的温馨话",
        )
    )
    assert "在一起快乐" in anniversary and "🎂" not in anniversary

    holiday = build_local_blessing(
        BlessingGenerateRequest(kind="holiday", name="冬至", style="formal", length="short", emoji=False)
    )
    assert "冬至" in holiday


def test_generate_blessing_falls_back_to_template_on_model_error(monkeypatch):
    from app.services import blessing as blessing_service

    async def broken_post(*args, **kwargs):
        raise RuntimeError("model unavailable")

    monkeypatch.setattr(blessing_service, "post_chat_completion", broken_post)
    profile = ModelProfile(
        user_id="u1",
        name="demo",
        provider="deepseek",
        base_url="https://api.deepseek.com",
        api_key="test-key",
        model_id="deepseek-chat",
    )
    text, source = asyncio.run(
        blessing_service.generate_blessing_text(
            profile,
            BlessingGenerateRequest(kind="holiday", name="中秋节", recipient="王老师", custom_request="正式得体"),
        )
    )
    assert source == "template"
    assert "王老师" in text and "中秋" in text


def test_blessing_api_requires_auth_and_returns_template_when_no_model(tmp_path, monkeypatch):
    client = _client(tmp_path)
    try:
        anon = TestClient(main.app)
        assert anon.post("/blessings/generate", json={"kind": "birthday", "name": "小林"}).status_code == 401
        monkeypatch.setattr(main, "_resolve_extraction_profile", lambda *args, **kwargs: None)
        resp = client.post(
            "/blessings/generate",
            json={
                "kind": "anniversary",
                "name": "结婚纪念日",
                "years": 3,
                "style": "literary",
                "length": "medium",
                "emoji": False,
                "recipient": "老婆",
                "custom_request": "写给老婆的结婚纪念日",
            },
        )
        assert resp.status_code == 200, resp.text
        data = resp.json()
        assert data["source"] == "template"
        assert "老婆" in data["text"] and "结婚纪念日" in data["text"]
        assert data["char_count"] == len(data["text"])
    finally:
        main.app.dependency_overrides.pop(main.get_session, None)


def test_prompt_includes_human_blessing_skill_and_bans_ai_cliches():
    prompt = _build_prompt(BlessingGenerateRequest(kind="birthday", name="阿杰", recipient="阿杰"))
    assert HUMAN_BLESSING_SKILL in prompt
    assert "绝对黑名单" in prompt and "愿你眼里有光" in prompt
    assert "语气" in prompt or "风格" in prompt

    fallback = build_local_blessing(
        BlessingGenerateRequest(kind="birthday", name="阿杰", recipient="阿杰", length="medium", emoji=False)
    )
    assert "生日快乐" in fallback and "阿杰" in fallback
    for cliche in ("眼里有光", "所求皆如愿", "所行皆坦途", "岁岁常欢愉"):
        assert cliche not in fallback


def test_generic_mode_does_not_target_specific_person_or_relationship():
    # Birthday: record name and age must not become a salutation or personal detail in generic mode.
    bday_req = BlessingGenerateRequest(
        kind="birthday", name="王小明", age=30, notes="喜欢低调，不爱热闹", length="medium", emoji=False
    )
    bday_prompt = _build_prompt(bday_req)
    assert GENERIC_BLESSING_RULES in bday_prompt
    assert "通用祝福模式" in bday_prompt
    assert "寿星名字" not in bday_prompt and "30 岁" not in bday_prompt and "喜欢低调" not in bday_prompt
    bday_text = build_local_blessing(bday_req)
    assert "生日快乐" in bday_text and "王小明" not in bday_text and "30" not in bday_text

    # Anniversary: generic greeting must not assume a couple or mention elapsed days.
    anniv_req = BlessingGenerateRequest(kind="anniversary", name="在一起", elapsed_days=520, length="medium", emoji=False)
    anniv_prompt = _build_prompt(anniv_req)
    assert GENERIC_BLESSING_RULES in anniv_prompt and "520 天" not in anniv_prompt
    anniv_text = build_local_blessing(anniv_req)
    assert "纪念日快乐" in anniv_text
    assert "520" not in anniv_text and "一直在我身边" not in anniv_text and "恋人" not in anniv_text

    # Holiday generic prompt has no recipient rules.
    hol_prompt = _build_prompt(BlessingGenerateRequest(kind="holiday", name="冬至"))
    assert GENERIC_BLESSING_RULES in hol_prompt


def test_personalized_mode_uses_custom_details_and_skips_generic_rules():
    req = BlessingGenerateRequest(
        kind="birthday",
        name="摄影好友生日",
        recipient="阿杰",
        custom_request="用排比句写，特别感谢他上次帮我搬家，再提到他妈妈也生日快乐",
        length="long",
        emoji=True,
    )
    prompt = _build_prompt(req)
    assert GENERIC_BLESSING_RULES not in prompt
    assert "人物定制模式" in prompt and "阿杰" in prompt and "排比句" in prompt
    assert CUSTOM_REQUEST_RULES in prompt and "允许排比句" in prompt
    text = build_local_blessing(req)
    assert "阿杰" in text


def test_custom_request_only_without_recipient_triggers_personalized_prompt():
    req = BlessingGenerateRequest(kind="holiday", name="教师节", custom_request="排比句，特别感谢班主任，提到班长小李")
    assert req.recipient == ""
    prompt = _build_prompt(req)
    assert "人物定制模式" in prompt and "排比句，特别感谢班主任，提到班长小李" in prompt


def test_local_fallback_never_leaks_debug_hint_or_awkward_phrasing():
    # No debug hint injected into copyable text.
    custom_req = BlessingGenerateRequest(
        kind="holiday",
        name="教师节",
        recipient="王老师",
        custom_request="感谢老师批改论文",
        style="formal",
        length="short",
        emoji=False,
    )
    text = build_local_blessing(custom_req)
    assert "离线兜底模板" not in text
    assert "王老师，老师" not in text
    assert "王老师" in text

    # Non-romantic anniversary must not inject couple phrasing.
    work_anniv = build_local_blessing(
        BlessingGenerateRequest(
            kind="anniversary",
            name="入职周年",
            years=2,
            recipient="陈哥",
            style="warm",
            length="medium",
            emoji=True,
        )
    )
    assert "一直在我身边" not in work_anniv
    assert "💕" not in work_anniv

    # Switching previous_text picks a different variant when available.
    first = build_local_blessing(
        BlessingGenerateRequest(kind="birthday", name="阿杰", style="warm", length="short", emoji=False)
    )
    second = build_local_blessing(
        BlessingGenerateRequest(kind="birthday", name="阿杰", style="warm", length="short", emoji=False, previous_text=first)
    )
    assert first != second
