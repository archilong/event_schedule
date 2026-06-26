from sqlmodel import Session, select

from app.config import get_settings
from app.models import Event, ModelProfile, Source, Tag, User
from app.utils import hash_password


DEFAULT_TAGS = [
    ("生活", "#35C7B7"),
    ("学习", "#4A90E2"),
    ("工作", "#6E7BFF"),
    ("家务", "#F5A623"),
]


def seed_defaults(session: Session) -> None:
    admin = session.exec(select(User).where(User.username == "admin")).first()
    if not admin:
        admin = User(username="admin", password_hash=hash_password("admin123"))
        session.add(admin)
        session.commit()
        session.refresh(admin)

    for table in (Tag, Source, Event, ModelProfile):
        items = session.exec(select(table).where(table.user_id == "")).all()
        for item in items:
            item.user_id = admin.id
            session.add(item)

    seed_user_workspace(session, admin)
    session.commit()


def seed_user_workspace(session: Session, user: User) -> None:
    for name, color in DEFAULT_TAGS:
        existing = session.exec(select(Tag).where(Tag.user_id == user.id, Tag.name == name, Tag.parent_id.is_(None))).first()
        if not existing:
            session.add(Tag(user_id=user.id, name=name, color=color))

    settings = get_settings()
    default_profile = session.exec(select(ModelProfile).where(ModelProfile.user_id == user.id, ModelProfile.provider == "deepseek")).first()
    if not default_profile:
        session.add(
            ModelProfile(
                user_id=user.id,
                name="DeepSeek",
                provider="deepseek",
                base_url=settings.deepseek_base_url,
                model_id=settings.deepseek_model,
                api_key=settings.deepseek_api_key,
                supports_text=True,
                supports_vision=False,
                supports_audio=False,
                supports_json=True,
                is_default=True,
            )
        )
    kimi_profile = session.exec(select(ModelProfile).where(ModelProfile.user_id == user.id, ModelProfile.provider == "moonshot")).first()
    if not kimi_profile:
        session.add(
            ModelProfile(
                user_id=user.id,
                name="Kimi",
                provider="moonshot",
                base_url=settings.kimi_base_url,
                model_id=settings.kimi_model,
                api_key=settings.kimi_api_key,
                supports_text=True,
                supports_vision=False,
                supports_audio=False,
                supports_json=True,
                is_default=False,
            )
        )
    else:
        changed = False
        if kimi_profile.base_url in {
            "https://api.moonshot.ai",
            "https://api.moonshot.ai/v1",
            "https://api.moonshot.cn",
        }:
            kimi_profile.base_url = settings.kimi_base_url
            changed = True
        if kimi_profile.model_id == "kimi-k2-0711-preview":
            kimi_profile.model_id = settings.kimi_model
            changed = True
        if changed:
            session.add(kimi_profile)
    session.commit()
