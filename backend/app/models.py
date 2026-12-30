from datetime import datetime, timezone
from enum import Enum
from typing import Optional
from uuid import uuid4

from sqlalchemy import Column, Index, Text, UniqueConstraint, event as sa_event
from sqlmodel import Field, SQLModel


def utc_now() -> datetime:
    return datetime.now(timezone.utc)


def new_id() -> str:
    return str(uuid4())


class EventStatus(str, Enum):
    pending = "pending"
    in_progress = "in_progress"
    done = "done"
    archived = "archived"
    trashed = "trashed"


class Priority(str, Enum):
    low = "low"
    normal = "normal"
    high = "high"
    urgent = "urgent"


class SourceType(str, Enum):
    text = "text"
    image = "image"
    document = "document"
    audio = "audio"
    manual = "manual"


class ExtractionMethod(str, Enum):
    text_llm = "text_llm"
    vision_llm = "vision_llm"
    ocr_then_llm = "ocr_then_llm"
    document_then_llm = "document_then_llm"
    audio_llm = "audio_llm"
    asr_then_llm = "asr_then_llm"
    rule_based = "rule_based"
    manual = "manual"


class User(SQLModel, table=True):
    id: str = Field(default_factory=new_id, primary_key=True)
    username: str = Field(index=True, unique=True)
    password_hash: str
    timezone: str = Field(default="")
    knowledge_auto_refine: bool = Field(default=True)
    holiday_reminder_enabled: bool = Field(default=True)
    holiday_calendar_enabled: bool = Field(default=True)
    created_at: datetime = Field(default_factory=utc_now)
    updated_at: datetime = Field(default_factory=utc_now)


class AuthSession(SQLModel, table=True):
    token: str = Field(primary_key=True)
    user_id: str = Field(foreign_key="user.id", index=True)
    created_at: datetime = Field(default_factory=utc_now)
    revoked_at: Optional[datetime] = Field(default=None, index=True)


class AdminSession(SQLModel, table=True):
    token: str = Field(primary_key=True)
    username: str = Field(index=True)
    created_at: datetime = Field(default_factory=utc_now)
    revoked_at: Optional[datetime] = Field(default=None, index=True)


class Tag(SQLModel, table=True):
    id: str = Field(default_factory=new_id, primary_key=True)
    user_id: str = Field(default="", foreign_key="user.id", index=True)
    name: str = Field(index=True)
    color: str = "#4A90E2"
    parent_id: Optional[str] = Field(default=None, foreign_key="tag.id", index=True)
    deleted_at: Optional[datetime] = Field(default=None, index=True)
    created_at: datetime = Field(default_factory=utc_now)
    updated_at: datetime = Field(default_factory=utc_now)


class Source(SQLModel, table=True):
    id: str = Field(default_factory=new_id, primary_key=True)
    user_id: str = Field(default="", foreign_key="user.id", index=True)
    type: SourceType = Field(index=True)
    original_name: str = "Manual input"
    content_text: str = Field(default="", sa_column=Column(Text))
    file_path: Optional[str] = None
    transcript: Optional[str] = Field(default=None, sa_column=Column(Text))
    parser_version: str = "mvp-1"
    model_profile_id: Optional[str] = None
    imported_at: datetime = Field(default_factory=utc_now)


