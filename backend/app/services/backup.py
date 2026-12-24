from __future__ import annotations

import json
import logging
import os
import shutil
import subprocess
import tempfile
import threading
import time
from dataclasses import dataclass
from datetime import datetime, timedelta, timezone
from pathlib import Path
from urllib.parse import quote
from zoneinfo import ZoneInfo

from sqlmodel import Session, select

from app.config import get_settings
from app.db import engine, snapshot_sqlite_database
from app.models import Anniversary, Birthday, ButlerChange, ButlerConversation, ButlerGeneratedFile, ButlerMessage, ButlerTurn, Event, ExtractionJob, FreeModelConfig, Holiday, KnowledgeCard, KnowledgeChunk, ModelProfile, Note, NoteAsset, NoteGroup, NoteRevision, Source, SourceType, Tag, User


logger = logging.getLogger(__name__)
_backup_thread_started = False
_backup_lock_handle = None


@dataclass(frozen=True)
class GitBackupResult:
    status: str
    repo: str = ""
    branch: str = ""
    commit: str | None = None
    message: str = ""

    def as_dict(self) -> dict[str, str | None]:
        return {
            "status": self.status,
            "repo": self.repo,
            "branch": self.branch,
            "commit": self.commit,
            "message": self.message,
        }


@dataclass(frozen=True)
class BackupResult:
    path: Path
    git: GitBackupResult
    cleanup: dict[str, int]
    backup_date: str

    def as_dict(self) -> dict[str, object]:
        return {
            "status": "ok",
            "path": str(self.path),
            "git": self.git.as_dict(),
            "cleanup": self.cleanup,
            "backup_date": self.backup_date,
        }


def start_backup_scheduler() -> None:
    global _backup_thread_started
    settings = get_settings()
    if _backup_thread_started or not settings.backup_enabled:
        return
    if not _acquire_backup_scheduler_lock(settings.backup_dir):
        logger.info("Another worker already owns the scheduled backup loop")
        return
    _backup_thread_started = True
    thread = threading.Thread(target=_backup_loop, name="event-schedule-backup", daemon=True)
    thread.start()


def _acquire_backup_scheduler_lock(backup_dir: str) -> bool:
    global _backup_lock_handle
    lock_dir = Path(backup_dir)
    lock_dir.mkdir(parents=True, exist_ok=True)
    lock_path = lock_dir / ".scheduler.lock"
    if os.name == "nt":
        try:
            _backup_lock_handle = lock_path.open("x")
            _backup_lock_handle.write(str(os.getpid()))
            _backup_lock_handle.flush()
            return True
        except FileExistsError:
            return False

    import fcntl

    handle = lock_path.open("a+")
    try:
        fcntl.flock(handle.fileno(), fcntl.LOCK_EX | fcntl.LOCK_NB)
    except BlockingIOError:
        handle.close()
        return False
    handle.seek(0)
    handle.truncate()
    handle.write(str(os.getpid()))
    handle.flush()
    _backup_lock_handle = handle
    return True


def run_backup_once() -> BackupResult:
    result = _run_backup_once()
    if result.git.status in {"pushed", "unchanged"}:
        _write_last_backup_date()
    return result


def _run_backup_once() -> BackupResult:
    settings = get_settings()
    backup_root = Path(settings.backup_dir)
    backup_root.mkdir(parents=True, exist_ok=True)
    now = datetime.now(ZoneInfo(settings.app_timezone))
    backup_date = now.strftime("%Y-%m-%d")
    timestamp = now.strftime("%Y%m%d-%H%M%S")
    backup_dir = backup_root / timestamp
    backup_dir.mkdir(parents=True, exist_ok=True)

    _copy_sqlite_database(backup_dir)
    _copy_uploads(backup_dir)
    _copy_butler_files(backup_dir)
    _export_json(backup_dir)
    _write_backup_manifest(backup_dir, backup_date, timestamp)
    latest = backup_root / "latest"
    if latest.exists():
        shutil.rmtree(latest)
    shutil.copytree(backup_dir, latest)
    git_result = _push_backup_to_git(backup_root)
    cleanup = _cleanup_today_raw_inputs() if git_result.status in {"pushed", "unchanged"} else _empty_cleanup()
    return BackupResult(path=backup_dir, git=git_result, cleanup=cleanup, backup_date=backup_date)


