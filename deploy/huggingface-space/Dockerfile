FROM python:3.13-slim

ENV PYTHONDONTWRITEBYTECODE=1
ENV PYTHONUNBUFFERED=1
ENV DATABASE_URL=sqlite:////tmp/event_schedule.db
ENV PERSISTENT_DATABASE_PATH=/data/event_schedule.db
ENV UPLOAD_DIR=/data/uploads
ENV BUTLER_FILE_DIR=/data/butler-files
ENV CORS_ALLOWED_ORIGINS=https://yulongcao1616-event-schedule-api.hf.space,http://localhost,http://localhost:5173,https://localhost,http://127.0.0.1,http://127.0.0.1:5173,capacitor://localhost,ionic://localhost
ENV CORS_ALLOW_ORIGIN_REGEX=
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
ENV APP_UPDATE_VERSION=0.0.46
ENV APP_UPDATE_VERSION_CODE=53
ENV APP_UPDATE_APK_URL=https://yulongcao1616-event-schedule-api.hf.space/app/apk
ENV APP_UPDATE_NOTES="事件管家 0.0.46：彻底移除宽泛 CORS 正则，只允许白名单来源访问接口，继续保留登录会话过期、密码强度、管理员限流和安全响应头加固。"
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