class Event(SQLModel, table=True):
    id: str = Field(default_factory=new_id, primary_key=True)
    user_id: str = Field(default="", foreign_key="user.id", index=True)
    title: str = Field(index=True)
    issued_at: datetime = Field(index=True)
    deadline_at: datetime = Field(index=True)
    start_at: Optional[datetime] = Field(default=None, index=True)
    reminder_enabled: bool = Field(default=False)
    reminder_at: Optional[datetime] = Field(default=None, index=True)
    status: EventStatus = Field(default=EventStatus.pending, index=True)
    priority: Priority = Field(default=Priority.normal, index=True)
    tag_id: Optional[str] = Field(default=None, foreign_key="tag.id", index=True)
    source_id: Optional[str] = Field(default=None, foreign_key="source.id")
    confidence: float = 0.0
    extraction_method: ExtractionMethod = ExtractionMethod.manual
    location: Optional[str] = None
    participants_json: str = "[]"
    source_quote: Optional[str] = Field(default=None, sa_column=Column(Text))
    warnings_json: str = "[]"
    notes: Optional[str] = Field(default=None, sa_column=Column(Text))
    note_images_json: str = Field(default="[]", sa_column=Column(Text))
    timezone: str = "Asia/Shanghai"
    created_at: datetime = Field(default_factory=utc_now)
    updated_at: datetime = Field(default_factory=utc_now)


_EVENT_DATETIME_FIELDS = (
    "issued_at",
    "deadline_at",
    "start_at",
    "reminder_at",
    "created_at",
    "updated_at",
)


@sa_event.listens_for(Event, "before_insert")
@sa_event.listens_for(Event, "before_update")
def _normalize_event_datetimes(mapper, connection, target: Event) -> None:
    for field_name in _EVENT_DATETIME_FIELDS:
        value = getattr(target, field_name, None)
        if isinstance(value, datetime) and value.tzinfo is not None:
            setattr(target, field_name, value.astimezone(timezone.utc).replace(tzinfo=None))


class FreeModelConfig(SQLModel, table=True):
    id: str = Field(default_factory=new_id, primary_key=True)
    name: str = Field(index=True)
    provider: str = Field(default="custom", index=True)
    base_url: str
    model_id: str
    api_key: str = ""
    supports_text: bool = True
    supports_vision: bool = False
    supports_audio: bool = False
    supports_json: bool = True
    use_ocr: bool = True
    use_asr: bool = True
    is_enabled: bool = True
    is_default: bool = False
    timeout_seconds: int = 60
    temperature: float = 0.1
    created_at: datetime = Field(default_factory=utc_now)
    updated_at: datetime = Field(default_factory=utc_now)


class ModelProfile(SQLModel, table=True):
    id: str = Field(default_factory=new_id, primary_key=True)
    user_id: str = Field(default="", foreign_key="user.id", index=True)
    name: str = Field(index=True)
    provider: str = Field(index=True)
    base_url: str
    model_id: str
    api_key: str = ""
    system_model_id: Optional[str] = Field(default=None, index=True)
    supports_text: bool = True
    supports_vision: bool = False
    supports_audio: bool = False
    supports_json: bool = True
    use_ocr: bool = True
    use_asr: bool = True
    embedding_model_id: Optional[str] = None
    is_default: bool = False
    timeout_seconds: int = 60
    temperature: float = 0.1
    created_at: datetime = Field(default_factory=utc_now)
    updated_at: datetime = Field(default_factory=utc_now)


class ButlerConversation(SQLModel, table=True):
    id: str = Field(default_factory=new_id, primary_key=True)
    user_id: str = Field(foreign_key="user.id", index=True)
    title: str = Field(default="新对话", index=True)
    created_at: datetime = Field(default_factory=utc_now)
    updated_at: datetime = Field(default_factory=utc_now, index=True)


class ButlerMessage(SQLModel, table=True):
    id: str = Field(default_factory=new_id, primary_key=True)
    conversation_id: str = Field(foreign_key="butlerconversation.id", index=True)
    user_id: str = Field(foreign_key="user.id", index=True)
    role: str = Field(index=True)
    content: str = Field(sa_column=Column(Text))
    model_profile_id: Optional[str] = Field(default=None, index=True)
    metadata_json: str = Field(default="{}", sa_column=Column(Text))
    created_at: datetime = Field(default_factory=utc_now, index=True)


