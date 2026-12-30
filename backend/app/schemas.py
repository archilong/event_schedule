from datetime import datetime
from typing import Any, Literal, Optional

from pydantic import BaseModel, Field, field_validator

from app.models import EventStatus, ExtractionMethod, Priority, SourceType


def validate_event_note_images(value: list[str] | None) -> list[str] | None:
    if value is None:
        return None
    if len(value) > 4:
        raise ValueError("事件备注最多添加 4 张图片")
    normalized: list[str] = []
    for item in value:
        if not isinstance(item, str):
            raise ValueError("图片地址格式无效")
        address = item.strip()
        if not address:
            continue
        if not address.startswith(("/notes/assets/", "https://", "http://")):
            raise ValueError("图片地址格式无效")
        normalized.append(address)
    return normalized


class LoginRequest(BaseModel):
    username: str = Field(min_length=1, max_length=64)
    password: str = Field(min_length=1, max_length=256)


class ChangePasswordRequest(BaseModel):
    current_password: str = Field(min_length=1, max_length=256)
    new_password: str = Field(min_length=1, max_length=256)


class AuthUserRead(BaseModel):
    id: str
    username: str


class UserPreferencesRead(BaseModel):
    knowledge_auto_refine: bool = True
    holiday_reminder_enabled: bool = True
    holiday_calendar_enabled: bool = True
    timezone: str = ""


class UserPreferencesUpdate(BaseModel):
    knowledge_auto_refine: Optional[bool] = None
    holiday_reminder_enabled: Optional[bool] = None
    holiday_calendar_enabled: Optional[bool] = None
    timezone: Optional[str] = None


class AuthResponse(BaseModel):
    token: str
    user: AuthUserRead


class AdminLoginResponse(BaseModel):
    token: str
    username: str


class AdminOverviewRead(BaseModel):
    users: int
    events: int
    pending_events: int
    overdue_events: int
    sources: int
    model_profiles: int
    free_models: int


class AdminUserSummaryRead(BaseModel):
    id: str
    username: str
    created_at: datetime
    updated_at: datetime
    event_count: int
    pending_count: int
    overdue_count: int
    done_count: int
    trashed_count: int
    tag_count: int
    source_count: int
    model_count: int
    last_event_at: Optional[datetime] = None


class AdminUserCreate(BaseModel):
    username: str = Field(min_length=1, max_length=64)
    password: str = Field(min_length=1, max_length=256)
    seed_workspace: bool = True


class AdminUserUpdate(BaseModel):
    username: Optional[str] = Field(default=None, max_length=64)


class AdminPasswordResetRequest(BaseModel):
    password: Optional[str] = Field(default=None, max_length=256)


class AdminPasswordResetResponse(BaseModel):
    password: str


class AdminFreeModelCreate(BaseModel):
    name: str
    provider: str = "custom"
    base_url: str
    model_id: str
    api_key: str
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


class AdminFreeModelUpdate(BaseModel):
    name: Optional[str] = None
    provider: Optional[str] = None
    base_url: Optional[str] = None
    model_id: Optional[str] = None
    api_key: Optional[str] = None
    supports_text: Optional[bool] = None
    supports_vision: Optional[bool] = None
    supports_audio: Optional[bool] = None
    supports_json: Optional[bool] = None
    use_ocr: Optional[bool] = None
    use_asr: Optional[bool] = None
    is_enabled: Optional[bool] = None
    is_default: Optional[bool] = None
    timeout_seconds: Optional[int] = None
    temperature: Optional[float] = None


class AdminFreeModelRead(BaseModel):
    id: str
    name: str
    provider: str
    base_url: str
    model_id: str
    api_key_configured: bool
    supports_text: bool
    supports_vision: bool
    supports_audio: bool
    supports_json: bool
    use_ocr: bool
    use_asr: bool
    is_enabled: bool
    is_default: bool
    timeout_seconds: int
    temperature: float
    created_at: datetime
    updated_at: datetime


class AppUpdateRead(BaseModel):
    current_version: str
    current_version_code: int
    latest_version: str
    latest_version_code: int
    has_update: bool
    required: bool = False
    apk_url: str = ""
    notes: str = ""


