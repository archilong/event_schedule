import asyncio
from datetime import datetime, timezone

from sqlmodel import Session, SQLModel, create_engine, select

from app.models import FreeModelConfig, ModelProfile, User
from app.seed import normalize_free_model_defaults, sync_free_models_for_all_users
from app.services import ai
from app.utils import hash_password


def test_free_models_sync_without_overriding_custom_default():
    engine = create_engine("sqlite:///:memory:", connect_args={"check_same_thread": False})
    SQLModel.metadata.create_all(engine)

    with Session(engine) as session:
        first_user = User(username="free-user", password_hash=hash_password("password123"))
        custom_user = User(username="custom-user", password_hash=hash_password("password123"))
        session.add(first_user)
        session.add(custom_user)
        session.commit()
        session.refresh(first_user)
        session.refresh(custom_user)

        custom = ModelProfile(
            user_id=custom_user.id,
            name="Custom",
            provider="custom",
            base_url="https://custom.example/v1",
            model_id="custom-model",
            api_key="custom-key",
            is_default=True,
        )
        first = FreeModelConfig(
            name="Free text",
            provider="deepseek",
            base_url="https://free.example/v1",
            model_id="free-text",
            api_key="free-key-1",
            is_default=True,
        )
        second = FreeModelConfig(
            name="Free vision",
            provider="custom",
            base_url="https://vision.example/v1",
            model_id="free-vision",
            api_key="free-key-2",
            supports_vision=True,
            use_ocr=False,
        )
        session.add(custom)
        session.add(first)
        session.add(second)
        session.commit()

        sync_free_models_for_all_users(session)
        session.commit()

        first_user_profiles = list(session.exec(select(ModelProfile).where(ModelProfile.user_id == first_user.id)).all())
        custom_user_profiles = list(session.exec(select(ModelProfile).where(ModelProfile.user_id == custom_user.id)).all())
        assert len([profile for profile in first_user_profiles if profile.system_model_id]) == 2
        assert next(profile for profile in first_user_profiles if profile.is_default).system_model_id == first.id
        assert next(profile for profile in custom_user_profiles if profile.is_default).id == custom.id
        vision_copy = next(profile for profile in first_user_profiles if profile.system_model_id == second.id)
        assert vision_copy.supports_vision is True
        assert vision_copy.use_ocr is False

        second.is_default = True
        first.is_default = False
        session.add(first)
        session.add(second)
        normalize_free_model_defaults(session, second.id)
        sync_free_models_for_all_users(session, preferred_model_id=second.id)
        session.commit()

        first_user_profiles = list(session.exec(select(ModelProfile).where(ModelProfile.user_id == first_user.id)).all())
        custom_user_profiles = list(session.exec(select(ModelProfile).where(ModelProfile.user_id == custom_user.id)).all())
        assert next(profile for profile in first_user_profiles if profile.is_default).system_model_id == second.id
        assert next(profile for profile in custom_user_profiles if profile.is_default).id == custom.id

        second.is_enabled = False
        session.add(second)
        catalog_default = normalize_free_model_defaults(session)
        sync_free_models_for_all_users(session, preferred_model_id=catalog_default.id if catalog_default else None)
        session.commit()

        first_user_profiles = list(session.exec(select(ModelProfile).where(ModelProfile.user_id == first_user.id)).all())
        assert all(profile.system_model_id != second.id for profile in first_user_profiles)
        assert next(profile for profile in first_user_profiles if profile.is_default).system_model_id == first.id


def test_native_vision_request_contains_image_payload(monkeypatch):
    captured: dict[str, object] = {}

    class FakeResponse:
        def raise_for_status(self):
            return None

        def json(self):
            return {
                "choices": [
                    {
                        "message": {
                            "content": '{"events":[{"title":"提交材料","deadline_at":"2026-08-12T18:00:00+08:00"}]}'
                        }
                    }
                ]
            }

    class FakeClient:
        def __init__(self, timeout):
            captured["timeout"] = timeout

        async def __aenter__(self):
            return self

        async def __aexit__(self, exc_type, exc, traceback):
            return False

        async def post(self, url, headers, json):
            captured["url"] = url
            captured["payload"] = json
            return FakeResponse()

    monkeypatch.setattr(ai.httpx, "AsyncClient", FakeClient)
    engine = create_engine("sqlite:///:memory:", connect_args={"check_same_thread": False})
    SQLModel.metadata.create_all(engine)

    with Session(engine) as session:
        user = User(username="vision-user", password_hash=hash_password("password123"))
        session.add(user)
        session.commit()
        session.refresh(user)
        profile = ModelProfile(
            user_id=user.id,
            name="Vision",
            provider="custom",
            base_url="https://vision.example/v1",
            model_id="vision-model",
            api_key="vision-key",
            supports_vision=True,
            use_ocr=False,
            is_default=True,
        )
        session.add(profile)
        session.commit()
        session.refresh(profile)

        drafts, _raw, fallback_used, warnings = asyncio.run(
            ai.extract_events_from_image_with_llm(
                b"fake-image",
                "image/jpeg",
                datetime.now(timezone.utc),
                session,
                user.id,
                profile.id,
            )
        )

    assert fallback_used is False
    assert warnings == []
    assert drafts[0].title == "提交材料"
    messages = captured["payload"]["messages"]
    image_part = messages[1]["content"][1]
    assert image_part["type"] == "image_url"
    assert image_part["image_url"]["url"].startswith("data:image/jpeg;base64,")