class ButlerTurn(SQLModel, table=True):
    __table_args__ = (
        UniqueConstraint(
            "conversation_id",
            "client_turn_id",
            name="uq_butlerturn_conversation_client_turn",
        ),
        Index("ix_butlerturn_conversation_status", "conversation_id", "status"),
        Index("ix_butlerturn_status_created", "status", "created_at"),
    )

    id: str = Field(default_factory=new_id, primary_key=True)
    conversation_id: str = Field(foreign_key="butlerconversation.id", index=True)
    user_id: str = Field(foreign_key="user.id", index=True)
    client_turn_id: str = Field(index=True)
    user_message_id: str = Field(index=True)
    assistant_message_id: Optional[str] = Field(default=None, index=True)
    model_profile_id: Optional[str] = Field(default=None, index=True)
    status: str = Field(default="queued", index=True)
    request_json: str = Field(default="{}", sa_column=Column(Text))
    error: str = Field(default="", sa_column=Column(Text))
    lease_owner: Optional[str] = Field(default=None, index=True)
    lease_expires_at: Optional[datetime] = Field(default=None, index=True)
    created_at: datetime = Field(default_factory=utc_now, index=True)
    started_at: Optional[datetime] = Field(default=None)
    completed_at: Optional[datetime] = Field(default=None)
    updated_at: datetime = Field(default_factory=utc_now, index=True)


class ButlerChange(SQLModel, table=True):
    __table_args__ = (
        Index("ix_butlerchange_user_cursor", "user_id", "cursor"),
    )

    cursor: Optional[int] = Field(default=None, primary_key=True)
    user_id: str = Field(foreign_key="user.id", index=True)
    conversation_id: str = Field(index=True)
    kind: str = Field(index=True)
    entity_id: Optional[str] = Field(default=None, index=True)
    created_at: datetime = Field(default_factory=utc_now, index=True)


class ButlerGeneratedFile(SQLModel, table=True):
    id: str = Field(default_factory=new_id, primary_key=True)
    user_id: str = Field(foreign_key="user.id", index=True)
    conversation_id: str = Field(index=True)
    message_id: str = Field(index=True)
    original_name: str = Field(index=True)
    stored_path: str
    mime_type: str = "application/octet-stream"
    size_bytes: int = 0
    created_at: datetime = Field(default_factory=utc_now, index=True)
    modified_at: datetime = Field(default_factory=utc_now, index=True)


class ExtractionJob(SQLModel, table=True):
    id: str = Field(default_factory=new_id, primary_key=True)
    source_id: str = Field(foreign_key="source.id", index=True)
    status: str = Field(default="completed", index=True)
    method: ExtractionMethod = ExtractionMethod.text_llm
    raw_output: str = Field(default="", sa_column=Column(Text))
    created_at: datetime = Field(default_factory=utc_now)
    updated_at: datetime = Field(default_factory=utc_now)


class Note(SQLModel, table=True):
    id: str = Field(default_factory=new_id, primary_key=True)
    user_id: str = Field(foreign_key="user.id", index=True)
    title: str = Field(default="未命名笔记", index=True)
    content_html: str = Field(default="", sa_column=Column(Text))
    plain_text: str = Field(default="", sa_column=Column(Text))
    tags_json: str = Field(default="[]", sa_column=Column(Text))
    group_id: Optional[str] = Field(default=None, index=True)
    linked_event_id: Optional[str] = Field(default=None, index=True)
    pinned: bool = Field(default=False, index=True)
    knowledge_enabled: bool = Field(default=True, index=True)
    deleted_at: Optional[datetime] = Field(default=None, index=True)
    created_at: datetime = Field(default_factory=utc_now, index=True)
    updated_at: datetime = Field(default_factory=utc_now, index=True)


class NoteGroup(SQLModel, table=True):
    id: str = Field(default_factory=new_id, primary_key=True)
    user_id: str = Field(foreign_key="user.id", index=True)
    name: str = Field(default="未命名分组", max_length=60)
    color: str = Field(default="#3b82f6", max_length=16)
    sort_order: int = Field(default=0, index=True)
    created_at: datetime = Field(default_factory=utc_now)
    updated_at: datetime = Field(default_factory=utc_now)


