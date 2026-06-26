# Event Schedule

AI-first event and deadline management app. It turns pasted notices, documents,
screenshots, and voice input into structured events, then lets users manage them
from a web app, Android app, and an operations admin console.

## Features

- Text inbox: paste notices and extract event drafts with an LLM or local rules.
- Document parsing: extract text from PDF, DOCX, XLSX, TXT, MD, and CSV files.
- Voice input: upload or record audio, transcribe it with the bundled offline Vosk
  model, and use the transcript as event source material.
- Event management: sort by urgency, filter by status, edit, complete, archive,
  or delete events.
- Timeline view: display notice time, start time, and deadline in a compact
  schedule layout.
- Tags and model profiles: manage user tags and OpenAI-compatible model settings.
- Android support: Capacitor Android project with local notifications and native
  audio integration.
- Operations admin console: manage users, reset passwords, create user events,
  inspect aggregate activity, and trigger offsite backups.
- Offsite backup: daily Git-based backup to a private backup repository, with
  post-backup cleanup of same-day raw audio and raw text input on the cloud host.

## Tech Stack

- Frontend: React, TypeScript, Vite, lucide-react
- Mobile: Capacitor Android
- Backend: FastAPI, SQLModel, SQLite
- AI: DeepSeek or any OpenAI-compatible chat completions provider
- ASR: Vosk offline Chinese speech recognition
- Deployment: Docker-ready FastAPI backend, currently prepared for Hugging Face
  Spaces

## Local Development

Install dependencies:

```powershell
python -m pip install -r backend/requirements.txt
npm install
```

Create backend environment file:

```powershell
Copy-Item backend/.env.example backend/.env
```

Common backend variables:

```env
DEEPSEEK_API_KEY=your_deepseek_key
ADMIN_USERNAME=admin
ADMIN_PASSWORD=change_this_password
BACKUP_GIT_REPO=https://github.com/archilong/event_schedule_basement.git
BACKUP_GIT_BRANCH=data-backup
BACKUP_GIT_TOKEN=github_token_with_repo_write_access
```

Start the backend:

```powershell
cd backend
python -m uvicorn app.main:app --reload --host 127.0.0.1 --port 8000
```

Start the frontend:

```powershell
npm run dev
```

Open:

```text
http://127.0.0.1:5173
```

## Admin Console

The backend serves the admin console at:

```text
/admin
```

The admin console provides three sections:

- Data overview: total users, events, activity, pending and overdue counts.
- User management: create users, delete users, reset passwords, view and create
  user events, batch-select users, and sort the user list.
- Data backup: trigger offsite backup and view GitHub push and cleanup status.

Admin credentials are controlled by environment variables. In cloud deployment,
store `ADMIN_PASSWORD` as a secret instead of committing it.

## Backup Behavior

Backups are written under `server-data/` in the configured backup repository and
branch. The current default target is:

```text
https://github.com/archilong/event_schedule_basement.git
branch: data-backup
directory: server-data/
```

The backend scheduler runs once per day. Manual backups from the admin console
can still be triggered on demand.

After a successful GitHub backup push, the cloud server cleans up same-day raw
inputs:

- Deletes same-day uploaded audio files from the upload directory.
- Clears same-day audio source transcript, raw content, and file path.
- Clears same-day pasted text source content.
- Clears same-day event source quotes linked to text or audio sources.
- Clears same-day extraction raw output.

If the GitHub push fails, cleanup is skipped so source data is not lost before a
successful offsite copy exists.

## Android

Build and sync the Android web assets:

```powershell
npm run android:sync
```

Open Android Studio:

```powershell
npm run android:open
```

Build a debug APK:

```powershell
npm run android:apk
```

## Deployment

Prepare the Hugging Face Space bundle:

```powershell
.\scripts\prepare-hf-space.ps1
```

The generated bundle is written to:

```text
output/huggingface-space
```

Deploy the backend bundle to the configured Space or server. Required production
secrets include:

- `ADMIN_PASSWORD`
- `DEEPSEEK_API_KEY` or provider-specific API key
- `BACKUP_GIT_TOKEN`

## Verification

Frontend production build:

```powershell
npm run build
```

Backend import check:

```powershell
cd backend
python -c "from app.main import app; print(app.title)"
```

Health check:

```text
/health
```