class TagCreate(BaseModel):
    id: Optional[str] = Field(default=None, max_length=64)
    name: str
    color: str = "#4A90E2"
    parent_id: Optional[str] = None


class TagUpdate(BaseModel):
    name: Optional[str] = None
    color: Optional[str] = None
    parent_id: Optional[str] = None


class TagRead(BaseModel):
    id: str
    name: str
    color: str
    parent_id: Optional[str]
    deleted_at: Optional[datetime]
    created_at: datetime
    updated_at: datetime


class SourceRead(BaseModel):
    id: str
    type: SourceType
    original_name: str
    content_text: str
    file_path: Optional[str]
    transcript: Optional[str]
    parser_version: str
    model_profile_id: Optional[str]
    imported_at: datetime


class EventCreate(BaseModel):
    id: Optional[str] = Field(default=None, max_length=64)
    title: str
    issued_at: Optional[datetime] = None
    deadline_at: datetime
    start_at: Optional[datetime] = None
    reminder_enabled: bool = False
    reminder_at: Optional[datetime] = None
    status: EventStatus = EventStatus.pending
    priority: Priority = Priority.normal
    tag_id: Optional[str] = None
    source_id: Optional[str] = None
    confidence: float = 0
    extraction_method: ExtractionMethod = ExtractionMethod.manual
    location: Optional[str] = None
    participants: list[str] = Field(default_factory=list)
    source_quote: Optional[str] = None
    warnings: list[str] = Field(default_factory=list)
    notes: Optional[str] = None
    note_images: list[str] = Field(default_factory=list)
    timezone: str | None = None

    @field_validator("note_images")
    @classmethod
    def validate_note_images(cls, value: list[str]) -> list[str]:
        return validate_event_note_images(value) or []


class EventUpdate(BaseModel):
    title: Optional[str] = None
    issued_at: Optional[datetime] = None
    deadline_at: Optional[datetime] = None
    start_at: Optional[datetime] = None
    reminder_enabled: Optional[bool] = None
    reminder_at: Optional[datetime] = None
    status: Optional[EventStatus] = None
    priority: Optional[Priority] = None
    tag_id: Optional[str] = None
    confidence: Optional[float] = None
    extraction_method: Optional[ExtractionMethod] = None
    location: Optional[str] = None
    participants: Optional[list[str]] = None
    source_quote: Optional[str] = None
    warnings: Optional[list[str]] = None
    notes: Optional[str] = None
    note_images: Optional[list[str]] = None

    @field_validator("note_images")
    @classmethod
    def validate_note_images(cls, value: Optional[list[str]]) -> Optional[list[str]]:
        return validate_event_note_images(value)


class EventRead(BaseModel):
    id: str
    title: str
    issued_at: datetime
    deadline_at: datetime
    start_at: Optional[datetime]
    reminder_enabled: bool = False
    reminder_at: Optional[datetime] = None
    status: EventStatus
    priority: Priority
    tag_id: Optional[str]
    source_id: Optional[str]
    source_type: Optional[SourceType] = None
    confidence: float
    extraction_method: ExtractionMethod
    location: Optional[str]
    participants: list[str]
    source_quote: Optional[str]
    warnings: list[str]
    notes: Optional[str]
    note_images: list[str] = Field(default_factory=list)
    timezone: str
    created_at: datetime
    updated_at: datetime
    remaining_seconds: int
    urgency_level: str
    urgency_score: int


class ModelProfileCreate(BaseModel):
    id: Optional[str] = Field(default=None, max_length=64)
    name: str
    provider: str = "deepseek"
    base_url: str = "https://api.deepseek.com"
    model_id: str = "deepseek-v4-flash"
    api_key: str = ""
    supports_text: bool = True
    supports_vision: bool = False
    supports_audio: bool = False
    supports_json: bool = True
    use_ocr: bool = True
    use_asr: bool = True
    is_default: bool = False
    timeout_seconds: int = 60
    temperature: float = 0.1


