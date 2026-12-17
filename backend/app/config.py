from functools import lru_cache

from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    database_url: str = "sqlite:///./event_schedule.db"
    persistent_database_path: str = ""
    upload_dir: str = "uploads"
    butler_file_dir: str = "butler_files"
    cors_allowed_origins: str = (
        "http://localhost:5173,"
        "http://127.0.0.1:5173,"
        "http://localhost,"
        "http://127.0.0.1,"
        "capacitor://localhost,"
        "ionic://localhost"
    )
    cors_allow_origin_regex: str = r"https?://(localhost|127\.0\.0\.1)(:\d+)?"
    default_provider: str = "deepseek"
    deepseek_api_key: str = ""
    deepseek_base_url: str = "https://api.deepseek.com"
    deepseek_model: str = "deepseek-v4-flash"
    free_deepseek_api_key: str = ""
    free_deepseek_base_url: str = "https://api.deepseek.com"
    free_deepseek_model: str = "deepseek-v4-flash"
    free_deepseek_name: str = "限时免费模型"
    kimi_api_key: str = ""
    kimi_base_url: str = "https://api.moonshot.cn/v1"
    kimi_model: str = "kimi-k2.6"
    app_timezone: str = "Asia/Shanghai"
    backup_enabled: bool = True
    backup_dir: str = "data_backups"
    backup_interval_hours: int = 24
    backup_git_repo: str = "https://github.com/archilong/event_schedule_basement.git"
    backup_git_branch: str = "data-backup"
    backup_git_token: str = ""
    backup_git_work_dir: str = ""
    sqlite_busy_timeout_seconds: int = 5
    sqlite_snapshot_interval_seconds: float = 1.0
    asr_model_path: str = "models/vosk-model-small-cn-0.22"
    admin_username: str = "admin"
    admin_password: str = ""
    knowledge_embedding_model: str = ""
    knowledge_chunk_size: int = 520
    knowledge_chunk_overlap: int = 80
    app_update_version: str = "0.0.11"
    app_update_version_code: int = 18
    app_update_apk_url: str = ""
    app_update_notes: str = "事件管家 0.0.11：悬浮 AI 改为页面级临时任务，不保留历史会话；底部非模态任务窗实时显示修改结果；事件管家页不再显示悬浮助手；按当前页面限制 AI 操作并增加执行约束。"
    app_update_required: bool = False

    model_config = SettingsConfigDict(env_file=".env", env_file_encoding="utf-8")


@lru_cache
def get_settings() -> Settings:
    return Settings()
