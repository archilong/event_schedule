from sqlalchemy.exc import IntegrityError
from sqlmodel import Session, select

from app.config import get_settings
from app.model_capabilities import normalize_model_capabilities
from app.models import Event, FreeModelConfig, Holiday, ModelProfile, Source, Tag, User, utc_now
from app.utils import hash_password


DEFAULT_TAGS = [
    ("生活", "#35C7B7"),
    ("学习", "#4A90E2"),
    ("工作", "#6E7BFF"),
    ("家务", "#F5A623"),
]

FREE_MODEL_PROVIDER = "limited_free"
FREE_MODEL_NAME = "限时免费模型"

BUILTIN_HOLIDAYS = [
    ("solar-new-year", "元旦", "solar", 1, 1),
    ("valentine", "情人节", "solar", 2, 14),
    ("womens-day", "妇女节", "solar", 3, 8),
    ("tree-planting", "植树节", "solar", 3, 12),
    ("april-fools", "愚人节", "solar", 4, 1),
    ("labor-day", "劳动节", "solar", 5, 1),
    ("youth-day", "青年节", "solar", 5, 4),
    ("childrens-day", "儿童节", "solar", 6, 1),
    ("party-day", "建党节", "solar", 7, 1),
    ("army-day", "建军节", "solar", 8, 1),
    ("teachers-day", "教师节", "solar", 9, 10),
    ("national-day", "国庆节", "solar", 10, 1),
    ("christmas", "圣诞节", "solar", 12, 25),
    ("spring-festival", "春节", "lunar", 1, 1),
    ("lantern-festival", "元宵节", "lunar", 1, 15),
    ("dragon-head", "龙抬头", "lunar", 2, 2),
    ("dragon-boat", "端午节", "lunar", 5, 5),
    ("qixi", "七夕节", "lunar", 7, 7),
    ("ghost-festival", "中元节", "lunar", 7, 15),
    ("mid-autumn", "中秋节", "lunar", 8, 15),
    ("double-ninth", "重阳节", "lunar", 9, 9),
    ("laba", "腊八节", "lunar", 12, 8),
    ("little-new-year", "小年", "lunar", 12, 23),
    ("new-years-eve", "除夕", "lunar", 12, 30),
    ("solar-term-xiaohan", "小寒", "solar", 1, 5),
    ("solar-term-dahan", "大寒", "solar", 1, 20),
    ("solar-term-lichun", "立春", "solar", 2, 4),
    ("solar-term-yushui", "雨水", "solar", 2, 18),
    ("solar-term-jingzhe", "惊蛰", "solar", 3, 5),
    ("solar-term-chunfen", "春分", "solar", 3, 20),
    ("solar-term-qingming", "清明", "solar", 4, 5),
    ("solar-term-guyu", "谷雨", "solar", 4, 20),
    ("solar-term-lixia", "立夏", "solar", 5, 5),
    ("solar-term-xiaoman", "小满", "solar", 5, 21),
    ("solar-term-mangzhong", "芒种", "solar", 6, 5),
    ("solar-term-xiazhi", "夏至", "solar", 6, 21),
    ("solar-term-xiaoshu", "小暑", "solar", 7, 7),
    ("solar-term-dashu", "大暑", "solar", 7, 23),
    ("solar-term-liqiu", "立秋", "solar", 8, 7),
    ("solar-term-chushu", "处暑", "solar", 8, 23),
    ("solar-term-bailu", "白露", "solar", 9, 7),
    ("solar-term-qiufen", "秋分", "solar", 9, 23),
    ("solar-term-hanlu", "寒露", "solar", 10, 8),
    ("solar-term-shuangjiang", "霜降", "solar", 10, 23),
    ("solar-term-lidong", "立冬", "solar", 11, 7),
    ("solar-term-xiaoxue", "小雪", "solar", 11, 22),
    ("solar-term-daxue", "大雪", "solar", 12, 7),
    ("solar-term-dongzhi", "冬至", "solar", 12, 22),
]


