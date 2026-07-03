param(
  [Parameter(Mandatory = $true)]
  [string]$SshTarget,

  [string]$AppDir = "/opt/event-schedule",
  [string]$ApiBase,
  [string]$CorsOrigins = "http://localhost:5173,http://127.0.0.1:5173,capacitor://localhost,ionic://localhost",
  [string]$DeepSeekApiKey = "",
  [string]$AdminPassword = "",
  [switch]$SkipFirewall
)

$ErrorActionPreference = "Stop"

$repoRoot = Resolve-Path (Join-Path $PSScriptRoot "..")
$tempRoot = Join-Path ([System.IO.Path]::GetTempPath()) ("event-schedule-deploy-" + [System.Guid]::NewGuid().ToString("N"))
$bundleRoot = Join-Path $tempRoot "bundle"
$archive = Join-Path $tempRoot "event-schedule-backend.tar.gz"

New-Item -ItemType Directory -Path $bundleRoot | Out-Null
New-Item -ItemType Directory -Path (Join-Path $bundleRoot "backend") | Out-Null
New-Item -ItemType Directory -Path (Join-Path $bundleRoot "deploy") | Out-Null

npm run build

Copy-Item -Recurse -Path (Join-Path $repoRoot "backend\app") -Destination (Join-Path $bundleRoot "backend\app")
Copy-Item -Path (Join-Path $repoRoot "backend\requirements.txt") -Destination (Join-Path $bundleRoot "backend\requirements.txt")
Copy-Item -Recurse -Path (Join-Path $repoRoot "dist") -Destination (Join-Path $bundleRoot "backend\app\web_static")
if (-not $ApiBase) {
  $ApiBase = "http://$($SshTarget.Split('@')[-1]):8000"
}

$ApiBase = $ApiBase.TrimEnd("/")
if (-not $AdminPassword) {
  $randomBytes = New-Object byte[] 24
  [System.Security.Cryptography.RandomNumberGenerator]::Fill($randomBytes)
  $AdminPassword = "ES-admin-" + [Convert]::ToBase64String($randomBytes).TrimEnd("=").Replace("+", "-").Replace("/", "_")
}

$envText = @"
DATABASE_URL=sqlite:///$AppDir/data/event_schedule.db
UPLOAD_DIR=$AppDir/uploads
CORS_ALLOWED_ORIGINS=$CorsOrigins
CORS_ALLOW_ORIGIN_REGEX=
DEFAULT_PROVIDER=deepseek
DEEPSEEK_API_KEY=$DeepSeekApiKey
DEEPSEEK_BASE_URL=https://api.deepseek.com
DEEPSEEK_MODEL=deepseek-chat
APP_TIMEZONE=Asia/Shanghai
ADMIN_USERNAME=admin
ADMIN_PASSWORD=$AdminPassword
"@

Set-Content -Path (Join-Path $bundleRoot "deploy\backend.env") -Value $envText -Encoding UTF8

$serviceText = @"
[Unit]
Description=Event Schedule FastAPI backend
After=network.target

[Service]
Type=simple
WorkingDirectory=$AppDir/backend
EnvironmentFile=$AppDir/backend.env
Environment=WEB_CONCURRENCY=4
ExecStart=$AppDir/backend/.venv/bin/python -m uvicorn app.main:app --host 0.0.0.0 --port 8000 --workers `${WEB_CONCURRENCY}
Restart=always
RestartSec=5

[Install]
WantedBy=multi-user.target
"@

Set-Content -Path (Join-Path $bundleRoot "deploy\event-schedule-backend.service") -Value $serviceText -Encoding UTF8

Push-Location $bundleRoot
try {
  tar -czf $archive .
}
finally {
  Pop-Location
}

Write-Host "Uploading backend bundle to $SshTarget ..."
ssh $SshTarget "rm -rf /tmp/event-schedule-deploy && mkdir -p /tmp/event-schedule-deploy"
scp $archive "${SshTarget}:/tmp/event-schedule-deploy/event-schedule-backend.tar.gz"

$openFirewall = if ($SkipFirewall) { "0" } else { "1" }
$remoteScript = @"
set -e
APP_DIR="$AppDir"
TMP_DIR="/tmp/event-schedule-deploy"
OPEN_FIREWALL="$openFirewall"

mkdir -p "`$APP_DIR/backend" "`$APP_DIR/data" "`$APP_DIR/uploads"
tar -xzf "`$TMP_DIR/event-schedule-backend.tar.gz" -C "`$TMP_DIR"
rm -rf "`$APP_DIR/backend/app"
cp -R "`$TMP_DIR/backend/app" "`$APP_DIR/backend/"
cp "`$TMP_DIR/backend/requirements.txt" "`$APP_DIR/backend/requirements.txt"
cp "`$TMP_DIR/deploy/backend.env" "`$APP_DIR/backend.env"

if ! command -v python3 >/dev/null 2>&1; then
  echo "python3 is required on the server." >&2
  exit 20
fi

python3 -m venv "`$APP_DIR/backend/.venv"
"`$APP_DIR/backend/.venv/bin/python" -m pip install --upgrade pip
"`$APP_DIR/backend/.venv/bin/pip" install -r "`$APP_DIR/backend/requirements.txt"

if [ "`$(id -u)" -eq 0 ]; then
  SUDO=""
elif command -v sudo >/dev/null 2>&1; then
  SUDO="sudo"
else
  echo "root or sudo permission is required to install the systemd service." >&2
  exit 21
fi

`$SUDO cp "`$TMP_DIR/deploy/event-schedule-backend.service" /etc/systemd/system/event-schedule-backend.service
`$SUDO systemctl daemon-reload
`$SUDO systemctl enable event-schedule-backend
`$SUDO systemctl restart event-schedule-backend
`$SUDO systemctl --no-pager --full status event-schedule-backend

if [ "`$OPEN_FIREWALL" = "1" ] && command -v ufw >/dev/null 2>&1; then
  `$SUDO ufw allow 8000/tcp >/dev/null || true
fi

for i in 1 2 3 4 5; do
  if command -v curl >/dev/null 2>&1 && curl -fsS http://127.0.0.1:8000/health; then
    exit 0
  fi
  sleep 2
done

echo "Backend service started, but local health check did not return ok." >&2
exit 22
"@

Write-Host "Installing and starting backend on $SshTarget ..."
$remoteScript | ssh $SshTarget "cat > /tmp/event-schedule-deploy/install.sh && bash /tmp/event-schedule-deploy/install.sh"

Write-Host "Backend target API: $ApiBase"
Write-Host "Health check: $ApiBase/health"
Write-Host "Admin URL: $ApiBase/admin"
Write-Host "Admin username: admin"
Write-Host "Admin password: $AdminPassword"

Remove-Item -Recurse -Force -LiteralPath $tempRoot
