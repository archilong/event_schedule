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
    sqlite_busy_timeout_seconds: int = 15
    sqlite_snapshot_interval_seconds: float = 30.0
    login_rate_limit_per_minute: int = 20
    login_user_rate_limit_per_minute: int = 10
    register_rate_limit_per_minute: int = 5
    ai_rate_limit_per_minute: int = 30
    page_assistant_max_concurrency: int = 4
    page_assistant_max_queue: int = 8
    asr_model_path: str = "models/vosk-model-small-cn-0.22"
    admin_username: str = "admin"
    admin_password: str = ""
    knowledge_embedding_model: str = ""
    knowledge_chunk_size: int = 520
    knowledge_chunk_overlap: int = 80
    ai_monthly_points: int = 1000
    ai_tokens_per_point: int = 10_000
    ai_usage_retention_days: int = 90
    ai_quota_reservation_seconds: int = 600
    app_update_version: str = "0.0.16"
    app_update_version_code: int = 23
    app_update_apk_url: str = ""
    app_update_notes: str = "事件管家 0.0.16：优化后端性能与并发能力：降低 SQLite 快照写盘频率并避免阻塞写请求；数据库与检索任务移出事件循环；新增登录、AI 接口限流与页面助手并发/排队上限；上传改为流式写盘，知识库检索与笔记列表按需查询。"
    app_update_required: bool = False

    model_config = SettingsConfigDict(env_file=".env", env_file_encoding="utf-8")


@lru_cache
def get_settings() -> Settings:
    return Settings()
