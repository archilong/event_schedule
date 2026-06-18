param(
  [Parameter(Mandatory = $true)]
  [string]$ApiBase,

  [switch]$BuildWeb,
  [switch]$BuildAndroidWeb,
  [switch]$BuildAndroidApk
)

$ErrorActionPreference = "Stop"

$repoRoot = Resolve-Path (Join-Path $PSScriptRoot "..")
$normalizedApiBase = $ApiBase.TrimEnd("/")
if ($normalizedApiBase -notmatch "^https?://") {
  throw "ApiBase must start with http:// or https://"
}

$envContent = "VITE_API_BASE=$normalizedApiBase`n"
Set-Content -Path (Join-Path $repoRoot ".env.production") -Value $envContent -Encoding UTF8
Set-Content -Path (Join-Path $repoRoot ".env.android") -Value $envContent -Encoding UTF8

Write-Host "Updated .env.production and .env.android"
Write-Host "VITE_API_BASE=$normalizedApiBase"

if ($BuildWeb) {
  Push-Location $repoRoot
  try {
    npm run build
  }
  finally {
    Pop-Location
  }
}

if ($BuildAndroidWeb) {
  Push-Location $repoRoot
  try {
    npm run android:sync
  }
  finally {
    Pop-Location
  }
}

if ($BuildAndroidApk) {
  Push-Location $repoRoot
  try {
    npm run android:apk
  }
  finally {
    Pop-Location
  }
}
