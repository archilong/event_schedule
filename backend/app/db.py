import asyncio
from collections.abc import Generator
from contextlib import contextmanager
import logging
import os
from pathlib import Path
import shutil
import sqlite3
import threading
from typing import Any, Callable, TypeVar

from sqlalchemy import event
from sqlalchemy import inspect, text
from sqlalchemy.orm import Session as OrmSession
from sqlmodel import Session, SQLModel, create_engine

from app.config import get_settings


settings = get_settings()
is_sqlite = settings.database_url.startswith("sqlite")
logger = logging.getLogger(__name__)
_T = TypeVar("_T")


def _sqlite_database_path(database_url: str) -> Path | None:
    raw_path = database_url.removeprefix("sqlite:///")
    if not raw_path or raw_path == ":memory:":
        return None
    db_path = Path(raw_path)
    if not db_path.is_absolute():
        db_path = Path.cwd() / db_path
    return db_path.resolve()


def _persistent_sqlite_path() -> Path | None:
    raw_path = settings.persistent_database_path.strip()
    if not is_sqlite or not raw_path:
        return None
    return Path(raw_path).expanduser().resolve()


def _prepare_runtime_sqlite_database() -> None:
    runtime_path = _sqlite_database_path(settings.database_url)
    persistent_path = _persistent_sqlite_path()
    if not runtime_path or not persistent_path or runtime_path == persistent_path:
        return
    runtime_path.parent.mkdir(parents=True, exist_ok=True)
    persistent_path.parent.mkdir(parents=True, exist_ok=True)
    if persistent_path.exists():
        for suffix in ("-wal", "-shm"):
            Path(f"{runtime_path}{suffix}").unlink(missing_ok=True)
        shutil.copyfile(persistent_path, runtime_path)


def snapshot_sqlite_database(source_path: Path, target_path: Path) -> None:
    source_path = source_path.resolve()
    target_path = target_path.resolve()
    target_path.parent.mkdir(parents=True, exist_ok=True)
    temporary_path = target_path.with_name(
        f".{target_path.name}.{os.getpid()}.{threading.get_ident()}.tmp"
    )
    source_connection = None
    target_connection = None
    try:
        source_connection = sqlite3.connect(
            source_path,
            timeout=max(1, settings.sqlite_busy_timeout_seconds),
        )
        target_connection = sqlite3.connect(temporary_path)
        source_connection.backup(target_connection)
        target_connection.commit()
        target_connection.close()
        target_connection = None
        source_connection.close()
        source_connection = None
        os.replace(temporary_path, target_path)
    finally:
        if target_connection is not None:
            target_connection.close()
        if source_connection is not None:
            source_connection.close()
        temporary_path.unlink(missing_ok=True)


def _persist_runtime_sqlite_database() -> None:
    runtime_path = _sqlite_database_path(settings.database_url)
    persistent_path = _persistent_sqlite_path()
    if not runtime_path or not persistent_path or runtime_path == persistent_path or not runtime_path.exists():
        return
    snapshot_sqlite_database(runtime_path, persistent_path)


if is_sqlite:
    _prepare_runtime_sqlite_database()

connect_args = (
    {
        "check_same_thread": False,
        "timeout": max(1, settings.sqlite_busy_timeout_seconds),
    }
    if is_sqlite
    else {}
)
engine = create_engine(settings.database_url, echo=False, connect_args=connect_args, pool_pre_ping=True)
_sqlite_write_lock = threading.Lock()
_WRITE_LOCK_INFO_KEY = "event_schedule_sqlite_write_lock"
_sqlite_snapshot_state_lock = threading.Lock()
_sqlite_snapshot_copy_lock = threading.Lock()
_sqlite_snapshot_timer: threading.Timer | None = None
_sqlite_snapshot_dirty = False


if is_sqlite:

    @event.listens_for(engine, "connect")
    def _configure_sqlite_connection(dbapi_connection, connection_record) -> None:  # noqa: ANN001
        timeout_ms = max(1, settings.sqlite_busy_timeout_seconds) * 1000
        cursor = dbapi_connection.cursor()
        try:
            cursor.execute(f"PRAGMA busy_timeout={timeout_ms}")
            cursor.execute("PRAGMA synchronous=NORMAL")
            cursor.execute("PRAGMA foreign_keys=ON")
        finally:
            cursor.close()

    @event.listens_for(OrmSession, "before_flush")
    def _serialize_sqlite_writes(session, flush_context, instances) -> None:  # noqa: ANN001
        if session.info.get(_WRITE_LOCK_INFO_KEY):
            return
        if not (session.new or session.dirty or session.deleted):
            return
        _sqlite_write_lock.acquire()
        session.info[_WRITE_LOCK_INFO_KEY] = True

    @event.listens_for(OrmSession, "after_commit")
    def _persist_and_release_sqlite_write_lock_after_commit(session) -> None:  # noqa: ANN001
        wrote_data = bool(session.info.get(_WRITE_LOCK_INFO_KEY))
        try:
            if wrote_data:
                _schedule_runtime_sqlite_persistence()
        finally:
            _release_sqlite_write_lock(session)

    @event.listens_for(OrmSession, "after_rollback")
    def _release_sqlite_write_lock_after_rollback(session) -> None:  # noqa: ANN001
        _release_sqlite_write_lock(session)


