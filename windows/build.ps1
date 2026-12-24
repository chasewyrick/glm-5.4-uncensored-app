# Builds windows\dist\GLM-5.4-Uncensored.exe (single-file Windows desktop app).
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
Set-Location $root

$web = Join-Path $root 'web'
$icon = Join-Path $root 'windows\app.ico'
$entry = Join-Path $root 'windows\app.py'
$dist = Join-Path $root 'windows\dist'
$work = Join-Path $root 'windows\build'
$spec = Join-Path $root 'windows'

python -m PyInstaller `
  --noconfirm `
  --clean `
  --onefile `
  --windowed `
  --name "GLM-5.4-Uncensored" `
  --icon "$icon" `
  --add-data "$web;web" `
  --add-data "$icon;assets" `
  --collect-all webview `
  --collect-all pythonnet `
  --collect-all clr_loader `
  --distpath "$dist" `
  --workpath "$work" `
  --specpath "$spec" `
  "$entry"

Write-Host ""
Get-ChildItem $dist | Select-Object Name, Length, LastWriteTime