class ModelProfileUpdate(BaseModel):
    name: Optional[str] = None
    provider: Optional[str] = None
    base_url: Optional[str] = None
    model_id: Optional[str] = None
    api_key: Optional[str] = None
    supports_text: Optional[bool] = None
    supports_vision: Optional[bool] = None
    supports_audio: Optional[bool] = None
    supports_json: Optional[bool] = None
    use_ocr: Optional[bool] = None
    use_asr: Optional[bool] = None
    is_default: Optional[bool] = None
    timeout_seconds: Optional[int] = None
    temperature: Optional[float] = None


class ModelProfileRead(BaseModel):
    id: str
    name: str
    provider: str
    base_url: str
    model_id: str
    api_key_configured: bool
    is_system: bool = False
    system_model_id: Optional[str] = None
    supports_text: bool
    supports_vision: bool
    supports_audio: bool
    supports_json: bool
    use_ocr: bool
    use_asr: bool
    is_default: bool
    timeout_seconds: int
    temperature: float
    created_at: datetime
    updated_at: datetime


class NoteGroupCreate(BaseModel):
    id: Optional[str] = Field(default=None, max_length=64)
    name: str = Field(min_length=1, max_length=60)
    color: str = Field(default="#3b82f6", max_length=16)


class NoteGroupUpdate(BaseModel):
    name: Optional[str] = Field(default=None, max_length=60)
    color: Optional[str] = Field(default=None, max_length=16)
    sort_order: Optional[int] = None


class NoteGroupRead(BaseModel):
    id: str
    name: str
    color: str = "#3b82f6"
    sort_order: int = 0
    note_count: int = 0
    created_at: datetime
    updated_at: datetime


class NoteCreate(BaseModel):
    id: Optional[str] = Field(default=None, max_length=64)
    title: str = Field(default="未命名笔记", max_length=200)
    content_html: str = Field(default="", max_length=2_000_000)
    plain_text: str = Field(default="", max_length=1_000_000)
    tags: list[str] = Field(default_factory=list)
    group_id: Optional[str] = None
    linked_event_id: Optional[str] = None
    pinned: bool = False
    knowledge_enabled: bool = True


class NoteUpdate(BaseModel):
    title: Optional[str] = Field(default=None, max_length=200)
    content_html: Optional[str] = Field(default=None, max_length=2_000_000)
    plain_text: Optional[str] = Field(default=None, max_length=1_000_000)
    tags: Optional[list[str]] = None
    group_id: Optional[str] = None
    linked_event_id: Optional[str] = None
    pinned: Optional[bool] = None
    knowledge_enabled: Optional[bool] = None
    source: str = Field(default="manual", max_length=32)


class NoteAssetRead(BaseModel):
    id: str
    file_name: str
    mime_type: str
    size_bytes: int
    url: str


class NoteRead(BaseModel):
    id: str
    title: str
    content_html: str
    plain_text: str
    tags: list[str] = Field(default_factory=list)
    group_id: Optional[str] = None
    linked_event_id: Optional[str] = None
    pinned: bool = False
    knowledge_enabled: bool = True
    knowledge_status: str = "pending"
    knowledge_summary: str = ""
    created_at: datetime
    updated_at: datetime


class BirthdayCreate(BaseModel):
    id: Optional[str] = Field(default=None, max_length=64)
    name: str = Field(min_length=1, max_length=80)
    calendar_type: Literal["solar", "lunar"] = "solar"
    birth_month: int = Field(ge=1, le=12)
    birth_day: int = Field(ge=1, le=31)
    birth_year: Optional[int] = Field(default=None, ge=1900, le=2200)
    is_leap_month: bool = False
    reminder_enabled: bool = True
    reminder_time: str = Field(default="10:00", max_length=5)
    reminder_days_before: int = Field(default=0, ge=0, le=30)
    notes: str = Field(default="", max_length=2000)


