import asyncio
from contextlib import closing
import sqlite3
import time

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


def test_sqlite_wal_keeps_reads_open_during_a_writer_and_snapshot_uses_live_wal(tmp_path):
    database_path = tmp_path / "wal.db"
    snapshot_path = tmp_path / "snapshot.db"
    engine = create_engine(
        f"sqlite:///{database_path}",
        connect_args={"check_same_thread": False},
    )
    with engine.begin() as connection:
        connection.exec_driver_sql("PRAGMA journal_mode=WAL")
        connection.exec_driver_sql("CREATE TABLE sample (value TEXT)")
    engine.dispose()

    writer = sqlite3.connect(database_path)
    reader = sqlite3.connect(database_path)
    try:
        writer.execute("BEGIN IMMEDIATE")
        writer.execute("INSERT INTO sample VALUES ('pending')")

        assert reader.execute("SELECT COUNT(*) FROM sample").fetchone()[0] == 0

        writer.commit()
        assert reader.execute("SELECT COUNT(*) FROM sample").fetchone()[0] == 1

        writer.execute("INSERT INTO sample VALUES ('in-wal')")
        writer.commit()
    finally:
        reader.close()
        writer.close()

    db.snapshot_sqlite_database(database_path, snapshot_path)
    with closing(sqlite3.connect(snapshot_path)) as snapshot:
        values = {row[0] for row in snapshot.execute("SELECT value FROM sample")}
    assert values == {"pending", "in-wal"}


def test_run_in_session_thread_does_not_block_event_loop(tmp_path):
    engine = create_engine(
        f"sqlite:///{tmp_path / 'thread-offload.db'}",
        connect_args={"check_same_thread": False},
    )
    SQLModel.metadata.create_all(engine)
    ticks = 0

    async def scenario():
        nonlocal ticks

        async def ticker():
            nonlocal ticks
            for _ in range(5):
                await asyncio.sleep(0.01)
                ticks += 1

        def slow_work():
            time.sleep(0.05)
            return "done"

        with Session(engine) as session:
            tick_task = asyncio.create_task(ticker())
            result = await db.run_in_session_thread(session, slow_work)
            await tick_task
            return result

    assert asyncio.run(scenario()) == "done"
    assert ticks == 5
