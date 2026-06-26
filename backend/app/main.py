from datetime import datetime, timezone
from pathlib import Path
import re
import secrets
from typing import Annotated, Optional

from fastapi import Depends, FastAPI, File, Header, HTTPException, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from sqlmodel import Session, col, select

from app.db import get_session, init_db
from app.models import Event, EventStatus, ExtractionJob, ExtractionMethod, ModelProfile, Source, SourceType, Tag, User, utc_now
from app.schemas import (
    AuthResponse,
    AuthUserRead,
    DraftCreateRequest,
    EventCreate,
    EventRead,
    EventUpdate,
    ExtractResponse,
    ExtractTextRequest,
    LoginRequest,
    ModelProfileCreate,
    ModelProfileRead,
    ModelProfileUpdate,
    SourceRead,
    StatsRead,
    TagCreate,
    TagRead,
    TagUpdate,
)
from app.seed import seed_defaults, seed_user_workspace
from app.serializers import read_event, read_profile, read_source, read_tag
from app.services.ai import extract_events_with_llm
from app.services.asr import convert_to_wav, transcribe_audio
from app.services.backup import run_backup_once, start_backup_scheduler
from app.services.documents import extract_text_from_file
from app.utils import dumps_json, ensure_aware, loads_json, urgency_for, hash_password, verify_password
from app.config import get_settings


SessionDep = Annotated[Session, Depends(get_session)]
AUTH_TOKENS: dict[str, str] = {}
settings = get_settings()


def _split_origins(value: str) -> list[str]:
    return [origin.strip().rstrip("/") for origin in value.split(",") if origin.strip()]


def _optional_regex(value: str) -> str | None:
    stripped = value.strip()
    return stripped or None

app = FastAPI(title="Event Schedule API", version="0.1.0")

