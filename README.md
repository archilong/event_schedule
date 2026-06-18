# 事件计划 MVP

AI 优先的事件日期管理工具。当前 MVP 包含：

- AI 收集箱：粘贴通知文本，调用 DeepSeek/OpenAI-compatible API 抽取事件草稿。
- 本地 fallback：未配置 API Key 时使用本地规则识别常见中文日期。
- 事件总览：按紧急程度展示、筛选、编辑、完成、删除。
- 日历时间轴：以甘特式横条展示通知下发时间到截止时间。
- 标签管理：默认「生活」「学习」「工作」「家务」，支持父子标签。
- 模型设置：内置 DeepSeek Provider，Base URL 为 `https://api.deepseek.com`。
- 文档解析：支持 PDF、DOCX、XLSX、TXT、MD、CSV 的文本抽取后进入 AI 解析。

## 技术栈

- 前端：React + TypeScript + Vite + lucide-react
- 后端：FastAPI + SQLModel + SQLite
- AI：DeepSeek API，兼容 OpenAI Chat Completions

## 启动

安装依赖：

```powershell
python -m pip install -r backend/requirements.txt
npm install
```

复制环境变量：

```powershell
Copy-Item backend/.env.example backend/.env
```

可选：在 `backend/.env` 中填写：

```env
DEEPSEEK_API_KEY=你的 DeepSeek API Key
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

访问：

```text
http://127.0.0.1:5173
```

## DeepSeek 配置

后端默认创建一个 DeepSeek 模型配置：

- Provider：`deepseek`
- Base URL：`https://api.deepseek.com`
- Model ID：`deepseek-chat`
- JSON Output：开启

也可以在应用的「模型设置」页面粘贴 API Key。

## 验证

生产构建：

```powershell
npm run build
```

后端导入检查：

```powershell
cd backend
python -c "from app.main import app; print(app.title)"
```
