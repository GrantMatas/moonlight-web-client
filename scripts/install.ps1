<#
.SYNOPSIS
  Installs Moonlight Web Client into an existing moonlight-web-stream folder (Windows).

.DESCRIPTION
  - Backs up the original web files (static\.extras-backup) the first time, and again whenever
    moonlight-web-stream has been updated.
  - Copies the extras into static\custom (your custom\config.js is never overwritten).
  - Adds the extras to stream.html, index.html and admin.html.
  - Applies the small fixes in patches\stream-js.json to static\stream.js. A fix whose code isn't
    found (a different moonlight-web-stream version) is skipped with a warning.
  - Builds the tray app next to web-server.exe and sets it to start when you sign in.

  Safe to run again: it always starts from the backed-up originals.

.EXAMPLE
  .\scripts\install.ps1 -MoonlightDir "C:\moonlight-web"

.EXAMPLE
  .\scripts\install.ps1 -MoonlightDir "C:\moonlight-web" -PublicUrl "https://stream.example.com"
#>
[CmdletBinding()]
param(
    # Folder that contains web-server.exe and the static folder.
    [Parameter(Mandatory = $true)][string]$MoonlightDir,
    # Optional public address (for example a Cloudflare Tunnel hostname) shown in the tray menu.
    [string]$PublicUrl = "",
    # Don't build or start the tray app.
    [switch]$NoTray,
    # Build the tray app but don't make it start when you sign in.
    [switch]$NoStartup,
    # Add a Windows Firewall rule allowing the server from your local network and Tailscale (needs admin).
    [switch]$AddFirewallRule
)
$ErrorActionPreference = 'Stop'
$repo = Split-Path $PSScriptRoot -Parent
$utf8 = New-Object System.Text.UTF8Encoding($false)
$Marker = '/* moonlight-web-client */'

function Read-Text([string]$Path) { [IO.File]::ReadAllText($Path, $utf8) }
function Write-Text([string]$Path, [string]$Text) { [IO.File]::WriteAllText($Path, $Text, $utf8) }
function Get-Count([string]$Text, [string]$Needle) {
    $n = 0; $i = 0
    while (($i = $Text.IndexOf($Needle, $i, [StringComparison]::Ordinal)) -ge 0) { $n++; $i += $Needle.Length }
    $n
}
function Step([string]$Text) { Write-Host "==> $Text" -ForegroundColor Cyan }

# ---------- checks ----------
$MoonlightDir = (Resolve-Path $MoonlightDir).Path
$serverExe = Join-Path $MoonlightDir 'web-server.exe'
$static = Join-Path $MoonlightDir 'static'
foreach ($p in @($serverExe, (Join-Path $static 'stream.js'), (Join-Path $static 'stream.html'), (Join-Path $static 'index.html'))) {
    if (-not (Test-Path $p)) { throw "Not found: $p`nPoint -MoonlightDir at the folder that contains web-server.exe and the static folder." }
}

# ---------- 1. back up the original files ----------
Step "Backing up original web files"
$backup = Join-Path $static '.extras-backup'
New-Item -ItemType Directory -Force $backup | Out-Null
$targets = @{ 'stream.js' = $Marker; 'stream.html' = 'custom/fixes.js'; 'index.html' = 'custom/theme.css'; 'admin.html' = 'custom/theme.css' }
foreach ($name in $targets.Keys) {
    $cur = Join-Path $static $name
    if (-not (Test-Path $cur)) { continue }
    $text = Read-Text $cur
    $saved = Join-Path $backup $name
    # a file without our marker is an original (first install, or moonlight-web-stream was updated)
    if (-not $text.Contains($targets[$name])) {
        Copy-Item $cur $saved -Force
        Write-Host "    saved $name"
    } elseif (-not (Test-Path $saved)) {
        throw "$name is already modified but there is no backup of the original. Reinstall moonlight-web-stream's static folder, then run this again."
    }
}

# ---------- 2. copy the extras ----------
Step "Copying extras to static\custom"
$customDir = Join-Path $static 'custom'
New-Item -ItemType Directory -Force $customDir | Out-Null
Get-ChildItem (Join-Path $repo 'web\custom') -File | ForEach-Object {
    $dest = Join-Path $customDir $_.Name
    if ($_.Name -eq 'config.js' -and (Test-Path $dest)) { Write-Host "    kept your existing config.js"; return }
    Copy-Item $_.FullName $dest -Force
    Write-Host "    $($_.Name)"
}

# ---------- 3. hook the extras into the pages ----------
Step "Adding the extras to the pages"
# ?v= makes browsers (Safari especially) load the new files instead of cached copies
$v = Get-Date -Format 'yyyyMMddHHmmss'
$head = "<script src=`"custom/config.js?v=$v`"></script><script src=`"custom/debug-log.js?v=$v`"></script><script src=`"custom/fixes.js?v=$v`"></script><script src=`"custom/net-quality.js?v=$v`"></script><script src=`"custom/touch-gamepad.js?v=$v`"></script>"
$tail = "<script src=`"custom/stream-extras.js?v=$v`"></script><link rel=stylesheet href=`"custom/theme.css?v=$v`">"
$css = "<link rel=stylesheet href=`"custom/theme.css?v=$v`">"

$html = Read-Text (Join-Path $backup 'stream.html')
$anchor = '<script src=./config.js></script>'
if ((Get-Count $html $anchor) -eq 1) { $html = $html.Replace($anchor, $anchor + $head) }
elseif ((Get-Count $html '</head>') -eq 1) { $html = $html.Replace('</head>', $head + '</head>') }
else { throw "stream.html: couldn't find where to add the scripts." }
if ((Get-Count $html '</body>') -ne 1) { throw "stream.html: couldn't find </body>." }
$html = $html.Replace('</body>', $tail + '</body>')
if ((Get-Count $html '<script src=stream.js></script>') -eq 1) { $html = $html.Replace('<script src=stream.js></script>', "<script src=`"stream.js?v=$v`"></script>") }
Write-Text (Join-Path $static 'stream.html') $html
Write-Host "    stream.html"