def _backup_loop() -> None:
    while True:
        try:
            if _scheduled_backup_due():
                result = _run_backup_once()
                if result.git.status in {"pushed", "unchanged"}:
                    _write_last_backup_date()
                if result.git.status in {"failed", "skipped"}:
                    logger.warning("Scheduled Git backup %s: %s", result.git.status, result.git.message)
        except Exception:
            logger.exception("Scheduled data backup failed")
        hours = max(1, int(get_settings().backup_interval_hours or 24))
        time.sleep(hours * 3600)


def _scheduled_backup_due() -> bool:
    settings = get_settings()
    marker = Path(settings.backup_dir) / ".last_scheduled_backup"
    if not marker.exists():
        return True
    return marker.read_text(encoding="utf-8").strip() != _today_key()


def _write_last_backup_date() -> None:
    settings = get_settings()
    marker = Path(settings.backup_dir) / ".last_scheduled_backup"
    marker.parent.mkdir(parents=True, exist_ok=True)
    marker.write_text(_today_key(), encoding="utf-8")


def _today_key() -> str:
    return datetime.now(ZoneInfo(get_settings().app_timezone)).strftime("%Y-%m-%d")


def _copy_sqlite_database(backup_dir: Path) -> None:
    settings = get_settings()
    if not settings.database_url.startswith("sqlite"):
        return
    raw_path = settings.database_url.removeprefix("sqlite:///")
    db_path = Path(raw_path)
    if not db_path.is_absolute():
        db_path = Path.cwd() / db_path
    if db_path.exists():
        snapshot_sqlite_database(db_path, backup_dir / "event_schedule.db")


def _copy_uploads(backup_dir: Path) -> None:
    upload_dir = Path(get_settings().upload_dir)
    if not upload_dir.exists():
        return
    target = backup_dir / "uploads"
    shutil.copytree(upload_dir, target, dirs_exist_ok=True)


def _copy_butler_files(backup_dir: Path) -> None:
    file_dir = Path(get_settings().butler_file_dir)
    if not file_dir.exists():
        return
    shutil.copytree(file_dir, backup_dir / "butler_files", dirs_exist_ok=True)


def _export_json(backup_dir: Path) -> None:
    with Session(engine) as session:
        payload = {
            "generated_at": datetime.now(timezone.utc).isoformat(),
            "users": [item.model_dump(mode="json") for item in session.exec(select(User)).all()],
            "tags": [item.model_dump(mode="json") for item in session.exec(select(Tag)).all()],
            "sources": [item.model_dump(mode="json") for item in session.exec(select(Source)).all()],
            "events": [item.model_dump(mode="json") for item in session.exec(select(Event)).all()],
            "birthdays": [item.model_dump(mode="json") for item in session.exec(select(Birthday)).all()],
            "anniversaries": [item.model_dump(mode="json") for item in session.exec(select(Anniversary)).all()],
            "holidays": [item.model_dump(mode="json") for item in session.exec(select(Holiday)).all()],
            "model_profiles": [
                _redact_model_profile(item.model_dump(mode="json"))
                for item in session.exec(select(ModelProfile)).all()
            ],
            "free_models": [
                _redact_model_profile(item.model_dump(mode="json"))
                for item in session.exec(select(FreeModelConfig)).all()
            ],
            "butler_conversations": [
                item.model_dump(mode="json") for item in session.exec(select(ButlerConversation)).all()
            ],
            "butler_messages": [
                item.model_dump(mode="json") for item in session.exec(select(ButlerMessage)).all()
            ],
            "butler_turns": [
                item.model_dump(mode="json") for item in session.exec(select(ButlerTurn)).all()
            ],
            "butler_changes": [
                item.model_dump(mode="json") for item in session.exec(select(ButlerChange)).all()
            ],
            "butler_generated_files": [
                item.model_dump(mode="json") for item in session.exec(select(ButlerGeneratedFile)).all()
            ],
            "note_groups": [item.model_dump(mode="json") for item in session.exec(select(NoteGroup)).all()],
            "notes": [item.model_dump(mode="json") for item in session.exec(select(Note)).all()],
            "note_assets": [item.model_dump(mode="json") for item in session.exec(select(NoteAsset)).all()],
            "note_revisions": [item.model_dump(mode="json") for item in session.exec(select(NoteRevision)).all()],
            "knowledge_chunks": [item.model_dump(mode="json") for item in session.exec(select(KnowledgeChunk)).all()],
            "knowledge_cards": [item.model_dump(mode="json") for item in session.exec(select(KnowledgeCard)).all()],
        }
    (backup_dir / "export.json").write_text(json.dumps(payload, ensure_ascii=False, indent=2), encoding="utf-8")


