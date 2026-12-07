# Opens three windows: local proxy (8787/8790), cloud proxy (8797/8791), admin UI (8788).
# Environment variables set here win over .env. No keys are read or set.
param([switch]$BuildUi)
$root = (Resolve-Path (Join-Path $PSScriptRoot '..\..\..')).Path
if ($BuildUi) {
    Push-Location $root
    npm --prefix ui install; npm --prefix ui run build
    npm --prefix ui/web install; npm --prefix ui/web run build
    Pop-Location
}
function Start-Window($command) {
    Start-Process powershell -WorkingDirectory $root -ArgumentList '-NoExit', '-Command', $command
}
Start-Window "`$env:HYSHYS_ADDR='127.0.0.1:8787'; `$env:HYSHYS_DEBUG_ADDR='127.0.0.1:8790'; `$env:HYSHYS_UPSTREAM='http://localhost:11434'; .\scripts\run-proxy.ps1"
Start-Sleep -Seconds 15
Start-Window "`$env:HYSHYS_ADDR='127.0.0.1:8797'; `$env:HYSHYS_DEBUG_ADDR='127.0.0.1:8791'; `$env:HYSHYS_UPSTREAM='https://api.anthropic.com'; .\scripts\run-proxy.ps1"
Start-Window "npm --prefix ui start"
