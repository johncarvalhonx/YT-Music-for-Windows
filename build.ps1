# Builds the app and copies the executable and the installer to .\out
# Usage: powershell -File build.ps1
$ErrorActionPreference = 'Stop'
Set-Location $PSScriptRoot

# close the app if it is running (the .exe stays locked while it runs)
Get-Process ytmusic-app -ErrorAction SilentlyContinue | ForEach-Object { $_.CloseMainWindow() | Out-Null }
Start-Sleep 3
Get-Process ytmusic-app -ErrorAction SilentlyContinue | Stop-Process -Force

if (-not (Test-Path node_modules)) { npm install --no-audit --no-fund }
npx tauri build

New-Item -ItemType Directory -Force out | Out-Null
Copy-Item src-tauri\target\release\ytmusic-app.exe out\ -Force
Copy-Item (Get-ChildItem src-tauri\target\release\bundle\nsis\*.exe | Select-Object -First 1).FullName out\ -Force
Write-Host "`nDone. Files in $PSScriptRoot\out"
Get-ChildItem out | Select-Object Name, @{n='MB';e={[math]::Round($_.Length/1MB,2)}}
