from functools import lru_cache

from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    database_url: str = "sqlite:///./event_schedule.db"
    persistent_database_path: str = ""
    upload_dir: str = "uploads"
    butler_file_dir: str = "butler_files"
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
    admin_login_rate_limit_per_minute: int = 5
    auth_session_ttl_days: int = 30
    admin_session_ttl_days: int = 7
    password_min_length: int = 8
    password_max_length: int = 256
    ai_rate_limit_per_minute: int = 30
    page_assistant_max_concurrency: int = 4
    page_assistant_max_queue: int = 8
    asr_model_path: str = "models/vosk-model-small-cn-0.22"
    admin_username: str = "admin"
    admin_password: str = ""
    cors_allowed_origins: str = ""
    knowledge_embedding_model: str = ""
    knowledge_chunk_size: int = 520
    knowledge_chunk_overlap: int = 80
    ai_monthly_points: int = 1000
    ai_tokens_per_point: int = 10_000
    ai_usage_retention_days: int = 90
    ai_quota_reservation_seconds: int = 600
    app_update_version: str = "0.0.74"
    app_update_version_code: int = 81
    app_update_apk_url: str = ""
    app_update_notes: str = "事件管家 0.0.74：精简祝福贺卡在文案与复制（移除换肤、图片导出与多余标签，定制参数不再自动扣积分）；事件详情改为只读摘要加一键编辑；事件总览移除堆叠切换并收纳筛选；日历筛选收进弹层；记录保存即返回卡片列表且编辑不再自动同步；左滑与设置入口精简。"
    app_update_required: bool = False

    model_config = SettingsConfigDict(env_file=".env", env_file_encoding="utf-8")


@lru_cache
def get_settings() -> Settings:
    return Settings()






