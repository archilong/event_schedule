from contextlib import closing
import sqlite3

from sqlmodel import Session, SQLModel, create_engine

from app import db
from app.models import User
from app.utils import hash_password


def test_runtime_sqlite_restores_and_flushes_snapshot(monkeypatch, tmp_path):
    runtime_path = tmp_path / "runtime" / "event_schedule.db"
    persistent_path = tmp_path / "persistent" / "event_schedule.db"
    persistent_path.parent.mkdir(parents=True)

    seed_engine = create_engine(f"sqlite:///{persistent_path}")
    SQLModel.metadata.create_all(seed_engine)
    with Session(seed_engine) as session:
        session.add(User(username="existing", password_hash=hash_password("password")))
        session.commit()
    seed_engine.dispose()

    monkeypatch.setattr(db.settings, "database_url", f"sqlite:///{runtime_path}")
    monkeypatch.setattr(db.settings, "persistent_database_path", str(persistent_path))
    monkeypatch.setattr(db.settings, "sqlite_snapshot_interval_seconds", 3600)
    monkeypatch.setattr(db, "is_sqlite", True)

    db._prepare_runtime_sqlite_database()
    with closing(sqlite3.connect(runtime_path)) as connection:
        assert connection.execute("SELECT username FROM user").fetchone() == ("existing",)

    runtime_engine = create_engine(
        f"sqlite:///{runtime_path}",
        connect_args={"check_same_thread": False},
    )
    with Session(runtime_engine) as session:
        session.add(User(username="new-user", password_hash=hash_password("password")))
        session.commit()
    runtime_engine.dispose()
    with closing(sqlite3.connect(persistent_path)) as connection:
        before_flush = {row[0] for row in connection.execute("SELECT username FROM user")}
    assert before_flush == {"existing"}
    assert db.flush_runtime_sqlite_persistence() is True

    with closing(sqlite3.connect(persistent_path)) as connection:
        usernames = {row[0] for row in connection.execute("SELECT username FROM user")}
    assert usernames == {"existing", "new-user"}
    assert not list(persistent_path.parent.glob(".*.tmp"))