class BirthdayUpdate(BaseModel):
    name: Optional[str] = Field(default=None, min_length=1, max_length=80)
    calendar_type: Optional[Literal["solar", "lunar"]] = None
    birth_month: Optional[int] = Field(default=None, ge=1, le=12)
    birth_day: Optional[int] = Field(default=None, ge=1, le=31)
    birth_year: Optional[int] = Field(default=None, ge=1900, le=2200)
    is_leap_month: Optional[bool] = None
    reminder_enabled: Optional[bool] = None
    reminder_time: Optional[str] = Field(default=None, max_length=5)
    reminder_days_before: Optional[int] = Field(default=None, ge=0, le=30)
    notes: Optional[str] = Field(default=None, max_length=2000)


class BirthdayRead(BaseModel):
    id: str
    name: str
    calendar_type: Literal["solar", "lunar"]
    birth_month: int
    birth_day: int
    birth_year: Optional[int]
    is_leap_month: bool
    reminder_enabled: bool
    reminder_time: str
    reminder_days_before: int = 0
    notes: str
    created_at: datetime
    updated_at: datetime


class AnniversaryCreate(BaseModel):
    id: Optional[str] = Field(default=None, max_length=64)
    name: str = Field(min_length=1, max_length=80)
    calendar_type: Literal["solar", "lunar"] = "solar"
    anniversary_month: int = Field(ge=1, le=12)
    anniversary_day: int = Field(ge=1, le=31)
    anniversary_year: Optional[int] = Field(default=None, ge=1900, le=2200)
    is_leap_month: bool = False
    reminder_enabled: bool = True
    reminder_time: str = Field(default="10:00", max_length=5)
    reminder_days_before: int = Field(default=0, ge=0, le=30)
    notes: str = Field(default="", max_length=2000)


class AnniversaryUpdate(BaseModel):
    name: Optional[str] = Field(default=None, min_length=1, max_length=80)
    calendar_type: Optional[Literal["solar", "lunar"]] = None
    anniversary_month: Optional[int] = Field(default=None, ge=1, le=12)
    anniversary_day: Optional[int] = Field(default=None, ge=1, le=31)
    anniversary_year: Optional[int] = Field(default=None, ge=1900, le=2200)
    is_leap_month: Optional[bool] = None
    reminder_enabled: Optional[bool] = None
    reminder_time: Optional[str] = Field(default=None, max_length=5)
    reminder_days_before: Optional[int] = Field(default=None, ge=0, le=30)
    notes: Optional[str] = Field(default=None, max_length=2000)


class AnniversaryRead(BaseModel):
    id: str
    name: str
    calendar_type: Literal["solar", "lunar"]
    anniversary_month: int
    anniversary_day: int
    anniversary_year: Optional[int]
    is_leap_month: bool
    reminder_enabled: bool
    reminder_time: str
    reminder_days_before: int = 0
    notes: str
    created_at: datetime
    updated_at: datetime


class HolidayCreate(BaseModel):
    id: Optional[str] = Field(default=None, max_length=64)
    name: str = Field(min_length=1, max_length=80)
    calendar_type: Literal["solar", "lunar"] = "solar"
    month: int = Field(ge=1, le=12)
    day: int = Field(ge=1, le=31)
    is_leap_month: bool = False
    builtin_key: Optional[str] = Field(default=None, max_length=64)
    reminder_enabled: bool = True
    reminder_time: str = Field(default="10:00", max_length=5)
    show_on_calendar: bool = True
    reminder_days_before: int = Field(default=0, ge=0, le=30)
    notes: str = Field(default="", max_length=2000)


class HolidayUpdate(BaseModel):
    name: Optional[str] = Field(default=None, min_length=1, max_length=80)
    calendar_type: Optional[Literal["solar", "lunar"]] = None
    month: Optional[int] = Field(default=None, ge=1, le=12)
    day: Optional[int] = Field(default=None, ge=1, le=31)
    is_leap_month: Optional[bool] = None
    reminder_enabled: Optional[bool] = None
    reminder_time: Optional[str] = Field(default=None, max_length=5)
    show_on_calendar: Optional[bool] = None
    reminder_days_before: Optional[int] = Field(default=None, ge=0, le=30)
    notes: Optional[str] = Field(default=None, max_length=2000)


