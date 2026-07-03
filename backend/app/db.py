from collections.abc import Generator
from contextlib import contextmanager
import os
from pathlib import Path

from sqlalchemy import event
from sqlalchemy import inspect, text
from sqlmodel import Session, SQLModel, create_engine

from app.config import get_settings


settings = get_settings()
is_sqlite = settings.database_url.startswith("sqlite")
connect_args = (
    {
        "check_same_thread": False,
        "timeout": max(1, settings.sqlite_busy_timeout_seconds),
    }
    if is_sqlite
    else {}
)
engine = create_engine(settings.database_url, echo=False, connect_args=connect_args, pool_pre_ping=True)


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


def configure_sqlite_database() -> None:
    if not is_sqlite:
        return
    timeout_ms = max(1, settings.sqlite_busy_timeout_seconds) * 1000
    with engine.begin() as connection:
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
    raw_path = database_url.removeprefix("sqlite:///")
    db_path = Path(raw_path)
    if not db_path.is_absolute():
        db_path = Path.cwd() / db_path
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
        tag_columns = {column["name"] for column in inspector.get_columns("tag")}
        if "deleted_at" not in tag_columns:
            connection.execute(text("ALTER TABLE tag ADD COLUMN deleted_at DATETIME"))


def get_session() -> Generator[Session, None, None]:
    with Session(engine) as session:
        yield session
