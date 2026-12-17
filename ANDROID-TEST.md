# Android 测试包说明

## APK 位置

Debug 安装包：

```text
android/app/build/outputs/apk/debug/app-debug.apk
```

该包为 debug 签名，适合直接传到安卓手机安装测试。

## 手机访问后端

Android 测试包会在构建时读取 `.env.android` 里的 API 地址。部署到公网后，应填写公网后端地址：

```text
VITE_API_BASE=http://YOUR_SERVER_IP:8000
```

## 构建环境

Capacitor 8 的 Android 模块使用 Java 21 编译，请先安装 JDK 21，并让 `JAVA_HOME` 指向该版本；使用 JDK 17 会出现“无效的源发行版：21”。

修改后重新打包：

```powershell
npm run android:apk
```

如果只是本地局域网开发测试，可以让手机和电脑连接同一个局域网，并在电脑上用局域网监听方式启动后端：

```powershell
cd backend
python -m uvicorn app.main:app --host 0.0.0.0 --port 8000
```

然后把 `.env.android` 中的 `VITE_API_BASE` 临时改成电脑的局域网地址，例如：

```text
VITE_API_BASE=http://192.168.137.1:8000
```

## 安装方式

可以直接把 APK 文件传到手机安装，也可以使用 adb：

```powershell
%LOCALAPPDATA%\Android\Sdk\platform-tools\adb.exe install -r android\app\build\outputs\apk\debug\app-debug.apk
```

首次安装 debug 包时，手机可能需要允许“安装未知来源应用”。
