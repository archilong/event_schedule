# 事件管家

事件管家是一个 AI 优先的事项、日程、富文本笔记与个人知识库应用。它可以把通知文本、文档、截图和语音输入转成结构化事项，也支持在网页端、Android 端和运营管理后台中统一管理。

## 网页端访问

生产部署时，FastAPI 服务会同时托管网页端应用。用户打开服务器根网址即可直接使用：

```text
https://your-domain.example/
```

网页端和 Android App 使用同一套后端 API、账号、事件、标签和模型配置。生产构建未显式设置 `VITE_API_BASE` 时，网页端会默认请求当前域名下的 API，适合前后端同域部署。

管理后台仍然位于：

```text
https://your-domain.example/admin
```

## 下载最新版

Android 最新调试版 APK 会发布在 GitHub Releases：

```text
https://github.com/archilong/event_schedule/releases
```

当前发布包：

- `event-schedule-1.2-new-icon-debug.apk`
- SHA256：`CB6E67F919759C17383F2D710DCD31E59043C4D6F4785D193B32695039CD2394`

## 功能特性

- 文本收集箱：粘贴通知内容后，通过大模型或本地规则抽取事项草稿。
- 文档解析：支持从 PDF、DOCX、XLSX、TXT、MD、CSV 中抽取文本并进入 AI 解析。
- 语音输入：上传或录制音频后，使用内置离线 Vosk 中文模型转写，再生成事项来源内容。
- 图片来源：上传的图片保留在云端，不参与每日原文清理；App 会把已查看过的图片写入本地缓存，减少重复从云端拉取。
- 事项管理：按紧急程度展示，支持筛选、编辑、完成、归档和删除。
- 时间轴视图：以紧凑的时间线方式展示通知时间、开始时间和截止时间。
- 标签与模型配置：支持用户标签、模型配置和 OpenAI 兼容接口设置。
- AI 用量与积分：所有模型调用都会记录输入、输出、缓存命中与调用轮次；每个账户每月默认 1000 积分，对应 1000 万 token，输入输出合并计算，用完自动停止 AI 调用。
- 上下文降本：事件管家按问题筛选上下文，页面助手按需分段读取笔记并压缩工具返回，知识库提炼延迟合并并复用未变化的索引与向量。
- 生日记录：在笔记模块中记录朋友的阳历或农历生日，支持闰月、备注和生日提醒；未指定时间时默认当天上午 10:00 提醒，日历用蓝点标记并在当天事件列表优先展示。
- 本地优先与多端同步：App 端事件、笔记、生日、标签、偏好和模型配置先写入本机 IndexedDB，再在后台按顺序同步到云端；重新登录或恢复网络时会校验本地与云端数据，发现差异后必须选择上传本地或下载云端。
- 统一弹窗与更新提示：删除、输入、冲突处理、权限提示和更新提示统一使用应用内底部弹窗；Android 端打开应用时检查新版本，可立即更新，也可取消后到设置中手动更新。
- 本地缓存：笔记正文、生日记录、知识库概览与最近检索结果按账户保存在 IndexedDB，断网时可直接查看，并可使用已缓存笔记进行本地知识库检索。
- 页面临时 AI：支持按页面独立执行任务、后台运行和图片/拍照识别；图片可由视觉模型直接读取或通过 OCR 解析，并可用于创建生日等当前页面操作。
- Android 支持：基于 Capacitor Android，包含本地通知和原生音频能力。
- 运营管理后台：支持用户管理、密码重置、用户事项创建、数据总览和异地备份。
- 异地备份：每天自动将数据备份到私有 GitHub 备份仓库，并在备份成功后只清理云端当天产生的录音原文和草稿文本原文。

## 技术栈

- 前端：React、TypeScript、Vite、lucide-react
- 移动端：Capacitor Android
- 后端：FastAPI、SQLModel、SQLite
- AI：DeepSeek 或其他 OpenAI 兼容 Chat Completions 服务
- 语音识别：Vosk 离线中文语音识别
- 部署：Docker 化 FastAPI 后端，当前支持部署到 Hugging Face Spaces

## 本地开发

安装依赖：

```powershell
python -m pip install -r backend/requirements.txt
npm install
```

创建后端环境变量文件：

```powershell
Copy-Item backend/.env.example backend/.env
```

常用后端环境变量：

```env
DEEPSEEK_API_KEY=your_deepseek_key
ADMIN_USERNAME=admin
ADMIN_PASSWORD=change_this_password
BACKUP_GIT_REPO=https://github.com/archilong/event_schedule_basement.git
BACKUP_GIT_BRANCH=data-backup
BACKUP_GIT_TOKEN=github_token_with_repo_write_access
AI_MONTHLY_POINTS=1000
AI_TOKENS_PER_POINT=10000
```

启动后端：

```powershell
cd backend
python -m uvicorn app.main:app --reload --host 127.0.0.1 --port 8000
```

启动前端：

```powershell
npm run dev
```

访问本地应用：

```text
http://127.0.0.1:5173
```

## 运营管理后台

后端会在以下路径提供运营管理后台：

```text
/admin
```

后台包含三个主要页面：

- 数据总览：查看用户总数、事项总数、活跃度、待处理和逾期数据。
- 用户管理：新增用户、删除用户、重置用户密码、查看和创建用户事项，并支持批量选择和排序。
- 数据备份：手动触发异地备份，并查看 GitHub 推送状态和备份后清理结果。

管理员账号由环境变量控制。云端部署时，请把 `ADMIN_PASSWORD` 放在平台 Secret 中，不要提交到代码仓库。

## 备份策略

备份数据会写入配置的 GitHub 备份仓库和分支下的 `server-data/` 目录。当前默认备份目标为：

```text
https://github.com/archilong/event_schedule_basement.git
branch: data-backup
directory: server-data/
```

后端调度器每天自动执行一次备份。运营后台中的手动备份按钮仍然可以按需立即触发。

GitHub 推送成功后，云端服务器会清理当天产生的原始输入数据：

- 删除当天上传的录音文件。
- 清空当天音频来源中的转写文本、原始内容和文件路径。
- 清空当天粘贴文本来源中的原始文本。
- 清空当天文本或音频来源关联事项中的原文引用。
- 清空当天文本或音频抽取任务中的原始模型输出。

图片来源数据不会在每日清理中删除。上传图片会继续保留在云端，App 端会把已查看图片写入本地缓存，用户再次查看同一事件图片时优先读取本地缓存。

如果 GitHub 推送失败，清理会被跳过，避免在异地备份成功前丢失源数据。

## Android

构建并同步 Android Web 资源：

```powershell
npm run android:sync
```

打开 Android Studio：

```powershell
npm run android:open
```

构建调试 APK：

```powershell
npm run android:apk
```

## 部署

构建网页端：

```powershell
npm run build
```

构建结果会输出到：

```text
dist/
```

后端部署包会把 `dist/` 复制到 `backend/app/web_static/`，因此同一个 FastAPI 服务可以同时提供网页端、API 和管理后台。

生成 Hugging Face Space 部署包：

```powershell
.\scripts\prepare-hf-space.ps1
```

生成结果会输出到：

```text
output/huggingface-space
```

将后端部署包推送到配置好的 Space 或服务器。生产环境至少需要配置以下 Secret：

- `ADMIN_PASSWORD`
- `DEEPSEEK_API_KEY` 或其他模型服务 API Key
- `BACKUP_GIT_TOKEN`

## 验证

前端生产构建：

```powershell
npm run build
```

后端导入检查：

```powershell
cd backend
python -c "from app.main import app; print(app.title)"
```

健康检查：

```text
/health
```