def _redact_model_profile(profile: dict) -> dict:
    if profile.get("api_key"):
        profile["api_key"] = "***"
    return profile


def _write_backup_manifest(backup_dir: Path, backup_date: str, timestamp: str) -> None:
    files = _list_backup_files(backup_dir)
    export_path = backup_dir / "export.json"
    counts = {
        "users": 0,
        "events": 0,
        "birthdays": 0,
        "anniversaries": 0,
        "holidays": 0,
        "sources": 0,
        "tags": 0,
        "model_profiles": 0,
        "free_models": 0,
        "butler_conversations": 0,
        "butler_messages": 0,
        "notes": 0,
        "note_groups": 0,
        "note_assets": 0,
        "note_revisions": 0,
        "knowledge_chunks": 0,
        "knowledge_cards": 0,
        "uploaded_files": sum(1 for item in files if item["path"].startswith("uploads/")),
    }
    if export_path.exists():
        payload = json.loads(export_path.read_text(encoding="utf-8"))
        for key in ("users", "events", "birthdays", "anniversaries", "holidays", "sources", "tags", "model_profiles", "free_models", "butler_conversations", "butler_messages", "notes", "note_groups", "note_assets", "note_revisions", "knowledge_chunks", "knowledge_cards"):
            counts[key] = len(payload.get(key) or [])
    manifest = {
        "date": backup_date,
        "timestamp": timestamp,
        "generated_at": datetime.now(timezone.utc).isoformat(),
        "counts": counts,
        "total_bytes": sum(int(item["size"]) for item in files),
        "files": files,
    }
    (backup_dir / "manifest.json").write_text(json.dumps(manifest, ensure_ascii=False, indent=2), encoding="utf-8")
    (backup_dir / "MANIFEST.md").write_text(_render_manifest_markdown(manifest), encoding="utf-8")


def _list_backup_files(backup_dir: Path) -> list[dict[str, object]]:
    files: list[dict[str, object]] = []
    for path in sorted(item for item in backup_dir.rglob("*") if item.is_file()):
        relative = path.relative_to(backup_dir).as_posix()
        if relative in {"manifest.json", "MANIFEST.md"}:
            continue
        files.append({"path": relative, "size": path.stat().st_size})
    return files


def _render_manifest_markdown(manifest: dict[str, object]) -> str:
    counts = manifest["counts"]
    lines = [
        f"# {manifest['date']} 备份清单",
        "",
        f"- 备份时间：`{manifest['timestamp']}`",
        f"- 用户数：`{counts['users']}`",
        f"- 事项数：`{counts['events']}`",
        f"- 生日记录数：`{counts.get('birthdays', 0)}`",
        f"- 纪念日记录数：`{counts.get('anniversaries', 0)}`",
        f"- 节日记录数：`{counts.get('holidays', 0)}`",
        f"- 来源数：`{counts['sources']}`",
        f"- 免费模型数：`{counts['free_models']}`",
        f"- 事件管家对话数：`{counts['butler_conversations']}`",
        f"- 事件管家消息数：`{counts['butler_messages']}`",
        f"- 笔记数：`{counts.get('notes', 0)}`",
        f"- 笔记分组数：`{counts.get('note_groups', 0)}`",
        f"- 笔记图片数：`{counts.get('note_assets', 0)}`",
        f"- 笔记历史版本数：`{counts.get('note_revisions', 0)}`",
        f"- 知识块数：`{counts.get('knowledge_chunks', 0)}`",
        f"- 知识卡片数：`{counts.get('knowledge_cards', 0)}`",
        f"- 上传文件数：`{counts['uploaded_files']}`",
        f"- 文件总大小：`{manifest['total_bytes']}` bytes",
        "",
        "## 文件列表",
        "",
        "| 路径 | 大小 bytes |",
        "| --- | ---: |",
    ]
    for item in manifest["files"]:
        lines.append(f"| `{item['path']}` | {item['size']} |")
    lines.append("")
    return "\n".join(lines)


