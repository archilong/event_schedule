param(
  [string]$OutputDir = "output\huggingface-space"
)

$ErrorActionPreference = "Stop"

$repoRoot = Resolve-Path (Join-Path $PSScriptRoot "..")
$target = Join-Path $repoRoot $OutputDir
$template = Join-Path $repoRoot "deploy\huggingface-space"

if (Test-Path $target) {
  Remove-Item -LiteralPath $target -Recurse -Force
}

npm run build

New-Item -ItemType Directory -Path $target | Out-Null
Copy-Item -Path (Join-Path $template "*") -Destination $target -Recurse -Force
Copy-Item -Path (Join-Path $template ".gitignore") -Destination (Join-Path $target ".gitignore") -Force
Copy-Item -Path (Join-Path $repoRoot "backend\requirements.txt") -Destination (Join-Path $target "requirements.txt") -Force
Copy-Item -Path (Join-Path $repoRoot "backend\app") -Destination (Join-Path $target "app") -Recurse -Force
Copy-Item -Path (Join-Path $repoRoot "dist") -Destination (Join-Path $target "app\web_static") -Recurse -Force
$apkSource = Join-Path $repoRoot "android\app\build\outputs\apk\debug\app-debug.apk"
if (Test-Path -LiteralPath $apkSource) {
  $apkTargetDir = Join-Path $target "app\downloads"
  New-Item -ItemType Directory -Path $apkTargetDir -Force | Out-Null
  Copy-Item -LiteralPath $apkSource -Destination (Join-Path $apkTargetDir "event-schedule.apk") -Force
}
Get-ChildItem -Path $target -Recurse -Directory -Filter "__pycache__" | Remove-Item -Recurse -Force
Get-ChildItem -Path $target -Recurse -File -Include "*.pyc", "*.pyo" | Remove-Item -Force
foreach ($runtimeDir in @("data_backups", "uploads", "butler_files")) {
  $runtimePath = Join-Path $target $runtimeDir
  if (Test-Path $runtimePath) {
    Remove-Item -LiteralPath $runtimePath -Recurse -Force
  }
}
Get-ChildItem -Path $target -Recurse -File -Include "*.db", "*.sqlite", "*.sqlite3", "*.log", "*.err.log", "*.out.log" | Remove-Item -Force

Write-Host "Hugging Face Space bundle ready:"
Write-Host $target
