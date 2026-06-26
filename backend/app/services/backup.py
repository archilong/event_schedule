from __future__ import annotations

import json
import logging
import shutil
import subprocess
import threading
import time
from datetime import datetime, timezone
from pathlib import Path
from urllib.parse import quote

from sqlmodel import Session, select

from app.config import get_settings
from app.db import engine
from app.models import Event, ModelProfile, Source, Tag, User


logger = logging.getLogger(__name__)
_backup_thread_started = False


def start_backup_scheduler() -> None:
    global _backup_thread_started
    settings = get_settings()
    if _backup_thread_started or not settings.backup_enabled:
        return
    _backup_thread_started = True
    thread = threading.Thread(target=_backup_loop, name="event-schedule-backup", daemon=True)
    thread.start()


def run_backup_once() -> Path:
    settings = get_settings()
    backup_root = Path(settings.backup_dir)
    backup_root.mkdir(parents=True, exist_ok=True)
    timestamp = datetime.now(timezone.utc).strftime("%Y%m%d-%H%M%S")
    backup_dir = backup_root / timestamp
    backup_dir.mkdir(parents=True, exist_ok=True)

    _copy_sqlite_database(backup_dir)
    _copy_uploads(backup_dir)
    _export_json(backup_dir)
    latest = backup_root / "latest"
    if latest.exists():
        shutil.rmtree(latest)
    shutil.copytree(backup_dir, latest)
    _push_backup_to_git(backup_root)
    return backup_dir


def _backup_loop() -> None:
    while True:
        try:
            run_backup_once()
        except Exception:
            logger.exception("Scheduled data backup failed")
        hours = max(1, int(get_settings().backup_interval_hours or 24))
        time.sleep(hours * 3600)


def _copy_sqlite_database(backup_dir: Path) -> None:
    settings = get_settings()
    if not settings.database_url.startswith("sqlite"):
        return
    raw_path = settings.database_url.removeprefix("sqlite:///")
    db_path = Path(raw_path)
    if not db_path.is_absolute():
        db_path = Path.cwd() / db_path
    if db_path.exists():
        shutil.copy2(db_path, backup_dir / "event_schedule.db")


def _copy_uploads(backup_dir: Path) -> None:
    upload_dir = Path(get_settings().upload_dir)
    if not upload_dir.exists():
        return
    target = backup_dir / "uploads"
    shutil.copytree(upload_dir, target, dirs_exist_ok=True)


def _export_json(backup_dir: Path) -> None:
    with Session(engine) as session:
        payload = {
            "generated_at": datetime.now(timezone.utc).isoformat(),
            "users": [item.model_dump(mode="json") for item in session.exec(select(User)).all()],
            "tags": [item.model_dump(mode="json") for item in session.exec(select(Tag)).all()],
            "sources": [item.model_dump(mode="json") for item in session.exec(select(Source)).all()],
            "events": [item.model_dump(mode="json") for item in session.exec(select(Event)).all()],
            "model_profiles": [
                _redact_model_profile(item.model_dump(mode="json"))
                for item in session.exec(select(ModelProfile)).all()
            ],
        }
    (backup_dir / "export.json").write_text(json.dumps(payload, ensure_ascii=False, indent=2), encoding="utf-8")


def _redact_model_profile(profile: dict) -> dict:
    if profile.get("api_key"):
        profile["api_key"] = "***"
    return profile


def _push_backup_to_git(backup_root: Path) -> None:
    settings = get_settings()
    if not settings.backup_git_repo or not settings.backup_git_token or not shutil.which("git"):
        return
    repo_dir = backup_root / "_git"
    remote = _repo_with_token(settings.backup_git_repo, settings.backup_git_token)
    if not repo_dir.exists():
        subprocess.run(["git", "clone", "--branch", settings.backup_git_branch, remote, str(repo_dir)], check=False)
        if not repo_dir.exists():
            subprocess.run(["git", "clone", remote, str(repo_dir)], check=True)
            subprocess.run(["git", "checkout", "-B", settings.backup_git_branch], cwd=repo_dir, check=True)
    else:
        subprocess.run(["git", "fetch", "origin"], cwd=repo_dir, check=False)
        subprocess.run(["git", "checkout", "-B", settings.backup_git_branch], cwd=repo_dir, check=True)

    data_dir = repo_dir / "server-data"
    if data_dir.exists():
        shutil.rmtree(data_dir)
    shutil.copytree(backup_root / "latest", data_dir)
    subprocess.run(["git", "add", "server-data"], cwd=repo_dir, check=True)
    status = subprocess.run(["git", "status", "--porcelain"], cwd=repo_dir, capture_output=True, text=True, check=True)
    if not status.stdout.strip():
        return
    subprocess.run(["git", "config", "user.email", "event-schedule-backup@local"], cwd=repo_dir, check=False)
    subprocess.run(["git", "config", "user.name", "event-schedule-backup"], cwd=repo_dir, check=False)
    subprocess.run(["git", "commit", "-m", "Backup event schedule data"], cwd=repo_dir, check=True)
    subprocess.run(["git", "push", "origin", settings.backup_git_branch], cwd=repo_dir, check=True)


def _repo_with_token(repo: str, token: str) -> str:
    if not repo.startswith("https://") or "@" in repo.removeprefix("https://").split("/", 1)[0]:
        return repo
    return "https://" + quote(token, safe="") + "@" + repo.removeprefix("https://")
