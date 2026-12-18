from sqlmodel import Session, SQLModel, create_engine

from app.config import get_settings
from app.model_capabilities import normalize_model_capabilities, supports_native_vision
from app.models import ModelProfile, User
from app.seed import seed_user_workspace
from app.services.ai import get_default_profile, get_vision_profile
from app.utils import hash_password


def test_default_model_selection_is_scoped_to_user(monkeypatch):
    monkeypatch.setenv("FREE_DEEPSEEK_API_KEY", "test-free-key")
    get_settings.cache_clear()
    engine = create_engine("sqlite:///:memory:", connect_args={"check_same_thread": False})
    SQLModel.metadata.create_all(engine)

    with Session(engine) as session:
        user_a = User(username="alice", password_hash=hash_password("password-a"))
        user_b = User(username="bob", password_hash=hash_password("password-b"))
        session.add(user_a)
        session.add(user_b)
        session.commit()
        session.refresh(user_a)
        session.refresh(user_b)

        seed_user_workspace(session, user_a)
        seed_user_workspace(session, user_b)

        profile_a = get_default_profile(session, user_a.id)
        profile_b = get_default_profile(session, user_b.id)

        assert profile_a is not None
        assert profile_b is not None
        assert profile_a.user_id == user_a.id
        assert profile_b.user_id == user_b.id
        assert profile_a.provider == "deepseek"
        assert profile_b.provider == "deepseek"
        assert profile_a.system_model_id
        assert profile_b.system_model_id
        assert profile_a.id != profile_b.id
        assert get_default_profile(session, user_b.id, profile_a.id) is None

        custom_b = ModelProfile(
            user_id=user_b.id,
            name="Bob custom",
            provider="deepseek",
            base_url="https://api.deepseek.com",
            model_id="deepseek-v4-flash",
            api_key="bob-key",
            is_default=True,
        )
        session.add(custom_b)
        session.commit()
        session.refresh(custom_b)
        assert get_default_profile(session, user_b.id, custom_b.id).id == custom_b.id
    get_settings.cache_clear()


def test_vision_profile_selection_skips_text_only_default(monkeypatch):
    monkeypatch.setenv("FREE_DEEPSEEK_API_KEY", "test-free-key")
    get_settings.cache_clear()
    engine = create_engine("sqlite:///:memory:", connect_args={"check_same_thread": False})
    SQLModel.metadata.create_all(engine)
    with Session(engine) as session:
        user = User(username="vision-user", password_hash=hash_password("password"))
        session.add(user)
        session.commit()
        session.refresh(user)
        text_profile = ModelProfile(
            user_id=user.id,
            name="text",
            provider="deepseek",
            base_url="https://api.deepseek.com",
            model_id="deepseek-chat",
            api_key="text-key",
            supports_text=True,
            supports_vision=False,
            is_default=True,
        )
        vision_profile = ModelProfile(
            user_id=user.id,
            name="vision",
            provider="custom",
            base_url="https://vision.example/v1",
            model_id="vision-model",
            api_key="vision-key",
            supports_text=True,
            supports_vision=True,
            use_ocr=False,
            is_default=False,
        )
        session.add(text_profile)
        session.add(vision_profile)
        session.commit()
        assert get_default_profile(session, user.id).id == text_profile.id
        assert get_vision_profile(session, user.id).id == vision_profile.id
        assert get_vision_profile(session, user.id, text_profile.id).id == vision_profile.id
        assert get_vision_profile(session, user.id, vision_profile.id).id == vision_profile.id
    get_settings.cache_clear()


def test_deepseek_flash_is_normalized_to_native_vision():
    assert supports_native_vision("deepseek", "deepseek-v4-flash") is True
    assert supports_native_vision("deepseek", "deepseek-v4.1-flash") is True
    assert supports_native_vision("deepseek", "deepseek-v4.1 flash") is True
    assert supports_native_vision("deepseek", "deepseek-chat") is False
    profile = ModelProfile(
        user_id="user",
        name="DeepSeek",
        provider="deepseek",
        base_url="https://api.deepseek.com",
        model_id="deepseek-v4.1-flash",
        api_key="key",
        supports_vision=False,
        use_ocr=True,
    )
    assert normalize_model_capabilities(profile) is True
    assert profile.supports_vision is True
    assert profile.use_ocr is False
