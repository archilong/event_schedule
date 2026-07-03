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

FREE_MODEL_PROVIDER = "limited_free"
FREE_MODEL_NAME = "限时免费模型"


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

    users = session.exec(select(User)).all()
    for user in users:
        seed_user_workspace(session, user)
    if session.new or session.dirty or session.deleted:
        session.commit()


def seed_user_workspace(session: Session, user: User) -> None:
    for name, color in DEFAULT_TAGS:
        existing = session.exec(select(Tag).where(Tag.user_id == user.id, Tag.name == name, Tag.parent_id.is_(None))).first()
        if not existing:
            session.add(Tag(user_id=user.id, name=name, color=color))

    settings = get_settings()
    free_profile = _ensure_free_model(session, user)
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
                is_default=False,
            )
        )
    elif default_profile.model_id == "deepseek-chat":
        default_profile.model_id = settings.deepseek_model
        session.add(default_profile)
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
    if free_profile and _should_make_free_default(session, user, free_profile):
        for profile in session.exec(select(ModelProfile).where(ModelProfile.user_id == user.id)).all():
            profile.is_default = profile.id == free_profile.id
            session.add(profile)
    session.commit()


def _ensure_free_model(session: Session, user: User) -> ModelProfile | None:
    settings = get_settings()
    api_key = settings.free_deepseek_api_key or settings.deepseek_api_key
    if not api_key:
        return None
    profile = session.exec(
        select(ModelProfile).where(ModelProfile.user_id == user.id, ModelProfile.provider == FREE_MODEL_PROVIDER)
    ).first()
    if not profile:
        profile = ModelProfile(
            user_id=user.id,
            name=settings.free_deepseek_name or FREE_MODEL_NAME,
            provider=FREE_MODEL_PROVIDER,
            base_url=settings.free_deepseek_base_url,
            model_id=settings.free_deepseek_model,
            api_key=api_key,
            supports_text=True,
            supports_vision=False,
            supports_audio=False,
            supports_json=True,
            is_default=False,
            timeout_seconds=60,
            temperature=0.1,
        )
        session.add(profile)
        session.flush()
        session.refresh(profile)
        return profile

    profile.name = settings.free_deepseek_name or FREE_MODEL_NAME
    profile.base_url = settings.free_deepseek_base_url
    profile.model_id = settings.free_deepseek_model
    profile.api_key = api_key
    profile.supports_text = True
    profile.supports_vision = False
    profile.supports_audio = False
    profile.supports_json = True
    session.add(profile)
    return profile


def _should_make_free_default(session: Session, user: User, free_profile: ModelProfile) -> bool:
    default_profile = session.exec(
        select(ModelProfile).where(ModelProfile.user_id == user.id, ModelProfile.is_default == True)  # noqa: E712
    ).first()
    if not default_profile:
        return True
    if default_profile.id == free_profile.id:
        return True
    return not bool(default_profile.api_key)