class Birthday(SQLModel, table=True):
    id: str = Field(default_factory=new_id, primary_key=True)
    user_id: str = Field(foreign_key="user.id", index=True)
    name: str = Field(index=True)
    calendar_type: str = Field(default="solar", index=True)
    birth_month: int = Field(default=1)
    birth_day: int = Field(default=1)
    birth_year: Optional[int] = Field(default=None)
    is_leap_month: bool = Field(default=False)
    reminder_enabled: bool = Field(default=True, index=True)
    reminder_time: str = Field(default="10:00")
    reminder_days_before: int = Field(default=0)
    notes: str = Field(default="", sa_column=Column(Text))
    created_at: datetime = Field(default_factory=utc_now, index=True)
    updated_at: datetime = Field(default_factory=utc_now, index=True)


class Anniversary(SQLModel, table=True):
    id: str = Field(default_factory=new_id, primary_key=True)
    user_id: str = Field(foreign_key="user.id", index=True)
    name: str = Field(index=True)
    calendar_type: str = Field(default="solar", index=True)
    anniversary_month: int = Field(default=1)
    anniversary_day: int = Field(default=1)
    anniversary_year: Optional[int] = Field(default=None)
    is_leap_month: bool = Field(default=False)
    reminder_enabled: bool = Field(default=True, index=True)
    reminder_time: str = Field(default="10:00")
    reminder_days_before: int = Field(default=0)
    notes: str = Field(default="", sa_column=Column(Text))
    created_at: datetime = Field(default_factory=utc_now, index=True)
    updated_at: datetime = Field(default_factory=utc_now, index=True)


class Holiday(SQLModel, table=True):
    id: str = Field(default_factory=new_id, primary_key=True)
    user_id: str = Field(foreign_key="user.id", index=True)
    name: str = Field(index=True)
    calendar_type: str = Field(default="solar", index=True)
    month: int = Field(default=1)
    day: int = Field(default=1)
    is_leap_month: bool = Field(default=False)
    builtin_key: Optional[str] = Field(default=None, index=True)
    reminder_enabled: bool = Field(default=True, index=True)
    reminder_time: str = Field(default="10:00")
    reminder_days_before: int = Field(default=0)
    show_on_calendar: bool = Field(default=True, index=True)
    notes: str = Field(default="", sa_column=Column(Text))
    deleted_at: Optional[datetime] = Field(default=None, index=True)
    created_at: datetime = Field(default_factory=utc_now, index=True)
    updated_at: datetime = Field(default_factory=utc_now, index=True)


class NoteAsset(SQLModel, table=True):
    id: str = Field(default_factory=new_id, primary_key=True)
    user_id: str = Field(foreign_key="user.id", index=True)
    note_id: Optional[str] = Field(default=None, index=True)
    access_token: str = Field(index=True, unique=True)
    file_name: str = "image"
    stored_path: str
    mime_type: str = "application/octet-stream"
    size_bytes: int = 0
    created_at: datetime = Field(default_factory=utc_now, index=True)


class NoteRevision(SQLModel, table=True):
    id: str = Field(default_factory=new_id, primary_key=True)
    user_id: str = Field(foreign_key="user.id", index=True)
    note_id: str = Field(foreign_key="note.id", index=True)
    title: str = Field(default="")
    content_html: str = Field(default="", sa_column=Column(Text))
    plain_text: str = Field(default="", sa_column=Column(Text))
    source: str = Field(default="manual", index=True)
    created_at: datetime = Field(default_factory=utc_now, index=True)