def _load_backup_manifest(backup_dir: Path) -> dict[str, object]:
    manifest_path = backup_dir / "manifest.json"
    if not manifest_path.exists():
        raise RuntimeError(f"Backup manifest not found: {manifest_path}")
    return json.loads(manifest_path.read_text(encoding="utf-8"))


def _write_repository_backup_index(data_dir: Path) -> None:
    daily_root = data_dir / "daily"
    days: list[dict[str, object]] = []
    if daily_root.exists():
        for day_dir in sorted((item for item in daily_root.iterdir() if item.is_dir()), reverse=True):
            runs = _collect_daily_runs(day_dir)
            if not runs:
                continue
            day_index = {
                "date": day_dir.name,
                "path": f"daily/{day_dir.name}/",
                "runs": runs,
            }
            (day_dir / "index.json").write_text(json.dumps(day_index, ensure_ascii=False, indent=2), encoding="utf-8")
            (day_dir / "README.md").write_text(_render_daily_index_markdown(day_index), encoding="utf-8")
            latest_run = runs[0]
            latest_counts = latest_run.get("counts") or {}
            days.append(
                {
                    "date": day_dir.name,
                    "path": f"daily/{day_dir.name}/",
                    "index": f"daily/{day_dir.name}/README.md",
                    "latest_timestamp": latest_run.get("timestamp"),
                    "latest_counts": latest_counts,
                    "run_count": len(runs),
                    "total_bytes": sum(int(run.get("total_bytes") or 0) for run in runs),
                    "file_count": sum(int(run.get("file_count") or 0) for run in runs),
                }
            )
    index = {
        "generated_at": datetime.now(timezone.utc).isoformat(),
        "latest": "latest/",
        "days": days,
    }
    data_dir.mkdir(parents=True, exist_ok=True)
    (data_dir / "index.json").write_text(json.dumps(index, ensure_ascii=False, indent=2), encoding="utf-8")
    (data_dir / "README.md").write_text(_render_repository_index_markdown(index), encoding="utf-8")


def _render_repository_index_markdown(index: dict[str, object]) -> str:
    lines = [
        "# 事件管家异地备份索引",
        "",
        "这里按日期归档每日备份，方便快速查看每天保存了哪些数据和文件。",
        "",
        "- 最新快照：[`latest/`](latest/)",
        "- 每日归档：[`daily/`](daily/)",
        "- 机器可读索引：[`index.json`](index.json)",
        "",
        "## 每日备份",
        "",
        "| 日期 | 最近备份 | 批次数 | 用户 | 事项 | 来源 | 上传文件 | 文件数 | 当天索引 |",
        "| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | --- |",
    ]
    for day in index["days"]:
        counts = day.get("latest_counts") or {}
        lines.append(
            "| {date} | {latest_timestamp} | {run_count} | {users} | {events} | {sources} | {uploaded_files} | {file_count} | [查看]({index}) |".format(
                date=day["date"],
                latest_timestamp=day.get("latest_timestamp", ""),
                run_count=day.get("run_count", 0),
                users=counts.get("users", 0),
                events=counts.get("events", 0),
                sources=counts.get("sources", 0),
                uploaded_files=counts.get("uploaded_files", 0),
                file_count=day.get("file_count", 0),
                index=day["index"],
            )
        )
    lines.append("")
    return "\n".join(lines)


def _collect_daily_runs(day_dir: Path) -> list[dict[str, object]]:
    runs: list[dict[str, object]] = []
    for manifest_path in sorted(day_dir.glob("*/manifest.json"), reverse=True):
        manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
        timestamp = str(manifest.get("timestamp") or manifest_path.parent.name)
        runs.append(
            {
                "timestamp": timestamp,
                "path": f"{timestamp}/",
                "manifest": f"{timestamp}/MANIFEST.md",
                "generated_at": manifest.get("generated_at"),
                "counts": manifest.get("counts") or {},
                "total_bytes": manifest.get("total_bytes", 0),
                "file_count": len(manifest.get("files") or []),
            }
        )
    return runs


