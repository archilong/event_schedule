FROM python:3.13-slim

ENV PYTHONDONTWRITEBYTECODE=1
ENV PYTHONUNBUFFERED=1
ENV DATABASE_URL=sqlite:////data/event_schedule.db
ENV UPLOAD_DIR=/data/uploads
ENV CORS_ALLOWED_ORIGINS=http://localhost,http://localhost:5173,http://127.0.0.1,http://127.0.0.1:5173,capacitor://localhost,ionic://localhost
ENV CORS_ALLOW_ORIGIN_REGEX=https?://.*
ENV DEFAULT_PROVIDER=deepseek
ENV DEEPSEEK_BASE_URL=https://api.deepseek.com
ENV DEEPSEEK_MODEL=deepseek-chat
ENV KIMI_BASE_URL=https://api.moonshot.ai/v1
ENV KIMI_MODEL=kimi-k2.6
ENV APP_TIMEZONE=Asia/Shanghai
ENV BACKUP_ENABLED=true
ENV BACKUP_DIR=/data/backups
ENV BACKUP_INTERVAL_HOURS=24
ENV BACKUP_GIT_REPO=https://github.com/archilong/event_schedule.git
ENV BACKUP_GIT_BRANCH=data-backup

WORKDIR /app

COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt

COPY app ./app

RUN mkdir -p /data/uploads

EXPOSE 7860

CMD ["sh", "-c", "python -m uvicorn app.main:app --host 0.0.0.0 --port ${PORT:-7860}"]