class HolidayRead(BaseModel):
    id: str
    name: str
    calendar_type: Literal["solar", "lunar"]
    month: int
    day: int
    is_leap_month: bool
    builtin_key: Optional[str]
    reminder_enabled: bool
    reminder_time: str
    reminder_days_before: int = 0
    show_on_calendar: bool
    notes: str
    deleted_at: Optional[datetime] = None
    created_at: datetime
    updated_at: datetime


class BlessingGenerateRequest(BaseModel):
    kind: Literal["birthday", "anniversary", "holiday"]
    name: str = Field(min_length=1, max_length=80)
    date_label: str = Field(default="", max_length=80)
    notes: str = Field(default="", max_length=500)
    age: Optional[int] = Field(default=None, ge=0, le=150)
    years: Optional[int] = Field(default=None, ge=0, le=200)
    elapsed_days: Optional[int] = Field(default=None, ge=0, le=100000)
    recipient: str = Field(default="", max_length=40)
    custom_request: str = Field(default="", max_length=400)
    style: Literal["warm", "formal", "lively", "literary", "humorous", "classic"] = "warm"
    length: Literal["short", "medium", "long"] = "medium"
    emoji: bool = True
    previous_text: str = Field(default="", max_length=600)
    model_profile_id: Optional[str] = Field(default=None, max_length=64)


class BlessingGenerateResponse(BaseModel):
    text: str
    source: Literal["ai", "template"]
    char_count: int


class NoteRevisionRead(BaseModel):
    id: str
    note_id: str
    title: str
    content_html: str
    plain_text: str
    source: str
    created_at: datetime


class KnowledgeCardRead(BaseModel):
    id: str
    note_id: str
    note_title: str
    summary: str
    topics: list[str] = Field(default_factory=list)
    keywords: list[str] = Field(default_factory=list)
    status: str
    updated_at: datetime


class KnowledgeOverviewRead(BaseModel):
    note_count: int
    chunk_count: int
    topic_count: int
    topics: list[dict[str, Any]] = Field(default_factory=list)
    cards: list[KnowledgeCardRead] = Field(default_factory=list)


class KnowledgeSearchHit(BaseModel):
    note_id: str
    note_title: str
    heading_path: str
    snippet: str
    score: float
    updated_at: datetime


class KnowledgeSearchRead(BaseModel):
    query: str
    hits: list[KnowledgeSearchHit] = Field(default_factory=list)


class ButlerConversationCreate(BaseModel):
    title: str = Field(default="新对话", max_length=80)


class ButlerConversationRead(BaseModel):
    id: str
    title: str
    created_at: datetime
    updated_at: datetime


class ButlerMessageCreate(BaseModel):
    content: str = Field(min_length=1, max_length=4000)
    model_profile_id: Optional[str] = None
    page_context: Optional[dict[str, Any]] = None
    active_note_id: Optional[str] = None
    client_turn_id: Optional[str] = Field(default=None, max_length=80)


class PageAssistantTaskCreate(BaseModel):
    view: str
    page_kind: Optional[str] = None
    resource_id: Optional[str] = None
    page_label: str = ""
    visible_event_ids: list[str] = Field(default_factory=list)
    scope_to_visible_events: bool = False


class PageAssistantTaskRead(BaseModel):
    task_id: str
    skill: str
    title: str
    label: str
    expires_in_seconds: int


class PageAssistantStepRead(BaseModel):
    id: int
    kind: Literal["working", "success", "error"]
    text: str


class PageAssistantAttachmentRead(BaseModel):
    name: str
    kind: str = "file"
    source_id: Optional[str] = None


class PageAssistantTurnRead(BaseModel):
    id: str
    content: str
    status: Literal["running", "completed", "error"]
    steps: list[PageAssistantStepRead] = Field(default_factory=list)
    resources: list[dict[str, Any]] = Field(default_factory=list)
    attachments: list[PageAssistantAttachmentRead] = Field(default_factory=list)
    result: str = ""
    error: str = ""
    created_at: float
    updated_at: float


class PageAssistantTaskStateRead(PageAssistantTaskRead):
    revision: int = 0
    status: Literal["idle", "running", "completed", "error"] = "idle"
    running_turn_id: Optional[str] = None
    turns: list[PageAssistantTurnRead] = Field(default_factory=list)


