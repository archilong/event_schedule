from datetime import datetime, timezone

from sqlmodel import Session, SQLModel, create_engine, select

from app.models import Event, ExtractionJob, ExtractionMethod, Priority, Source, SourceType, User
from app.services import backup
from app.utils import hash_password


def test_repo_with_token_uses_github_basic_auth_username():
    assert backup._repo_with_token(
        "https://github.com/archilong/event_schedule_basement.git",
        "token/value",
    ) == "https://x-access-token:token%2Fvalue@github.com/archilong/event_schedule_basement.git"


def test_cleanup_today_raw_inputs_keeps_image_sources_and_files(monkeypatch, tmp_path):
    engine = create_engine("sqlite:///:memory:", connect_args={"check_same_thread": False})
    SQLModel.metadata.create_all(engine)

    upload_dir = tmp_path / "uploads"
    upload_dir.mkdir()
    audio_file = upload_dir / "voice.wav"
    image_file = upload_dir / "image.png"
    audio_file.write_bytes(b"audio")
    image_file.write_bytes(b"image")

    class TestSettings:
        app_timezone = "Asia/Shanghai"

    TestSettings.upload_dir = str(upload_dir)

    monkeypatch.setattr(backup, "engine", engine)
    monkeypatch.setattr(backup, "get_settings", lambda: TestSettings())

    now = datetime.now(timezone.utc)
    with Session(engine) as session:
        user = User(username="alice", password_hash=hash_password("password"))
        session.add(user)
        session.commit()
        session.refresh(user)

        text_source = Source(
            user_id=user.id,
            type=SourceType.text,
            original_name="Text",
            content_text="raw text",
            imported_at=now,
        )
        audio_source = Source(
            user_id=user.id,
            type=SourceType.audio,
            original_name="Audio",
            content_text="audio text",
            transcript="transcript",
            file_path=str(audio_file),
            imported_at=now,
        )
        image_source = Source(
            user_id=user.id,
            type=SourceType.image,
            original_name="Image",
            content_text="image ocr text",
            file_path=str(image_file),
            imported_at=now,
        )
        session.add(text_source)
        session.add(audio_source)
        session.add(image_source)
        session.commit()
        session.refresh(text_source)
        session.refresh(audio_source)
        session.refresh(image_source)

        for source in (text_source, audio_source, image_source):
            session.add(
                ExtractionJob(
                    source_id=source.id,
                    method=ExtractionMethod.ocr_then_llm if source.type == SourceType.image else ExtractionMethod.text_llm,
                    raw_output=f"{source.type.value} raw output",
                )
            )
            session.add(
                Event(
                    user_id=user.id,
                    title=f"{source.type.value} event",
                    issued_at=now,
                    deadline_at=now,
                    priority=Priority.normal,
                    source_id=source.id,
                    extraction_method=ExtractionMethod.ocr_then_llm if source.type == SourceType.image else ExtractionMethod.text_llm,
                    source_quote=f"{source.type.value} quote",
                )
            )
        session.commit()

    cleanup = backup._cleanup_today_raw_inputs()

    assert cleanup == {
        "audio_files_deleted": 1,
        "audio_sources_scrubbed": 1,
        "text_sources_scrubbed": 1,
        "event_quotes_scrubbed": 2,
        "raw_outputs_scrubbed": 2,
    }
    assert not audio_file.exists()
    assert image_file.exists()

    with Session(engine) as session:
        text_source = session.exec(select(Source).where(Source.type == SourceType.text)).one()
        audio_source = session.exec(select(Source).where(Source.type == SourceType.audio)).one()
        image_source = session.exec(select(Source).where(Source.type == SourceType.image)).one()
        image_job = session.exec(select(ExtractionJob).where(ExtractionJob.source_id == image_source.id)).one()
        image_event = session.exec(select(Event).where(Event.source_id == image_source.id)).one()

        assert text_source.content_text == ""
        assert audio_source.content_text == ""
        assert audio_source.transcript is None
        assert audio_source.file_path is None
        assert image_source.content_text == "image ocr text"
        assert image_source.file_path == str(image_file)
        assert image_job.raw_output == "image raw output"
        assert image_event.source_quote == "image quote"