foreach ($name in @('index.html', 'admin.html')) {
    $src = Join-Path $backup $name
    if (-not (Test-Path $src)) { continue }
    $html = Read-Text $src
    if ((Get-Count $html '</body>') -ne 1) { Write-Warning "${name}: couldn't find </body>, theme not added."; continue }
    Write-Text (Join-Path $static $name) ($html.Replace('</body>', $css + '</body>'))
    Write-Host "    $name"
}

# ---------- 4. patch stream.js ----------
Step "Patching stream.js"
$spec = Get-Content (Join-Path $repo 'patches\stream-js.json') -Raw -Encoding UTF8 | ConvertFrom-Json
$js = Read-Text (Join-Path $backup 'stream.js')
$applied = 0; $skipped = @()
foreach ($p in $spec.patches) {
    $n = Get-Count $js $p.find
    if ($n -eq 1) { $js = $js.Replace($p.find, $p.replace); $applied++; Write-Host "    applied  $($p.id)" }
    else { $skipped += $p.id; Write-Warning "    skipped  $($p.id) (code not found; tested with $($spec.tested_with))" }
}
Write-Text (Join-Path $static 'stream.js') ($js + "`n" + $Marker + "`n")
Write-Host "    $applied of $($spec.patches.Count) fixes applied"

# ---------- 5. tray app ----------
if (-not $NoTray) {
    Step "Building the tray app"
    $trayExe = Join-Path $MoonlightDir 'MoonlightWebTray.exe'
    Get-Process MoonlightWebTray -ErrorAction SilentlyContinue | Where-Object { $_.Path -eq $trayExe } | Stop-Process -Force
    & (Join-Path $PSScriptRoot 'build-tray.ps1') -OutDir $MoonlightDir

    $cfgPath = Join-Path $MoonlightDir 'tray-config.json'
    if (-not (Test-Path $cfgPath)) {
        $port = 8443
        $serverCfg = Join-Path $MoonlightDir 'server\config.json'
        if (Test-Path $serverCfg) {
            try {
                $bind = (Get-Content $serverCfg -Raw | ConvertFrom-Json).web_server.bind_address
                if ($bind -match ':(\d+)$') { $port = [int]$Matches[1] }
            } catch { }
        }
        $cfg = [ordered]@{ serverExe = 'web-server.exe'; serverArgs = ''; port = $port; publicUrl = $PublicUrl; logDir = 'logs'; maxLogMB = 25 }
        Write-Text $cfgPath (($cfg | ConvertTo-Json) + "`n")
        Write-Host "    wrote tray-config.json (port $port)"
    } elseif ($PublicUrl) {
        $cfg = Get-Content $cfgPath -Raw | ConvertFrom-Json
        $cfg.publicUrl = $PublicUrl
        Write-Text $cfgPath (($cfg | ConvertTo-Json) + "`n")
        Write-Host "    updated publicUrl in tray-config.json"
    } else { Write-Host "    kept your existing tray-config.json" }

    $runKey = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Run'
    if ($NoStartup) {
        $run = (Get-ItemProperty $runKey -ErrorAction SilentlyContinue).'Moonlight Web'
        if ($run -and $run.Trim('"') -eq $trayExe) { Remove-ItemProperty -Path $runKey -Name 'Moonlight Web' }
    } else {
        New-ItemProperty -Path $runKey -Name 'Moonlight Web' -Value ('"' + $trayExe + '"') -PropertyType String -Force | Out-Null
        Write-Host "    starts when you sign in (untick 'Start with Windows' in the tray menu to stop that)"
    }
    Start-Process $trayExe
    Write-Host "    tray app started (it reuses web-server.exe if it's already running)"
}

# ---------- 6. firewall ----------
if ($AddFirewallRule) {
    Step "Adding firewall rule"
    $admin = ([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
    if (-not $admin) { Write-Warning "Run PowerShell as administrator to add the firewall rule (or add it yourself)." }
    else {
        Get-NetFirewallRule -DisplayName 'Moonlight Web Client' -ErrorAction SilentlyContinue | Remove-NetFirewallRule
        New-NetFirewallRule -DisplayName 'Moonlight Web Client' -Direction Inbound -Program $serverExe -RemoteAddress @('LocalSubnet', '100.64.0.0/10') -Action Allow -Profile Any | Out-Null
        Write-Host "    allowed web-server.exe from your local network and Tailscale (100.64.0.0/10)"
    }
}

Write-Host ""
Write-Host "Done." -ForegroundColor Green
if ($skipped.Count) { Write-Host "Skipped fixes: $($skipped -join ', '). The extras still work; those specific fixes just aren't active." -ForegroundColor Yellow }
Write-Host "Set your displays in: $(Join-Path $customDir 'config.js')"
Write-Host "Reload the Moonlight web page on your devices to pick up the changes."