class PageAssistantMessageCreate(BaseModel):
    content: str = Field(min_length=1, max_length=4000)
    model_profile_id: Optional[str] = None
    client_turn_id: Optional[str] = Field(default=None, max_length=80)
    timezone: Optional[str] = None


class ButlerGeneratedFileRead(BaseModel):
    id: str
    name: str
    mime_type: str
    size: int
    modified_at: datetime
    download_url: str


class ButlerAttachmentRead(BaseModel):
    name: str
    kind: str = "file"
    source_id: Optional[str] = None


class KnowledgeSourceRead(BaseModel):
    note_id: str
    note_title: str = ""
    heading_path: str = ""
    snippet: str = ""


class ButlerMessageRead(BaseModel):
    id: str
    conversation_id: str
    role: str
    content: str
    model_profile_id: Optional[str]
    created_at: datetime
    files: list[ButlerGeneratedFileRead] = Field(default_factory=list)
    attachments: list[ButlerAttachmentRead] = Field(default_factory=list)
    created_events: list[EventRead] = Field(default_factory=list)
    updated_events: list[EventRead] = Field(default_factory=list)
    created_birthdays: list[BirthdayRead] = Field(default_factory=list)
    created_notes: list[NoteRead] = Field(default_factory=list)
    updated_notes: list[NoteRead] = Field(default_factory=list)
    knowledge_sources: list[KnowledgeSourceRead] = Field(default_factory=list)
    warnings: list[str] = Field(default_factory=list)
    turn_id: Optional[str] = None
    turn_created_at: Optional[datetime] = None


class ButlerTurnRead(BaseModel):
    id: str
    conversation_id: str
    user_message_id: str
    assistant_message_id: Optional[str] = None
    status: Literal["queued", "running", "completed", "failed", "cancelled"]
    error: str = ""
    created_at: datetime
    started_at: Optional[datetime] = None
    completed_at: Optional[datetime] = None
    updated_at: datetime


class ButlerChatResponse(BaseModel):
    conversation: ButlerConversationRead
    user_message: ButlerMessageRead
    assistant_message: Optional[ButlerMessageRead] = None
    turn: ButlerTurnRead
    warnings: list[str] = Field(default_factory=list)
    referenced_event_count: int = 0
    created_events: list[EventRead] = Field(default_factory=list)
    updated_events: list[EventRead] = Field(default_factory=list)
    created_birthdays: list[BirthdayRead] = Field(default_factory=list)
    created_notes: list[NoteRead] = Field(default_factory=list)
    updated_notes: list[NoteRead] = Field(default_factory=list)


class ButlerSyncRead(BaseModel):
    cursor: int = 0
    conversations: list[ButlerConversationRead] = Field(default_factory=list)
    messages: list[ButlerMessageRead] = Field(default_factory=list)
    turns: list[ButlerTurnRead] = Field(default_factory=list)
    deleted_conversation_ids: list[str] = Field(default_factory=list)
    has_more: bool = False


class ButlerSuggestionsRead(BaseModel):
    questions: list[str] = Field(default_factory=list)


class AdminUserDetailRead(AdminUserSummaryRead):
    recent_events: list[EventRead] = Field(default_factory=list)
    tags: list[TagRead] = Field(default_factory=list)
    models: list[ModelProfileRead] = Field(default_factory=list)
    sources: list[SourceRead] = Field(default_factory=list)


class ExtractTextRequest(BaseModel):
    content: str
    source_name: str = "Pasted notification"
    source_time: Optional[datetime] = None
    model_profile_id: Optional[str] = None
    create_events: bool = False


class ExtractedEventDraft(BaseModel):
    title: str
    issued_at: Optional[datetime]
    deadline_at: Optional[datetime]
    start_at: Optional[datetime] = None
    reminder_enabled: bool = False
    reminder_at: Optional[datetime] = None
    tag_suggestion: Optional[dict[str, Optional[str]]] = None
    priority: Priority = Priority.normal
    location: Optional[str] = None
    participants: list[str] = Field(default_factory=list)
    notes: Optional[str] = None
    confidence: dict[str, float] = Field(default_factory=dict)
    evidence: list[dict[str, Any]] = Field(default_factory=list)
    warnings: list[str] = Field(default_factory=list)
    can_create: bool = False
    matched_tag_id: Optional[str] = None