class KnowledgeChunk(SQLModel, table=True):
    id: str = Field(default_factory=new_id, primary_key=True)
    user_id: str = Field(foreign_key="user.id", index=True)
    note_id: str = Field(foreign_key="note.id", index=True)
    heading_path: str = Field(default="")
    chunk_text: str = Field(default="", sa_column=Column(Text))
    content_hash: str = Field(default="", index=True)
    embedding_json: str = Field(default="", sa_column=Column(Text))
    created_at: datetime = Field(default_factory=utc_now)
    updated_at: datetime = Field(default_factory=utc_now, index=True)


class KnowledgeCard(SQLModel, table=True):
    id: str = Field(default_factory=new_id, primary_key=True)
    user_id: str = Field(foreign_key="user.id", index=True)
    note_id: str = Field(foreign_key="note.id", index=True, unique=True)
    title: str = Field(default="")
    summary: str = Field(default="", sa_column=Column(Text))
    topics_json: str = Field(default="[]", sa_column=Column(Text))
    keywords_json: str = Field(default="[]", sa_column=Column(Text))
    source_hash: str = Field(default="", index=True)
    status: str = Field(default="fallback", index=True)
    error_message: Optional[str] = Field(default=None, sa_column=Column(Text))
    created_at: datetime = Field(default_factory=utc_now)
    updated_at: datetime = Field(default_factory=utc_now, index=True)


class AIQuotaPeriod(SQLModel, table=True):
    __table_args__ = (
        UniqueConstraint("user_id", "period_key", name="uq_aiquotaperiod_user_period"),
        Index("ix_aiquotaperiod_period_user", "period_key", "user_id"),
    )

    id: str = Field(default_factory=new_id, primary_key=True)
    user_id: str = Field(foreign_key="user.id", index=True)
    period_key: str = Field(index=True)
    limit_tokens: int = Field(default=10_000_000)
    used_tokens: int = Field(default=0)
    reserved_tokens: int = Field(default=0)
    created_at: datetime = Field(default_factory=utc_now)
    updated_at: datetime = Field(default_factory=utc_now, index=True)


class AIQuotaReservation(SQLModel, table=True):
    id: str = Field(default_factory=new_id, primary_key=True)
    user_id: str = Field(foreign_key="user.id", index=True)
    period_key: str = Field(index=True)
    operation_id: str = Field(default="", index=True)
    feature: str = Field(default="unknown", index=True)
    reserved_tokens: int = Field(default=0)
    created_at: datetime = Field(default_factory=utc_now, index=True)
    expires_at: datetime = Field(index=True)


class AIUsageLog(SQLModel, table=True):
    __table_args__ = (
        Index("ix_aiusagelog_user_created", "user_id", "created_at"),
        Index("ix_aiusagelog_user_feature_created", "user_id", "feature", "created_at"),
        Index("ix_aiusagelog_operation", "user_id", "operation_id"),
    )

    id: str = Field(default_factory=new_id, primary_key=True)
    user_id: str = Field(foreign_key="user.id", index=True)
    operation_id: str = Field(default="", index=True)
    feature: str = Field(default="unknown", index=True)
    model_profile_id: Optional[str] = Field(default=None, index=True)
    provider: str = Field(default="")
    model_id: str = Field(default="")
    request_index: int = Field(default=1)
    status: str = Field(default="completed", index=True)
    input_tokens: int = Field(default=0)
    output_tokens: int = Field(default=0)
    total_tokens: int = Field(default=0)
    cache_hit_tokens: int = Field(default=0)
    cache_write_tokens: int = Field(default=0)
    reasoning_tokens: int = Field(default=0)
    usage_source: str = Field(default="missing", index=True)
    estimated_input_tokens: int = Field(default=0)
    estimated_output_tokens: int = Field(default=0)
    latency_ms: int = Field(default=0)
    http_status: Optional[int] = Field(default=None)
    tool_call_count: int = Field(default=0)
    is_stream: bool = Field(default=False)
    raw_usage_json: str = Field(default="{}", sa_column=Column(Text))
    created_at: datetime = Field(default_factory=utc_now, index=True)
