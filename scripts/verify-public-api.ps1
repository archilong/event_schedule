param(
  [Parameter(Mandatory = $true)]
  [string]$ApiBase
)

$ErrorActionPreference = "Stop"

$normalizedApiBase = $ApiBase.TrimEnd("/")
if ($normalizedApiBase -notmatch "^https?://") {
  throw "ApiBase must start with http:// or https://"
}

$health = Invoke-RestMethod "$normalizedApiBase/health" -TimeoutSec 10
if ($health.status -ne "ok") {
  throw "Health check failed: $($health | ConvertTo-Json -Compress)"
}

$username = "deploytest" + [System.Guid]::NewGuid().ToString("N").Substring(0, 10)
$password = "pass123456"
$registerPayload = @{ username = $username; password = $password } | ConvertTo-Json
$registered = Invoke-RestMethod "$normalizedApiBase/auth/register" -Method Post -ContentType "application/json" -Body $registerPayload -TimeoutSec 10
if (-not $registered.token) {
  throw "Register did not return a token"
}

$loginPayload = @{ username = $username; password = $password } | ConvertTo-Json
$loggedIn = Invoke-RestMethod "$normalizedApiBase/auth/login" -Method Post -ContentType "application/json" -Body $loginPayload -TimeoutSec 10
if (-not $loggedIn.token) {
  throw "Login did not return a token"
}

$headers = @{ Authorization = "Bearer $($loggedIn.token)" }
$tags = Invoke-RestMethod "$normalizedApiBase/tags" -Headers $headers -TimeoutSec 10

Write-Host "Public API verified"
Write-Host "API: $normalizedApiBase"
Write-Host "Health: $($health.status)"
Write-Host "Registered user: $username"
Write-Host "Default tags: $($tags.Count)"