def _release_sqlite_write_lock(session: OrmSession) -> None:
    if not session.info.pop(_WRITE_LOCK_INFO_KEY, False):
        return
    _sqlite_write_lock.release()


def acquire_sqlite_write_lock(session: OrmSession) -> None:
    if not is_sqlite or session.info.get(_WRITE_LOCK_INFO_KEY):
        return
    _sqlite_write_lock.acquire()
    session.info[_WRITE_LOCK_INFO_KEY] = True


def release_sqlite_write_lock(session: OrmSession) -> None:
    _release_sqlite_write_lock(session)


def _needs_runtime_sqlite_snapshot() -> bool:
    runtime_path = _sqlite_database_path(settings.database_url)
    persistent_path = _persistent_sqlite_path()
    return bool(runtime_path and persistent_path and runtime_path != persistent_path and runtime_path.exists())


def _schedule_runtime_sqlite_persistence() -> None:
    global _sqlite_snapshot_dirty, _sqlite_snapshot_timer
    if not _needs_runtime_sqlite_snapshot():
        return
    with _sqlite_snapshot_state_lock:
        _sqlite_snapshot_dirty = True
        if _sqlite_snapshot_timer is not None:
            return
        interval = max(0.05, float(settings.sqlite_snapshot_interval_seconds))
        timer = threading.Timer(interval, _run_scheduled_sqlite_persistence)
        timer.name = "event-schedule-sqlite-snapshot"
        timer.daemon = True
        _sqlite_snapshot_timer = timer
        timer.start()


def _run_scheduled_sqlite_persistence() -> None:
    global _sqlite_snapshot_timer
    with _sqlite_snapshot_state_lock:
        _sqlite_snapshot_timer = None
    try:
        flush_runtime_sqlite_persistence()
    except Exception:
        logger.exception("Failed to persist the runtime SQLite snapshot")
        _schedule_runtime_sqlite_persistence()


def flush_runtime_sqlite_persistence(*, force: bool = False) -> bool:
    global _sqlite_snapshot_dirty, _sqlite_snapshot_timer
    with _sqlite_snapshot_state_lock:
        if _sqlite_snapshot_timer is not None:
            _sqlite_snapshot_timer.cancel()
            _sqlite_snapshot_timer = None
        if not _sqlite_snapshot_dirty and not force:
            return False
        _sqlite_snapshot_dirty = False
    try:
        with _sqlite_snapshot_copy_lock:
            _persist_runtime_sqlite_database()
    except Exception:
        with _sqlite_snapshot_state_lock:
            _sqlite_snapshot_dirty = True
        raise
    return True


def _is_in_memory_sqlite(session: OrmSession) -> bool:
    bind = session.get_bind()
    url = getattr(bind, "url", None)
    return bool(
        url is not None
        and url.get_backend_name() == "sqlite"
        and url.database in (None, "", ":memory:")
    )


async def run_in_session_thread(
    session: OrmSession,
    func: Callable[..., _T],
    /,
    *args: Any,
    **kwargs: Any,
) -> _T:
    """把同步数据库/CPU 工作移出事件循环，并在取消时等待线程收尾。"""
    if _is_in_memory_sqlite(session):
        return func(*args, **kwargs)
    task = asyncio.ensure_future(asyncio.to_thread(func, *args, **kwargs))
    try:
        return await asyncio.shield(task)
    except asyncio.CancelledError:
        try:
            await task
        except Exception:
            pass
        raise


def configure_sqlite_database(target_engine=None) -> None:  # noqa: ANN001
    if not is_sqlite:
        return
    database_engine = target_engine or engine
    timeout_ms = max(1, settings.sqlite_busy_timeout_seconds) * 1000
    with database_engine.begin() as connection:
        connection.execute(text(f"PRAGMA busy_timeout={timeout_ms}"))
        connection.execute(text("PRAGMA journal_mode=WAL"))
        connection.execute(text("PRAGMA synchronous=NORMAL"))


def init_db() -> None:
    from app import models  # noqa: F401

    with startup_lock():
        configure_sqlite_database()
        SQLModel.metadata.create_all(engine)
        migrate_sqlite()