def _render_daily_index_markdown(day_index: dict[str, object]) -> str:
    lines = [
        f"# {day_index['date']} 每日备份",
        "",
        "这个目录按具体备份时间保存当天的备份批次。",
        "",
        "| 备份时间 | 用户 | 事项 | 来源 | 上传文件 | 文件数 | 清单 |",
        "| --- | ---: | ---: | ---: | ---: | ---: | --- |",
    ]
    for run in day_index["runs"]:
        counts = run.get("counts") or {}
        lines.append(
            "| {timestamp} | {users} | {events} | {sources} | {uploaded_files} | {file_count} | [查看]({manifest}) |".format(
                timestamp=run["timestamp"],
                users=counts.get("users", 0),
                events=counts.get("events", 0),
                sources=counts.get("sources", 0),
                uploaded_files=counts.get("uploaded_files", 0),
                file_count=run.get("file_count", 0),
                manifest=run["manifest"],
            )
        )
    lines.append("")
    return "\n".join(lines)


def _remove_legacy_server_data_entries(data_dir: Path) -> None:
    for name in ("event_schedule.db", "export.json", "manifest.json", "MANIFEST.md", "uploads", "butler_files"):
        path = data_dir / name
        if path.is_dir():
            shutil.rmtree(path)
        elif path.exists():
            path.unlink()


def _cleanup_today_raw_inputs() -> dict[str, int]:
    settings = get_settings()
    zone = ZoneInfo(settings.app_timezone)
    now = datetime.now(zone)
    start = now.replace(hour=0, minute=0, second=0, microsecond=0).astimezone(timezone.utc)
    end = (start.astimezone(zone).replace(hour=0, minute=0, second=0, microsecond=0) + timedelta(days=1)).astimezone(timezone.utc)
    upload_root = Path(settings.upload_dir).resolve()
    cleanup = _empty_cleanup()

    with Session(engine) as session:
        sources = session.exec(
            select(Source).where(Source.imported_at >= start, Source.imported_at < end)
        ).all()
        for source in sources:
            if source.type == SourceType.audio:
                if _delete_source_file(source.file_path, upload_root):
                    cleanup["audio_files_deleted"] += 1
                if source.content_text or source.transcript or source.file_path:
                    source.content_text = ""
                    source.transcript = None
                    source.file_path = None
                    session.add(source)
                    cleanup["audio_sources_scrubbed"] += 1
            elif source.type == SourceType.text and source.content_text:
                source.content_text = ""
                session.add(source)
                cleanup["text_sources_scrubbed"] += 1

            if source.type in {SourceType.audio, SourceType.text}:
                events = session.exec(select(Event).where(Event.source_id == source.id)).all()
                for event in events:
                    if event.source_quote:
                        event.source_quote = None
                        session.add(event)
                        cleanup["event_quotes_scrubbed"] += 1

            if source.type in {SourceType.audio, SourceType.text}:
                jobs = session.exec(select(ExtractionJob).where(ExtractionJob.source_id == source.id)).all()
                for job in jobs:
                    if job.raw_output:
                        job.raw_output = ""
                        session.add(job)
                        cleanup["raw_outputs_scrubbed"] += 1
        session.commit()

    return cleanup


def _empty_cleanup() -> dict[str, int]:
    return {
        "audio_files_deleted": 0,
        "audio_sources_scrubbed": 0,
        "text_sources_scrubbed": 0,
        "event_quotes_scrubbed": 0,
        "raw_outputs_scrubbed": 0,
    }


def _delete_source_file(file_path: str | None, upload_root: Path) -> bool:
    if not file_path:
        return False
    path = Path(file_path)
    if not path.is_absolute():
        path = Path.cwd() / path
    try:
        resolved = path.resolve()
        resolved.relative_to(upload_root)
    except ValueError:
        logger.warning("Skip deleting source file outside upload dir: %s", file_path)
        return False
    if resolved.exists() and resolved.is_file():
        resolved.unlink()
        return True
    return False


