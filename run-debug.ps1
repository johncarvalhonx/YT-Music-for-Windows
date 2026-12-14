# Opens the app with remote debugging on port 9222 (for the scripts in the tools folder).
# Usage: powershell -File run-debug.ps1
Set-Location $PSScriptRoot
Get-Process ytmusic-app -ErrorAction SilentlyContinue | ForEach-Object { $_.CloseMainWindow() | Out-Null }
Start-Sleep 3
Get-Process ytmusic-app -ErrorAction SilentlyContinue | Stop-Process -Force
# this variable overrides the arguments from main.rs: repeat its --disable-features here
$env:WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS = '--remote-debugging-port=9222 --disable-features=msWebOOUI,msPdfOOUI,msSmartScreenProtection,HardwareMediaKeyHandling'
$exe = if (Test-Path out\ytmusic-app.exe) { 'out\ytmusic-app.exe' } else { 'src-tauri\target\release\ytmusic-app.exe' }
Start-Process $exe
Write-Host "Opened with debugging at http://127.0.0.1:9222. Test: node tools\cdp.mjs eval ""location.href"""