app.add_middleware(
    CORSMiddleware,
    allow_origins=_split_origins(settings.cors_allowed_origins),
    allow_origin_regex=_optional_regex(settings.cors_allow_origin_regex),
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

UPLOAD_DIR = Path(settings.upload_dir)


@app.on_event("startup")
def on_startup() -> None:
    init_db()
    UPLOAD_DIR.mkdir(parents=True, exist_ok=True)
    with next(get_session()) as session:
        seed_defaults(session)
    start_backup_scheduler()


@app.get("/health")
def health() -> dict[str, str]:
    return {"status": "ok"}


@app.get("/")
def root() -> dict[str, str]:
    return {
        "name": "Event Schedule API",
        "status": "ok",
        "health": "/health",
        "docs": "/docs",
    }


def get_current_user(session: SessionDep, authorization: str | None = Header(default=None)) -> User:
    if not authorization or not authorization.startswith("Bearer "):
        raise HTTPException(status_code=401, detail="请先登录")
    token = authorization.removeprefix("Bearer ").strip()
    user_id = AUTH_TOKENS.get(token)
    if not user_id:
        raise HTTPException(status_code=401, detail="登录已失效")
    user = session.get(User, user_id)
    if not user:
        raise HTTPException(status_code=401, detail="用户不存在")
    return user


CurrentUser = Annotated[User, Depends(get_current_user)]


@app.post("/auth/login", response_model=AuthResponse)
def login(payload: LoginRequest, session: SessionDep) -> AuthResponse:
    user = session.exec(select(User).where(User.username == payload.username.strip())).first()
    if not user or not verify_password(payload.password, user.password_hash):
        raise HTTPException(status_code=401, detail="用户名或密码错误")
    token = secrets.token_urlsafe(32)
    AUTH_TOKENS[token] = user.id
    return AuthResponse(token=token, user=AuthUserRead(id=user.id, username=user.username))


@app.post("/auth/register", response_model=AuthResponse)
def register(payload: LoginRequest, session: SessionDep) -> AuthResponse:
    username = payload.username.strip()
    if len(username) < 3:
        raise HTTPException(status_code=400, detail="用户名至少需要 3 个字符")
    if len(payload.password) < 6:
        raise HTTPException(status_code=400, detail="密码至少需要 6 个字符")
    existing = session.exec(select(User).where(User.username == username)).first()
    if existing:
        raise HTTPException(status_code=409, detail="用户名已存在")
    user = User(username=username, password_hash=hash_password(payload.password))
    session.add(user)
    session.commit()
    session.refresh(user)
    seed_user_workspace(session, user)
    token = secrets.token_urlsafe(32)
    AUTH_TOKENS[token] = user.id
    return AuthResponse(token=token, user=AuthUserRead(id=user.id, username=user.username))


@app.get("/auth/me", response_model=AuthUserRead)
def me(user: CurrentUser) -> AuthUserRead:
    return AuthUserRead(id=user.id, username=user.username)


@app.get("/tags", response_model=list[TagRead])
def list_tags(session: SessionDep, user: CurrentUser) -> list[TagRead]:
    tags = session.exec(select(Tag).where(Tag.user_id == user.id).order_by(Tag.parent_id, Tag.created_at)).all()
    return [read_tag(tag) for tag in tags]


@app.post("/tags", response_model=TagRead)
def create_tag(payload: TagCreate, session: SessionDep, user: CurrentUser) -> TagRead:
    duplicate = session.exec(
        select(Tag).where(
            Tag.user_id == user.id,
            Tag.name == payload.name,
            Tag.parent_id == payload.parent_id,
            Tag.deleted_at.is_(None),
        )
    ).first()
    if duplicate:
        raise HTTPException(status_code=409, detail="同级标签名称已存在")
    if payload.parent_id:
        parent = session.get(Tag, payload.parent_id)
        if not parent or parent.user_id != user.id or parent.deleted_at:
            raise HTTPException(status_code=404, detail="Parent tag not found")
    tag = Tag(user_id=user.id, name=payload.name, color=payload.color, parent_id=payload.parent_id)
    session.add(tag)
    session.commit()
    session.refresh(tag)
    return read_tag(tag)


@app.patch("/tags/{tag_id}", response_model=TagRead)
def update_tag(tag_id: str, payload: TagUpdate, session: SessionDep, user: CurrentUser) -> TagRead:
    tag = session.get(Tag, tag_id)
    if not tag or tag.user_id != user.id or tag.deleted_at:
        raise HTTPException(status_code=404, detail="Tag not found")
    data = payload.model_dump(exclude_unset=True)
    for key, value in data.items():
        setattr(tag, key, value)
    tag.updated_at = utc_now()
    session.add(tag)
    session.commit()
    session.refresh(tag)
    return read_tag(tag)


@app.delete("/tags/{tag_id}")
def delete_tag(tag_id: str, session: SessionDep, user: CurrentUser) -> dict[str, str]:
    tag = session.get(Tag, tag_id)
    if not tag or tag.user_id != user.id or tag.deleted_at:
        raise HTTPException(status_code=404, detail="Tag not found")
    child = session.exec(select(Tag).where(Tag.user_id == user.id, Tag.parent_id == tag_id, Tag.deleted_at.is_(None))).first()
    if child:
        raise HTTPException(status_code=409, detail="请先删除或迁移子标签")
    tag.deleted_at = utc_now()
    tag.updated_at = tag.deleted_at
    session.add(tag)
    session.commit()
    return {"status": "deleted"}


@app.get("/sources", response_model=list[SourceRead])
def list_sources(session: SessionDep, user: CurrentUser) -> list[SourceRead]:
    sources = session.exec(select(Source).where(Source.user_id == user.id).order_by(col(Source.imported_at).desc())).all()
    return [read_source(source) for source in sources]


@app.get("/events", response_model=list[EventRead])
def list_events(
    session: SessionDep,
    user: CurrentUser,
    tag_id: Optional[str] = None,
    status: Optional[str] = None,
    q: Optional[str] = None,
    sort: str = "urgency",
) -> list[EventRead]:
    statement = select(Event).where(Event.user_id == user.id)
    if tag_id:
        statement = statement.where(Event.tag_id == tag_id)
    if status:
        statement = statement.where(Event.status == status)
    if q:
        statement = statement.where(col(Event.title).contains(q))
    events = list(session.exec(statement).all())

    if sort == "deadline":
        events.sort(key=lambda event: event.deadline_at)
    elif sort == "remaining":
        events.sort(key=lambda event: event.deadline_at)
    elif sort == "issued":
        events.sort(key=lambda event: event.issued_at)
    else:
        events.sort(key=lambda event: urgency_for(event)[1], reverse=True)
    return [read_event(event) for event in events]


@app.post("/events", response_model=EventRead)
def create_event(payload: EventCreate, session: SessionDep, user: CurrentUser) -> EventRead:
    if payload.tag_id:
        tag = session.get(Tag, payload.tag_id)
        if not tag or tag.user_id != user.id or tag.deleted_at:
            raise HTTPException(status_code=404, detail="Tag not found")
    if payload.source_id:
        source = session.get(Source, payload.source_id)
        if not source or source.user_id != user.id:
            raise HTTPException(status_code=404, detail="Source not found")
    event = Event(
        user_id=user.id,
        title=payload.title,
        issued_at=payload.issued_at,
        deadline_at=payload.deadline_at,
        start_at=payload.start_at,
        status=payload.status,
        priority=payload.priority,
        tag_id=payload.tag_id,
        source_id=payload.source_id,
        confidence=payload.confidence,
        extraction_method=payload.extraction_method,
        location=payload.location,
        participants_json=dumps_json(payload.participants),
        source_quote=payload.source_quote,
        warnings_json=dumps_json(payload.warnings),
        notes=payload.notes,
        timezone=payload.timezone,
    )
    session.add(event)
    session.commit()
    session.refresh(event)
    return read_event(event)


@app.post("/events/from-drafts", response_model=list[EventRead])
def create_events_from_drafts(payload: DraftCreateRequest, session: SessionDep, user: CurrentUser) -> list[EventRead]:
    source = None
    if payload.source_id:
        source = session.get(Source, payload.source_id)
        if not source or source.user_id != user.id:
            raise HTTPException(status_code=404, detail="Source not found")
    created_events: list[EventRead] = []
    for draft in payload.drafts:
        if not draft.title.strip() or not draft.deadline_at:
            continue
        if draft.matched_tag_id:
            tag = session.get(Tag, draft.matched_tag_id)
            if not tag or tag.user_id != user.id or tag.deleted_at:
                raise HTTPException(status_code=404, detail="Tag not found")
        issued_at = draft.issued_at or (source.imported_at if source else datetime.now(timezone.utc))
        confidence_values = list(draft.confidence.values())
        confidence = sum(confidence_values) / len(confidence_values) if confidence_values else 0.72
        event = Event(
            user_id=user.id,
            title=draft.title.strip(),
            issued_at=issued_at,
            deadline_at=draft.deadline_at,
            start_at=draft.start_at or issued_at,
            priority=draft.priority,
            tag_id=draft.matched_tag_id,
            source_id=source.id if source else None,
            confidence=confidence,
            extraction_method=ExtractionMethod.text_llm,
            location=draft.location,
            participants_json=dumps_json(draft.participants),
            source_quote=_first_quote(draft),
            warnings_json=dumps_json(draft.warnings),
            notes=draft.notes,
        )
        session.add(event)
        session.commit()
        session.refresh(event)
        created_events.append(read_event(event))
    return created_events


@app.patch("/events/{event_id}", response_model=EventRead)
def update_event(event_id: str, payload: EventUpdate, session: SessionDep, user: CurrentUser) -> EventRead:
    event = session.get(Event, event_id)
    if not event or event.user_id != user.id:
        raise HTTPException(status_code=404, detail="Event not found")
    data = payload.model_dump(exclude_unset=True)
    if "tag_id" in data and data["tag_id"]:
        tag = session.get(Tag, data["tag_id"])
        if not tag or tag.user_id != user.id or tag.deleted_at:
            raise HTTPException(status_code=404, detail="Tag not found")
    participants = data.pop("participants", None)
    warnings = data.pop("warnings", None)
    for key, value in data.items():
        setattr(event, key, value)
    if participants is not None:
        event.participants_json = dumps_json(participants)
    if warnings is not None:
        event.warnings_json = dumps_json(warnings)
    event.updated_at = utc_now()
    session.add(event)
    session.commit()
    session.refresh(event)
    return read_event(event)


@app.delete("/events/{event_id}")
def delete_event(event_id: str, session: SessionDep, user: CurrentUser) -> dict[str, str]:
    event = session.get(Event, event_id)
    if not event or event.user_id != user.id:
        raise HTTPException(status_code=404, detail="Event not found")
    event.status = EventStatus.trashed
    event.updated_at = utc_now()
    session.add(event)
    session.commit()
    return {"status": "trashed"}


@app.post("/events/{event_id}/restore", response_model=EventRead)
def restore_event(event_id: str, session: SessionDep, user: CurrentUser) -> EventRead:
    event = session.get(Event, event_id)
    if not event or event.user_id != user.id:
        raise HTTPException(status_code=404, detail="Event not found")
    event.status = EventStatus.pending
    event.updated_at = utc_now()
    session.add(event)
    session.commit()
    session.refresh(event)
    return read_event(event)


@app.delete("/events/{event_id}/permanent")
def permanently_delete_event(event_id: str, session: SessionDep, user: CurrentUser) -> dict[str, str]:
    event = session.get(Event, event_id)
    if not event or event.user_id != user.id:
        raise HTTPException(status_code=404, detail="Event not found")
    session.delete(event)
    session.commit()
    return {"status": "deleted"}


@app.get("/stats", response_model=StatsRead)
def stats(session: SessionDep, user: CurrentUser) -> StatsRead:
    events = list(session.exec(select(Event).where(Event.user_id == user.id)).all())
    now = datetime.now(timezone.utc)
    overdue = 0
    due_today = 0
    due_soon = 0
    low_confidence = 0
    for event in events:
        deadline = ensure_aware(event.deadline_at)
        if event.status not in {"done", "trashed"} and deadline < now:
            overdue += 1
        if deadline.date() == now.date() and event.status not in {"done", "trashed"}:
            due_today += 1
        if 0 <= (deadline - now).total_seconds() <= 3 * 24 * 3600 and event.status not in {"done", "trashed"}:
            due_soon += 1
        if event.confidence < 0.7:
            low_confidence += 1
    return StatsRead(
        total=len(events),
        pending=sum(1 for event in events if event.status in {"pending", "in_progress"}),
        done=sum(1 for event in events if event.status == "done"),
        overdue=overdue,
        due_today=due_today,
        due_soon=due_soon,
        low_confidence=low_confidence,
    )


@app.get("/models", response_model=list[ModelProfileRead])
def list_models(session: SessionDep, user: CurrentUser) -> list[ModelProfileRead]:
    profiles = session.exec(select(ModelProfile).where(ModelProfile.user_id == user.id).order_by(ModelProfile.created_at)).all()
    return [read_profile(profile) for profile in profiles]


@app.post("/models", response_model=ModelProfileRead)
def create_model(payload: ModelProfileCreate, session: SessionDep, user: CurrentUser) -> ModelProfileRead:
    if payload.is_default:
        _clear_default_models(session, user.id)
    profile = ModelProfile(user_id=user.id, **payload.model_dump())
    session.add(profile)
    session.commit()
    session.refresh(profile)
    return read_profile(profile)


@app.patch("/models/{profile_id}", response_model=ModelProfileRead)
def update_model(profile_id: str, payload: ModelProfileUpdate, session: SessionDep, user: CurrentUser) -> ModelProfileRead:
    profile = session.get(ModelProfile, profile_id)
    if not profile or profile.user_id != user.id:
        raise HTTPException(status_code=404, detail="Model profile not found")
    data = payload.model_dump(exclude_unset=True)
    if data.get("is_default"):
        _clear_default_models(session, user.id)
    for key, value in data.items():
        setattr(profile, key, value)
    profile.updated_at = utc_now()
    session.add(profile)
    session.commit()
    session.refresh(profile)
    return read_profile(profile)


@app.post("/models/{profile_id}/test")
async def test_model(profile_id: str, session: SessionDep, user: CurrentUser) -> dict[str, object]:
    profile = session.get(ModelProfile, profile_id)
    if not profile or profile.user_id != user.id:
        raise HTTPException(status_code=404, detail="Model profile not found")
    request = ExtractTextRequest(
        content="请大家于 6 月 20 日 18:00 前提交报名表",
        source_name="模型连接测试",
        model_profile_id=profile_id,
    )
    response = await extract_text(request, session, user)
    return {"ok": True, "drafts": response.drafts, "warnings": response.warnings}


@app.post("/extract/text", response_model=ExtractResponse)
async def extract_text(payload: ExtractTextRequest, session: SessionDep, user: CurrentUser) -> ExtractResponse:
    source_time = payload.source_time or datetime.now(timezone.utc)
    if payload.model_profile_id:
        profile = session.get(ModelProfile, payload.model_profile_id)
        if not profile or profile.user_id != user.id:
            raise HTTPException(status_code=404, detail="Model profile not found")
    source = Source(
        user_id=user.id,
        type=SourceType.text,
        original_name=payload.source_name,
        content_text=payload.content,
        imported_at=source_time,
        model_profile_id=payload.model_profile_id,
    )
    session.add(source)
    session.commit()
    session.refresh(source)

    drafts, raw_output, fallback_used, warnings = await extract_events_with_llm(
        payload.content,
        source_time,
        session,
        payload.model_profile_id,
    )
    _match_tags(drafts, session, user.id)

    job = ExtractionJob(
        source_id=source.id,
        method=ExtractionMethod.rule_based if fallback_used else ExtractionMethod.text_llm,
        raw_output=raw_output,
    )
    session.add(job)
    session.commit()

    created_events: list[EventRead] = []
    if payload.create_events:
        for draft in drafts:
            if not draft.can_create or not draft.deadline_at:
                continue
            confidence_values = list(draft.confidence.values())
            confidence = sum(confidence_values) / len(confidence_values) if confidence_values else 0.5
            event = Event(
                user_id=user.id,
                title=draft.title,
                issued_at=draft.issued_at or source_time,
                deadline_at=draft.deadline_at,
                start_at=draft.start_at or draft.issued_at or source_time,
                priority=draft.priority,
                tag_id=draft.matched_tag_id,
                source_id=source.id,
                confidence=confidence,
                extraction_method=ExtractionMethod.rule_based if fallback_used else ExtractionMethod.text_llm,
                location=draft.location,
                participants_json=dumps_json(draft.participants),
                source_quote=_first_quote(draft),
                warnings_json=dumps_json(draft.warnings),
                notes=draft.notes,
            )
            session.add(event)
            session.commit()
            session.refresh(event)
            created_events.append(read_event(event))

    return ExtractResponse(
        source=read_source(source),
        method=ExtractionMethod.rule_based if fallback_used else ExtractionMethod.text_llm,
        drafts=drafts,
        created_events=created_events,
        raw_output=raw_output,
        fallback_used=fallback_used,
        warnings=warnings,
    )


@app.post("/extract/document", response_model=ExtractResponse)
async def extract_document(
    session: SessionDep,
    user: CurrentUser,
    file: UploadFile = File(...),
    model_profile_id: Optional[str] = None,
    create_events: bool = False,
) -> ExtractResponse:
    destination = UPLOAD_DIR / f"{datetime.now(timezone.utc).timestamp()}-{file.filename}"
    content = await file.read()
    destination.write_bytes(content)
    try:
        text = extract_text_from_file(destination)
    except Exception as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc

    request = ExtractTextRequest(
        content=text,
        source_name=file.filename or "Uploaded document",
        source_time=datetime.now(timezone.utc),
        model_profile_id=model_profile_id,
        create_events=create_events,
    )
    response = await extract_text(request, session, user)
    source_model = session.get(Source, response.source.id)
    if source_model:
        source_model.type = SourceType.document
        source_model.file_path = str(destination)
        session.add(source_model)
        session.commit()
        session.refresh(source_model)
        response.source = read_source(source_model)
    return response


@app.post("/extract/image", response_model=ExtractResponse)
async def extract_image(
    session: SessionDep,
    user: CurrentUser,
    file: UploadFile = File(...),
    model_profile_id: Optional[str] = None,
    create_events: bool = False,
) -> ExtractResponse:
    if model_profile_id:
        profile = session.get(ModelProfile, model_profile_id)
        if not profile or profile.user_id != user.id:
            raise HTTPException(status_code=404, detail="Model profile not found")
    destination = UPLOAD_DIR / f"{datetime.now(timezone.utc).timestamp()}-{file.filename or 'pasted-image.png'}"
    content = await file.read()
    destination.write_bytes(content)
    source = Source(
        user_id=user.id,
        type=SourceType.image,
        original_name=file.filename or "Pasted screenshot",
        content_text="",
        file_path=str(destination),
        imported_at=datetime.now(timezone.utc),
        model_profile_id=model_profile_id,
    )
    session.add(source)
    session.commit()
    session.refresh(source)

    return ExtractResponse(
        source=read_source(source),
        method=ExtractionMethod.ocr_then_llm,
        drafts=[],
        created_events=[],
        raw_output=None,
        fallback_used=True,
        warnings=["截图已保存。当前模型未启用视觉识别时，将使用内置 OCR 脚本；OCR 实现接入后会在这里生成事件草稿。"],
    )


@app.post("/extract/audio/transcribe")
async def transcribe_audio_upload(
    session: SessionDep,
    user: CurrentUser,
    file: UploadFile = File(...),
    model_profile_id: Optional[str] = None,
) -> dict[str, object]:
    if model_profile_id:
        profile = session.get(ModelProfile, model_profile_id)
        if not profile or profile.user_id != user.id:
            raise HTTPException(status_code=404, detail="Model profile not found")
    destination = UPLOAD_DIR / f"{datetime.now(timezone.utc).timestamp()}-{file.filename or 'voice.wav'}"
    content = await file.read()
    destination.write_bytes(content)
    audio_path = convert_to_wav(destination)
    transcript, warnings = transcribe_audio(audio_path)
    source = Source(
        user_id=user.id,
        type=SourceType.audio,
        original_name=file.filename or "Voice input",
        content_text=transcript,
        transcript=transcript,
        file_path=str(destination),
        imported_at=datetime.now(timezone.utc),
        model_profile_id=model_profile_id,
    )
    session.add(source)
    session.commit()
    session.refresh(source)
    return {
        "source": read_source(source),
        "transcript": transcript,
        "warnings": warnings,
    }


@app.post("/admin/backup")
def backup_now(user: CurrentUser) -> dict[str, str]:
    backup_dir = run_backup_once()
    return {"status": "ok", "path": str(backup_dir)}


def _clear_default_models(session: Session, user_id: str) -> None:
    profiles = session.exec(select(ModelProfile).where(ModelProfile.user_id == user_id, ModelProfile.is_default == True)).all()  # noqa: E712
    for profile in profiles:
        profile.is_default = False
        session.add(profile)


def _match_tags(drafts: list, session: Session, user_id: str) -> None:
    tags = session.exec(select(Tag).where(Tag.user_id == user_id, Tag.deleted_at.is_(None))).all()
    tag_by_id = {tag.id: tag for tag in tags}
    for draft in drafts:
        suggestion = draft.tag_suggestion or {}
        child = suggestion.get("child") if isinstance(suggestion, dict) else None
        parent = suggestion.get("parent") if isinstance(suggestion, dict) else None
        match = None
        if child and parent:
            parent_tag = next((tag for tag in tags if tag.name == parent and tag.parent_id is None), None)
            if parent_tag:
                match = next((tag for tag in tags if tag.name == child and tag.parent_id == parent_tag.id), None)
        if not match and parent:
            match = next((tag for tag in tags if tag.name == parent and tag.parent_id is None), None)
        if not match:
            match = _infer_tag_from_text(draft, tags, tag_by_id)
        draft.matched_tag_id = match.id if match else None


def _infer_tag_from_text(draft, tags: list[Tag], tag_by_id: dict[str, Tag]) -> Tag | None:
    text_parts = [draft.title or "", draft.notes or "", draft.location or ""]
    for evidence in draft.evidence:
        if isinstance(evidence, dict):
            text_parts.append(str(evidence.get("quote") or ""))
    normalized_text = _normalize_match_text(" ".join(text_parts))
    scored: list[tuple[int, Tag]] = []
    for tag in tags:
        names = [tag.name]
        parent = tag_by_id.get(tag.parent_id) if tag.parent_id else None
        if parent:
            names.append(parent.name)
        score = sum(1 for name in names if _normalize_match_text(name) and _normalize_match_text(name) in normalized_text)
        if tag.parent_id and score:
            score += 1
        if score:
            scored.append((score, tag))
    if not scored:
        return None
    scored.sort(key=lambda item: (item[0], bool(item[1].parent_id), len(item[1].name)), reverse=True)
    return scored[0][1]


def _normalize_match_text(value: str) -> str:
    return re.sub(r"\s+", "", value.lower())


def _first_quote(draft) -> str | None:
    for evidence in draft.evidence:
        quote = evidence.get("quote") if isinstance(evidence, dict) else None
        if quote:
            return str(quote)
    return None
