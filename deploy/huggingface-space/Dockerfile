FROM python:3.13-slim

ENV PYTHONDONTWRITEBYTECODE=1
ENV PYTHONUNBUFFERED=1
ENV DATABASE_URL=sqlite:////tmp/event_schedule.db
ENV PERSISTENT_DATABASE_PATH=/data/event_schedule.db
ENV UPLOAD_DIR=/data/uploads
ENV BUTLER_FILE_DIR=/data/butler-files
ENV DEFAULT_PROVIDER=deepseek
ENV DEEPSEEK_BASE_URL=https://api.deepseek.com
ENV DEEPSEEK_MODEL=deepseek-v4-flash
ENV FREE_DEEPSEEK_MODEL=deepseek-v4-flash
ENV KIMI_BASE_URL=https://api.moonshot.cn/v1
ENV KIMI_MODEL=kimi-k2.6
ENV APP_TIMEZONE=Asia/Shanghai
ENV ADMIN_USERNAME=admin
ENV BACKUP_ENABLED=true
ENV BACKUP_DIR=/data/backups
ENV BACKUP_INTERVAL_HOURS=24
ENV BACKUP_GIT_REPO=https://github.com/archilong/event_schedule_basement.git
ENV BACKUP_GIT_BRANCH=data-backup
ENV BACKUP_GIT_WORK_DIR=/tmp/event-schedule-backup-git
ENV ASR_MODEL_PATH=/app/models/vosk-model-small-cn-0.22
ENV APP_UPDATE_VERSION=0.0.61
ENV APP_UPDATE_VERSION_CODE=68
ENV APP_UPDATE_APK_URL=https://yulongcao1616-event-schedule-api.hf.space/app/apk
ENV APP_UPDATE_NOTES="事件管家 0.0.61：精简事件流程移除开始时间并补全地点编辑；修复事件提醒默认过期与全屏闹钟缺少稍后5分钟；打通离线完成/删除与撤销回收站；增强事件管家修改/完成事件与查询生日节日能力；优化笔记自动保存、手环联动反馈与双端智能合并。"
ENV APP_UPDATE_REQUIRED=false
ENV SQLITE_BUSY_TIMEOUT_SECONDS=15
ENV SQLITE_SNAPSHOT_INTERVAL_SECONDS=30
ENV AUTH_SESSION_TTL_DAYS=30
ENV ADMIN_SESSION_TTL_DAYS=7
ENV ADMIN_LOGIN_RATE_LIMIT_PER_MINUTE=5
ENV PASSWORD_MIN_LENGTH=8
ENV WEB_CONCURRENCY=1

WORKDIR /app

RUN apt-get update \
    && apt-get install -y --no-install-recommends curl ffmpeg git unzip tesseract-ocr tesseract-ocr-chi-sim \
    && rm -rf /var/lib/apt/lists/*

COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt

COPY app ./app

RUN mkdir -p /data/uploads /data/butler-files /app/models \
    && curl -L https://alphacephei.com/vosk/models/vosk-model-small-cn-0.22.zip -o /tmp/vosk-cn.zip \
    && unzip -q /tmp/vosk-cn.zip -d /app/models \
    && rm /tmp/vosk-cn.zip

EXPOSE 7860

CMD ["sh", "-c", "python -m uvicorn app.main:app --host 0.0.0.0 --port ${PORT:-7860} --workers ${WEB_CONCURRENCY:-4}"]





