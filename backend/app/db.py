from collections.abc import Generator

from sqlalchemy import inspect, text
from sqlmodel import Session, SQLModel, create_engine

from app.config import get_settings


settings = get_settings()
connect_args = {"check_same_thread": False} if settings.database_url.startswith("sqlite") else {}
engine = create_engine(settings.database_url, echo=False, connect_args=connect_args)


def init_db() -> None:
    from app import models  # noqa: F401

    SQLModel.metadata.create_all(engine)
    migrate_sqlite()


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
