# 公网部署说明

## Hugging Face Spaces 部署

截图里的页面可以用于部署本项目后端。创建 Space 时请这样填：

- Space name：`event-schedule-api`，或任何你喜欢的英文小写名称。
- Short description：`FastAPI backend for Event Schedule`。
- License：可以先留空。
- Select the Space SDK：选择 `Docker`，不要选择 `Gradio`。
- Hardware：`CPU basic` 即可。
- Visibility：建议开发测试先选 `Private`；如果免费账号不允许 Private，就选 `Public`。

创建完成后，在本机生成一个最小上传包：

```powershell
.\scripts\prepare-hf-space.ps1
```

上传包位置：

```text
output/huggingface-space
```

把这个文件夹里的全部内容上传到 Hugging Face Space 仓库，或用 Git 推送到 Space。Space 构建完成后，网页端和后端 API 共用同一个公网地址，通常是：

```text
https://你的用户名-event-schedule-api.hf.space
```

直接打开这个地址即可使用网页端应用。网页端和 Android App 使用同一套账号、事件、标签和模型配置。

验证：

```powershell
.\scripts\verify-public-api.ps1 -ApiBase https://你的用户名-event-schedule-api.hf.space
```

后台管理入口：

```text
https://你的用户名-event-schedule-api.hf.space/admin
```

管理员账号来自环境变量 `ADMIN_USERNAME` / `ADMIN_PASSWORD`。本次自动创建的默认管理员账号是 `admin`，密码见交付说明。

让本地网页构建和 Android 都连接这个后端：

```powershell
.\scripts\set-public-api.ps1 -ApiBase https://你的用户名-event-schedule-api.hf.space -BuildWeb -BuildAndroidWeb
```

注意：Hugging Face Spaces 默认磁盘是临时的，Space 重启后 SQLite 数据可能丢失。需要长期保存事件数据时，请在 Space Settings 里挂载 Storage Bucket 到 `/data`，或后续改接外部数据库。

## 1. 准备服务器

需要一台可 SSH 登录的 Linux 公网服务器，推荐 Ubuntu/Debian。服务器需要：

- 开放 TCP `8000` 端口，或后续用 Nginx/HTTPS 反代。
- 已安装 `python3` 和 `python3-venv`。
- 当前 SSH 用户是 `root`，或可以执行 `sudo`。

## 2. 部署后端

```powershell
.\scripts\deploy-backend-vps.ps1 -SshTarget root@YOUR_SERVER_IP
```

如果要允许网页生产域名访问，把域名追加到 CORS：

```powershell
.\scripts\deploy-backend-vps.ps1 `
  -SshTarget root@YOUR_SERVER_IP `
  -CorsOrigins "https://your-web-domain.com,capacitor://localhost,ionic://localhost"
```

脚本会先构建网页端，再把后端和 `dist/` 一起安装到 `/opt/event-schedule`，创建 systemd 服务 `event-schedule-backend`，并使用 SQLite 文件 `/opt/event-schedule/data/event_schedule.db`。

## 3. 配置 Android 连接公网后端

```powershell
.\scripts\set-public-api.ps1 -ApiBase http://YOUR_SERVER_IP:8000 -BuildWeb -BuildAndroidWeb
```

如果网页端和后端同域部署，可以只运行部署脚本；生产网页端默认使用当前域名访问 API，不需要单独配置 `VITE_API_BASE`。

生成 Android debug APK：

```powershell
.\scripts\set-public-api.ps1 -ApiBase http://YOUR_SERVER_IP:8000 -BuildAndroidApk
```

APK 输出位置：

```text
android/app/build/outputs/apk/debug/app-debug.apk
```

## 4. 验证

```powershell
Invoke-RestMethod http://YOUR_SERVER_IP:8000/health
```

返回应为：

```json
{"status":"ok"}
```

然后打开网页或安装 Android 包，注册一个新账号，确认事件、标签、模型设置都能正常加载。

也可以运行完整 API 验证，它会检查健康状态、注册、登录和默认标签读取：

```powershell
.\scripts\verify-public-api.ps1 -ApiBase http://YOUR_SERVER_IP:8000
```