@contextmanager
def startup_lock():
    if not is_sqlite:
        yield
        return

    lock_path = _sqlite_lock_path(settings.database_url)
    lock_path.parent.mkdir(parents=True, exist_ok=True)
    if os.name == "nt":
        # Local Windows development is usually single-process; keep the lock simple there.
        with lock_path.open("a+"):
            yield
        return

    import fcntl

    with lock_path.open("a+") as handle:
        fcntl.flock(handle.fileno(), fcntl.LOCK_EX)
        try:
            yield
        finally:
            fcntl.flock(handle.fileno(), fcntl.LOCK_UN)


def _sqlite_lock_path(database_url: str) -> Path:
    db_path = _sqlite_database_path(database_url)
    if db_path is None:
        db_path = Path.cwd() / "event_schedule.db"
    return db_path.with_suffix(db_path.suffix + ".startup.lock")


def migrate_sqlite() -> None:
    if not settings.database_url.startswith("sqlite"):
        return
    with engine.begin() as connection:
        inspector = inspect(connection)
        for table in ("tag", "source", "event", "modelprofile"):
            columns = {column["name"] for column in inspector.get_columns(table)}
            if "user_id" not in columns:
                connection.execute(text(f"ALTER TABLE {table} ADD COLUMN user_id VARCHAR DEFAULT ''"))
        note_columns = {column["name"] for column in inspector.get_columns("note")} if "note" in inspector.get_table_names() else set()
        if "note" in inspector.get_table_names() and "group_id" not in note_columns:
            connection.execute(text("ALTER TABLE note ADD COLUMN group_id VARCHAR"))
        if "note" in inspector.get_table_names():
            connection.execute(text("CREATE INDEX IF NOT EXISTS ix_note_group_id ON note (group_id)"))
        tag_columns = {column["name"] for column in inspector.get_columns("tag")}
        if "deleted_at" not in tag_columns:
            connection.execute(text("ALTER TABLE tag ADD COLUMN deleted_at DATETIME"))
        event_columns = {column["name"] for column in inspector.get_columns("event")}
        if "reminder_enabled" not in event_columns:
            connection.execute(text("ALTER TABLE event ADD COLUMN reminder_enabled BOOLEAN DEFAULT 0 NOT NULL"))
        if "reminder_at" not in event_columns:
            connection.execute(text("ALTER TABLE event ADD COLUMN reminder_at DATETIME"))
        if "note_images_json" not in event_columns:
            connection.execute(text("ALTER TABLE event ADD COLUMN note_images_json TEXT DEFAULT '[]' NOT NULL"))
        model_columns = {column["name"] for column in inspector.get_columns("modelprofile")}
        if "system_model_id" not in model_columns:
            connection.execute(text("ALTER TABLE modelprofile ADD COLUMN system_model_id VARCHAR"))
        if "use_ocr" not in model_columns:
            connection.execute(text("ALTER TABLE modelprofile ADD COLUMN use_ocr BOOLEAN DEFAULT 1 NOT NULL"))
        if "use_asr" not in model_columns:
            connection.execute(text("ALTER TABLE modelprofile ADD COLUMN use_asr BOOLEAN DEFAULT 1 NOT NULL"))
        if "embedding_model_id" not in model_columns:
            connection.execute(text("ALTER TABLE modelprofile ADD COLUMN embedding_model_id VARCHAR"))
        user_columns = {column["name"] for column in inspector.get_columns("user")}
        if "knowledge_auto_refine" not in user_columns:
            connection.execute(text("ALTER TABLE user ADD COLUMN knowledge_auto_refine BOOLEAN DEFAULT 1 NOT NULL"))
        if "holiday_reminder_enabled" not in user_columns:
            connection.execute(text("ALTER TABLE user ADD COLUMN holiday_reminder_enabled BOOLEAN DEFAULT 1 NOT NULL"))
        if "holiday_calendar_enabled" not in user_columns:
            connection.execute(text("ALTER TABLE user ADD COLUMN holiday_calendar_enabled BOOLEAN DEFAULT 1 NOT NULL"))
        if "timezone" not in user_columns:
            connection.execute(text("ALTER TABLE user ADD COLUMN timezone VARCHAR DEFAULT '' NOT NULL"))
        for table_name in ("birthday", "anniversary", "holiday"):
            if table_name not in inspector.get_table_names():
                continue
            reminder_columns = {column["name"] for column in inspector.get_columns(table_name)}
            if "reminder_days_before" not in reminder_columns:
                connection.execute(text(f"ALTER TABLE {table_name} ADD COLUMN reminder_days_before INTEGER DEFAULT 0 NOT NULL"))
        card_columns = {column["name"] for column in inspector.get_columns("knowledgecard")}
        if "source_hash" not in card_columns:
            connection.execute(text("ALTER TABLE knowledgecard ADD COLUMN source_hash VARCHAR DEFAULT ''"))


def get_session() -> Generator[Session, None, None]:
    with Session(engine) as session:
        try:
            yield session
        finally:
            _release_sqlite_write_lock(session)
