<#
.SYNOPSIS
  Removes Moonlight Web Client from a moonlight-web-stream folder and restores the original web files.
.EXAMPLE
  .\scripts\uninstall.ps1 -MoonlightDir "C:\moonlight-web"
  .\scripts\uninstall.ps1 -MoonlightDir "C:\moonlight-web" -KeepConfig
#>
[CmdletBinding()]
param(
    [Parameter(Mandatory = $true)][string]$MoonlightDir,
    # Keep static\custom\config.js and tray-config.json so a later reinstall uses the same settings.
    [switch]$KeepConfig
)
$ErrorActionPreference = 'Stop'
$MoonlightDir = (Resolve-Path $MoonlightDir).Path
$static = Join-Path $MoonlightDir 'static'
$backup = Join-Path $static '.extras-backup'
$trayExe = Join-Path $MoonlightDir 'MoonlightWebTray.exe'

# tray app: stop it (the web server keeps running) and remove it from startup
Get-Process MoonlightWebTray -ErrorAction SilentlyContinue | Where-Object { $_.Path -eq $trayExe } | Stop-Process -Force
$runKey = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Run'
$run = (Get-ItemProperty $runKey -ErrorAction SilentlyContinue).'Moonlight Web'
if ($run -and $run.Trim('"') -eq $trayExe) { Remove-ItemProperty $runKey -Name 'Moonlight Web' }
Remove-Item $trayExe -ErrorAction SilentlyContinue
if (-not $KeepConfig) { Remove-Item (Join-Path $MoonlightDir 'tray-config.json') -ErrorAction SilentlyContinue }

# web files
if (Test-Path $backup) {
    Get-ChildItem $backup -File | ForEach-Object { Copy-Item $_.FullName (Join-Path $static $_.Name) -Force; Write-Host "restored $($_.Name)" }
    Remove-Item $backup -Recurse -Force
} else { Write-Warning "No backup found in $backup; web files left as they are." }

$custom = Join-Path $static 'custom'
if (Test-Path $custom) {
    if ($KeepConfig) { Get-ChildItem $custom -File | Where-Object Name -ne 'config.js' | Remove-Item }
    else { Remove-Item $custom -Recurse -Force }
}
Get-NetFirewallRule -DisplayName 'Moonlight Web Client' -ErrorAction SilentlyContinue | Remove-NetFirewallRule -ErrorAction SilentlyContinue

Write-Host "Moonlight Web Client removed. web-server.exe is still running if it was; restart it or reboot to start it the usual way." -ForegroundColor Green
