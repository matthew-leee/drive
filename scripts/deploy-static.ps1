<#
.SYNOPSIS
  Build locally on Windows 11 (Surface Pro) and deploy static output to the VPS
  serving https://drive.lickjai.date/ (zero heavy compute on the VPS).

.EXAMPLE
  .\scripts\deploy-static.ps1 -VpsHost "root@your-vps-ip" -Target all
  .\scripts\deploy-static.ps1 -VpsHost "root@your-vps-ip" -Target report
  .\scripts\deploy-static.ps1 -VpsHost "root@your-vps-ip" -Target app
#>
param(
  [Parameter(Mandatory=$false)]
  [string]$VpsHost = $env:DRIVE_VPS_HOST,

  [ValidateSet("all", "app", "report")]
  [string]$Target = "all",

  [string]$RemoteBase = "/root/pi-projects/drive"
)

$ErrorActionPreference = "Stop"
if (-not $VpsHost) {
  Write-Error "Provide -VpsHost 'root@<vps-ip-or-alias>' or set `$env:DRIVE_VPS_HOST"
}

$RepoRoot = Resolve-Path (Join-Path $PSScriptRoot "..")
Push-Location $RepoRoot
try {
  if ($Target -eq "all" -or $Target -eq "app") {
    Write-Host "==> Building simulator static bundle locally (pnpm -r build)..." -ForegroundColor Cyan
    pnpm -r build
    Write-Host "==> Deploying apps/web/dist -> ${VpsHost}:${RemoteBase}/apps/web/dist" -ForegroundColor Cyan
    ssh $VpsHost "mkdir -p $RemoteBase/apps/web/dist"
    scp -r "apps/web/dist/*" "${VpsHost}:${RemoteBase}/apps/web/dist/"
  }

  if ($Target -eq "all" -or $Target -eq "report") {
    Write-Host "==> Deploying Blue Pool Road report -> ${VpsHost}:${RemoteBase}/docs/m1-blue-pool-research/" -ForegroundColor Cyan
    ssh $VpsHost "mkdir -p $RemoteBase/docs/m1-blue-pool-research/assets/video $RemoteBase/docs/m1-blue-pool-research/assets/gov3d"
    scp "docs/m1-blue-pool-research/report.html" "${VpsHost}:${RemoteBase}/docs/m1-blue-pool-research/report.html"
    scp -r "docs/m1-blue-pool-research/assets/*" "${VpsHost}:${RemoteBase}/docs/m1-blue-pool-research/assets/"
  }

  Write-Host "==> Verifying live endpoints..." -ForegroundColor Green
  foreach ($url in @(
    "https://drive.lickjai.date/",
    "https://drive.lickjai.date/uiux-report/report.html",
    "https://drive.lickjai.date/blue-pool-report/report.html"
  )) {
    $status = (curl.exe -sI $url | Select-Object -First 1).Trim()
    Write-Host "  $url -> $status"
  }
} finally {
  Pop-Location
}
