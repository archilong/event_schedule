from app.models import Event, FreeModelConfig, ModelProfile, Source, SourceType, Tag
from app.schemas import AdminFreeModelRead, EventRead, ModelProfileRead, SourceRead, TagRead
from app.utils import ensure_aware, loads_json, remaining_seconds, urgency_for


def read_tag(tag: Tag) -> TagRead:
    return TagRead.model_validate(tag, from_attributes=True)


def read_source(source: Source) -> SourceRead:
    return SourceRead.model_validate(source, from_attributes=True)


def read_event(event: Event, source_type: SourceType | None = None) -> EventRead:
    urgency_level, urgency_score = urgency_for(event)
    return EventRead(
        id=event.id,
        title=event.title,
        issued_at=ensure_aware(event.issued_at),
        deadline_at=ensure_aware(event.deadline_at),
        start_at=ensure_aware(event.start_at) if event.start_at else None,
        reminder_enabled=bool(event.reminder_enabled),
        reminder_at=ensure_aware(event.reminder_at) if event.reminder_at else None,
        status=event.status,
        priority=event.priority,
        tag_id=event.tag_id,
        source_id=event.source_id,
        source_type=source_type,
        confidence=event.confidence,
        extraction_method=event.extraction_method,
        location=event.location,
        participants=list(loads_json(event.participants_json, [])),
        source_quote=event.source_quote,
        warnings=list(loads_json(event.warnings_json, [])),
        notes=event.notes,
        note_images=list(loads_json(event.note_images_json, [])),
        timezone=event.timezone,
        created_at=ensure_aware(event.created_at),
        updated_at=ensure_aware(event.updated_at),
        remaining_seconds=remaining_seconds(event),
        urgency_level=urgency_level,
        urgency_score=urgency_score,
    )


def read_profile(profile: ModelProfile) -> ModelProfileRead:
    return ModelProfileRead(
        id=profile.id,
        name=profile.name,
        provider=profile.provider,
        base_url=profile.base_url,
        model_id=profile.model_id,
        api_key_configured=bool(profile.api_key),
        is_system=bool(profile.system_model_id) or profile.provider == "limited_free",
        system_model_id=profile.system_model_id,
        supports_text=profile.supports_text,
        supports_vision=profile.supports_vision,
        supports_audio=profile.supports_audio,
        supports_json=profile.supports_json,
        use_ocr=profile.use_ocr,
        use_asr=profile.use_asr,
        is_default=profile.is_default,
        timeout_seconds=profile.timeout_seconds,
        temperature=profile.temperature,
        created_at=profile.created_at,
        updated_at=profile.updated_at,
    )


def read_free_model(model: FreeModelConfig) -> AdminFreeModelRead:
    return AdminFreeModelRead(
        id=model.id,
        name=model.name,
        provider=model.provider,
        base_url=model.base_url,
        model_id=model.model_id,
        api_key_configured=bool(model.api_key),
        supports_text=model.supports_text,
        supports_vision=model.supports_vision,
        supports_audio=model.supports_audio,
        supports_json=model.supports_json,
        use_ocr=model.use_ocr,
        use_asr=model.use_asr,
        is_enabled=model.is_enabled,
        is_default=model.is_default,
        timeout_seconds=model.timeout_seconds,
        temperature=model.temperature,
        created_at=model.created_at,
        updated_at=model.updated_at,
    )