def _push_backup_to_git(backup_root: Path) -> GitBackupResult:
    settings = get_settings()
    repo = settings.backup_git_repo.strip()
    branch = settings.backup_git_branch.strip() or "data-backup"
    token = settings.backup_git_token.strip()
    base = {"repo": repo, "branch": branch}
    if not repo:
        return GitBackupResult(status="skipped", message="未配置 BACKUP_GIT_REPO", **base)
    if not token:
        return GitBackupResult(status="skipped", message="未配置 BACKUP_GIT_TOKEN，已完成本地备份但未推送 GitHub", **base)
    if not shutil.which("git"):
        return GitBackupResult(status="skipped", message="运行环境未安装 git，已完成本地备份但未推送 GitHub", **base)

    configured_work_dir = settings.backup_git_work_dir.strip()
    repo_dir = Path(configured_work_dir).expanduser() if configured_work_dir else Path(tempfile.gettempdir()) / "event-schedule-backup-git"
    remote = _repo_with_token(repo, token)
    try:
        if repo_dir.exists():
            shutil.rmtree(repo_dir)
        clone = _run_git(["git", "clone", "--branch", branch, remote, str(repo_dir)], token=token, check=False)
        if clone.returncode != 0:
            if repo_dir.exists():
                shutil.rmtree(repo_dir)
            _run_git(["git", "clone", remote, str(repo_dir)], token=token)
            _run_git(["git", "checkout", "-B", branch], cwd=repo_dir, token=token)

        latest_backup = backup_root / "latest"
        manifest = _load_backup_manifest(latest_backup)
        backup_date = str(manifest["date"])
        timestamp = str(manifest["timestamp"])
        data_dir = repo_dir / "server-data"
        _remove_legacy_server_data_entries(data_dir)
        latest_dir = data_dir / "latest"
        daily_run_dir = data_dir / "daily" / backup_date / timestamp
        for target in (latest_dir, daily_run_dir):
            if target.exists():
                shutil.rmtree(target)
            target.parent.mkdir(parents=True, exist_ok=True)
            shutil.copytree(latest_backup, target)
        _write_repository_backup_index(data_dir)
        _run_git(["git", "add", "-A", "server-data"], cwd=repo_dir, token=token)
        status = _run_git(["git", "status", "--porcelain"], cwd=repo_dir, token=token)
        if not status.stdout.strip():
            commit = _run_git(["git", "rev-parse", "HEAD"], cwd=repo_dir, token=token).stdout.strip()
            return GitBackupResult(status="unchanged", commit=commit, message="GitHub 分支已是最新", **base)

        _run_git(["git", "config", "user.email", "event-schedule-backup@local"], cwd=repo_dir, token=token)
        _run_git(["git", "config", "user.name", "event-schedule-backup"], cwd=repo_dir, token=token)
        _run_git(["git", "commit", "-m", "Backup event schedule data"], cwd=repo_dir, token=token)
        commit = _run_git(["git", "rev-parse", "HEAD"], cwd=repo_dir, token=token).stdout.strip()
        _run_git(["git", "push", "origin", branch], cwd=repo_dir, token=token)
        return GitBackupResult(status="pushed", commit=commit, message="已推送到 GitHub 备份分支", **base)
    except Exception as exc:
        message = _redact_secret(str(exc), token)
        logger.exception("Git backup push failed: %s", message)
        return GitBackupResult(status="failed", message=message, **base)
    finally:
        if repo_dir.exists():
            _run_git(["git", "remote", "set-url", "origin", repo], cwd=repo_dir, token=token, check=False)


def _repo_with_token(repo: str, token: str) -> str:
    if not repo.startswith("https://") or "@" in repo.removeprefix("https://").split("/", 1)[0]:
        return repo
    return "https://x-access-token:" + quote(token, safe="") + "@" + repo.removeprefix("https://")


def _run_git(
    args: list[str],
    *,
    cwd: Path | None = None,
    token: str = "",
    check: bool = True,
) -> subprocess.CompletedProcess[str]:
    command = args
    if cwd and args and args[0] == "git":
        command = ["git", "-c", "safe.directory=*", *args[1:]]
    result = subprocess.run(command, cwd=cwd, capture_output=True, text=True, check=False)
    if check and result.returncode != 0:
        command_label = " ".join(_redact_secret(part, token) for part in command[:2])
        output = (result.stderr or result.stdout or "").strip()
        detail = _redact_secret(output, token) if output else f"{command_label} exited with code {result.returncode}"
        raise RuntimeError(detail)
    return result


def _redact_secret(value: str, token: str) -> str:
    if not token:
        return value
    redacted = value.replace(token, "***")
    return redacted.replace(quote(token, safe=""), "***")