def ensure_builtin_holidays(session: Session, user: User) -> int:
    existing_rows = list(
        session.exec(
            select(Holiday).where(
                Holiday.user_id == user.id,
                Holiday.builtin_key.is_not(None),
            )
        ).all()
    )
    existing_keys = {item.builtin_key for item in existing_rows if item.builtin_key}
    created = 0
    for key, name, calendar_type, month, day in BUILTIN_HOLIDAYS:
        if key in existing_keys:
            continue
        matching_custom = session.exec(
            select(Holiday).where(
                Holiday.user_id == user.id,
                Holiday.builtin_key.is_(None),
                Holiday.name == name,
                Holiday.calendar_type == calendar_type,
                Holiday.month == month,
                Holiday.day == day,
            )
        ).first()
        if matching_custom:
            matching_custom.builtin_key = key
            session.add(matching_custom)
            existing_keys.add(key)
            continue
        holiday = Holiday(
            id=f"builtin-{user.id[:24]}-{key}",
            user_id=user.id,
            name=name,
            calendar_type=calendar_type,
            month=month,
            day=day,
            is_leap_month=False,
            builtin_key=key,
            reminder_enabled=False if key.startswith("solar-term-") else bool(user.holiday_reminder_enabled),
            reminder_time="10:00",
            show_on_calendar=bool(user.holiday_calendar_enabled),
            notes="",
        )
        try:
            with session.begin_nested():
                session.add(holiday)
                session.flush()
            existing_keys.add(key)
            created += 1
        except IntegrityError:
            # Concurrent request already initialized this built-in holiday.
            existing_keys.add(key)
    return created


def sync_holiday_switches(session: Session, user: User, *, reminder: bool | None = None, calendar: bool | None = None) -> int:
    rows = list(
        session.exec(
            select(Holiday).where(
                Holiday.user_id == user.id,
                Holiday.deleted_at.is_(None),
            )
        ).all()
    )
    changed = 0
    for item in rows:
        item_changed = False
        if reminder is not None and bool(item.reminder_enabled) != reminder:
            item.reminder_enabled = reminder
            item_changed = True
        if calendar is not None and bool(item.show_on_calendar) != calendar:
            item.show_on_calendar = calendar
            item_changed = True
        if item_changed:
            item.updated_at = utc_now()
            session.add(item)
            changed += 1
    return changed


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

    ensure_free_model_catalog(session)
    users = session.exec(select(User)).all()
    for user in users:
        seed_user_workspace(session, user)
    if session.new or session.dirty or session.deleted:
        session.commit()