class DraftCreateRequest(BaseModel):
    source_id: Optional[str] = None
    drafts: list[ExtractedEventDraft]


class ExtractResponse(BaseModel):
    source: SourceRead
    method: ExtractionMethod
    drafts: list[ExtractedEventDraft]
    created_events: list[EventRead] = Field(default_factory=list)
    raw_output: Optional[str] = None
    fallback_used: bool = False
    warnings: list[str] = Field(default_factory=list)


class StatsRead(BaseModel):
    total: int
    pending: int
    done: int
    overdue: int
    due_today: int
    due_soon: int
    low_confidence: int


class BootstrapRead(BaseModel):
    events: list[EventRead] = Field(default_factory=list)
    tags: list[TagRead] = Field(default_factory=list)
    note_groups: list[NoteGroupRead] = Field(default_factory=list)
    models: list[ModelProfileRead] = Field(default_factory=list)
    birthdays: list[BirthdayRead] = Field(default_factory=list)
    anniversaries: list[AnniversaryRead] = Field(default_factory=list)
    holidays: list[HolidayRead] = Field(default_factory=list)
    stats: StatsRead


class SyncSnapshotRead(BaseModel):
    events: list[dict[str, Any]] = Field(default_factory=list)
    tags: list[dict[str, Any]] = Field(default_factory=list)
    birthdays: list[dict[str, Any]] = Field(default_factory=list)
    anniversaries: list[dict[str, Any]] = Field(default_factory=list)
    holidays: list[dict[str, Any]] = Field(default_factory=list)
    note_groups: list[dict[str, Any]] = Field(default_factory=list)
    notes: list[dict[str, Any]] = Field(default_factory=list)
    preferences: dict[str, Any] = Field(default_factory=dict)


class SyncSnapshotWrite(BaseModel):
    events: list[dict[str, Any]] = Field(default_factory=list)
    tags: list[dict[str, Any]] = Field(default_factory=list)
    birthdays: list[dict[str, Any]] = Field(default_factory=list)
    anniversaries: list[dict[str, Any]] = Field(default_factory=list)
    holidays: Optional[list[dict[str, Any]]] = None
    note_groups: Optional[list[dict[str, Any]]] = None
    notes: list[dict[str, Any]] = Field(default_factory=list)
    preferences: dict[str, Any] = Field(default_factory=dict)


class AIUsageTotalsRead(BaseModel):
    calls: int = 0
    input_tokens: int = 0
    output_tokens: int = 0
    total_tokens: int = 0
    points: float = 0
    cache_hit_tokens: int = 0
    estimated_calls: int = 0
    missing_calls: int = 0


class AIUsageQuotaRead(BaseModel):
    period_key: str
    period_start: datetime
    period_end: datetime
    monthly_points: float
    tokens_per_point: int
    limit_tokens: int
    used_tokens: int
    reserved_tokens: int
    remaining_tokens: int
    used_points: float
    remaining_points: float
    exhausted: bool


class AIUsageFeatureRead(AIUsageTotalsRead):
    feature: str


class AIUsageRecentRead(BaseModel):
    id: str
    operation_id: str
    feature: str
    model: str
    provider: str
    request_index: int
    status: str
    input_tokens: int
    output_tokens: int
    total_tokens: int
    points: float
    cache_hit_tokens: int
    reasoning_tokens: int
    usage_source: str
    latency_ms: int
    tool_call_count: int
    created_at: datetime


class AIUsageSummaryRead(BaseModel):
    quota: AIUsageQuotaRead
    period: AIUsageTotalsRead
    today: AIUsageTotalsRead
    by_feature: list[AIUsageFeatureRead] = Field(default_factory=list)
    recent: list[AIUsageRecentRead] = Field(default_factory=list)


class AIUsageClearRead(BaseModel):
    status: str
    deleted: int