def seed_user_workspace(session: Session, user: User) -> None:
    ensure_builtin_holidays(session, user)
    for name, color in DEFAULT_TAGS:
        existing = session.exec(select(Tag).where(Tag.user_id == user.id, Tag.name == name, Tag.parent_id.is_(None))).first()
        if not existing:
            session.add(Tag(user_id=user.id, name=name, color=color))

    settings = get_settings()
    ensure_free_model_catalog(session)
    sync_free_models_for_user(session, user)
    default_profile = session.exec(select(ModelProfile).where(ModelProfile.user_id == user.id, ModelProfile.provider == "deepseek")).first()
    if not default_profile:
        default_profile = ModelProfile(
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
        normalize_model_capabilities(default_profile)
        session.add(default_profile)
    elif default_profile.model_id == "deepseek-chat":
        default_profile.model_id = settings.deepseek_model
        normalize_model_capabilities(default_profile)
        session.add(default_profile)
    else:
        if normalize_model_capabilities(default_profile):
            session.add(default_profile)
    all_profiles = session.exec(select(ModelProfile).where(ModelProfile.user_id == user.id)).all()
    for profile in all_profiles:
        if normalize_model_capabilities(profile):
            session.add(profile)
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


def ensure_free_model_catalog(session: Session) -> list[FreeModelConfig]:
    existing = list(session.exec(select(FreeModelConfig).order_by(FreeModelConfig.created_at)).all())
    if existing:
        normalize_free_model_defaults(session)
        return existing

    settings = get_settings()
    api_key = settings.free_deepseek_api_key or settings.deepseek_api_key
    if not api_key:
        return []
    model = FreeModelConfig(
        name=settings.free_deepseek_name or FREE_MODEL_NAME,
        provider="deepseek",
        base_url=settings.free_deepseek_base_url,
        model_id=settings.free_deepseek_model,
        api_key=api_key,
        supports_text=True,
        supports_vision=False,
        supports_audio=False,
        supports_json=True,
        use_ocr=True,
        use_asr=True,
        is_enabled=True,
        is_default=True,
        timeout_seconds=60,
        temperature=0.1,
    )
    normalize_model_capabilities(model)
    session.add(model)
    session.flush()
    session.refresh(model)
    return [model]


def normalize_free_model_defaults(session: Session, preferred_model_id: str | None = None) -> FreeModelConfig | None:
    models = list(session.exec(select(FreeModelConfig).order_by(FreeModelConfig.created_at)).all())
    for model in models:
        if normalize_model_capabilities(model):
            session.add(model)
    enabled = [model for model in models if model.is_enabled]
    target = next((model for model in enabled if model.id == preferred_model_id), None)
    if target is None:
        target = next((model for model in enabled if model.is_default), None) or (enabled[0] if enabled else None)
    for model in models:
        should_default = bool(target and model.id == target.id)
        if model.is_default != should_default:
            model.is_default = should_default
            session.add(model)
    return target


def sync_free_models_for_all_users(session: Session, preferred_model_id: str | None = None) -> None:
    for user in session.exec(select(User)).all():
        sync_free_models_for_user(session, user, preferred_model_id=preferred_model_id)


def sync_free_models_for_user(
    session: Session,
    user: User,
    preferred_model_id: str | None = None,
) -> list[ModelProfile]:
    configs = list(
        session.exec(
            select(FreeModelConfig).where(FreeModelConfig.is_enabled == True).order_by(FreeModelConfig.created_at)  # noqa: E712
        ).all()
    )
    config_by_id = {config.id: config for config in configs}
    profiles = list(session.exec(select(ModelProfile).where(ModelProfile.user_id == user.id)).all())

    legacy_profiles = [
        profile for profile in profiles
        if not profile.system_model_id and profile.provider == FREE_MODEL_PROVIDER
    ]
    claimed_ids = {profile.system_model_id for profile in profiles if profile.system_model_id}
    for profile in legacy_profiles:
        target = next(
            (
                config for config in configs
                if config.id not in claimed_ids and config.model_id == profile.model_id and config.base_url == profile.base_url
            ),
            None,
        )
        if target is None:
            target = next((config for config in configs if config.id not in claimed_ids and config.is_default), None)
        if target is None:
            target = next((config for config in configs if config.id not in claimed_ids), None)
        if target:
            profile.system_model_id = target.id
            claimed_ids.add(target.id)

    removed_ids: set[str] = set()
    for profile in profiles:
        if profile.system_model_id and profile.system_model_id not in config_by_id:
            removed_ids.add(profile.id)
            session.delete(profile)

    active_profiles = [profile for profile in profiles if profile.id not in removed_ids]
    for config in configs:
        profile = next((item for item in active_profiles if item.system_model_id == config.id), None)
        if profile is None:
            profile = ModelProfile(
                user_id=user.id,
                name=config.name,
                provider=config.provider,
                base_url=config.base_url,
                model_id=config.model_id,
                api_key=config.api_key,
                system_model_id=config.id,
                is_default=False,
            )
            active_profiles.append(profile)
        _apply_free_model_config(profile, config)
        session.add(profile)

    defaults = [profile for profile in active_profiles if profile.is_default]
    current_default = defaults[0] if defaults else None
    preferred_profile = next(
        (profile for profile in active_profiles if profile.system_model_id == preferred_model_id),
        None,
    )
    catalog_default = next(
        (profile for profile in active_profiles if config_by_id.get(profile.system_model_id or "") and config_by_id[profile.system_model_id or ""].is_default),
        None,
    )
    if preferred_profile and (current_default is None or current_default.system_model_id or current_default.provider == FREE_MODEL_PROVIDER):
        target_default = preferred_profile
    elif current_default:
        target_default = current_default
    else:
        target_default = catalog_default or (active_profiles[0] if active_profiles else None)
    for profile in active_profiles:
        should_default = bool(target_default and profile.id == target_default.id)
        if profile.is_default != should_default:
            profile.is_default = should_default
            session.add(profile)
    return [profile for profile in active_profiles if profile.system_model_id]


def _apply_free_model_config(profile: ModelProfile, config: FreeModelConfig) -> None:
    profile.name = config.name
    profile.provider = config.provider
    profile.base_url = config.base_url
    profile.model_id = config.model_id
    profile.api_key = config.api_key
    profile.system_model_id = config.id
    profile.supports_text = config.supports_text
    profile.supports_vision = config.supports_vision
    profile.supports_audio = config.supports_audio
    profile.supports_json = config.supports_json
    profile.use_ocr = config.use_ocr or not config.supports_vision
    profile.use_asr = config.use_asr or not config.supports_audio
    profile.timeout_seconds = config.timeout_seconds
    profile.temperature = config.temperature
    normalize_model_capabilities(profile)
    profile.updated_at = config.updated_at
