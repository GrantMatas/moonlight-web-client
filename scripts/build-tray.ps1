<#
.SYNOPSIS
  Builds MoonlightWebTray.exe with the C# compiler that comes with Windows (.NET Framework 4.x).
.EXAMPLE
  .\scripts\build-tray.ps1                 # builds into .\build
  .\scripts\build-tray.ps1 -OutDir C:\moonlight-web
#>
param([string]$OutDir = (Join-Path (Split-Path $PSScriptRoot -Parent) 'build'))
$ErrorActionPreference = 'Stop'

$csc = Join-Path $env:WINDIR 'Microsoft.NET\Framework64\v4.0.30319\csc.exe'
if (-not (Test-Path $csc)) { $csc = Join-Path $env:WINDIR 'Microsoft.NET\Framework\v4.0.30319\csc.exe' }
if (-not (Test-Path $csc)) { throw "Couldn't find csc.exe from .NET Framework 4.x. Turn on '.NET Framework 4.8 Advanced Services' in Windows Features." }

$src = Join-Path (Split-Path $PSScriptRoot -Parent) 'tray'
New-Item -ItemType Directory -Force $OutDir | Out-Null
$OutDir = (Resolve-Path $OutDir).Path
$tmp = Join-Path ([IO.Path]::GetTempPath()) ('mlx-tray-' + [guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory $tmp | Out-Null
try {
    & $csc /nologo /target:exe "/out:$tmp\make-icon.exe" /r:System.Drawing.dll "$src\make-icon.cs"
    if ($LASTEXITCODE) { throw "make-icon.cs failed to compile" }
    & "$tmp\make-icon.exe" "$tmp\tray.ico"
    if ($LASTEXITCODE) { throw "icon generation failed" }
    & $csc /nologo /target:winexe "/out:$OutDir\MoonlightWebTray.exe" "/win32icon:$tmp\tray.ico" "/resource:$tmp\tray.ico,tray.ico" `
        /r:System.Windows.Forms.dll /r:System.Drawing.dll /r:System.Management.dll /r:System.Web.Extensions.dll "$src\MoonlightWebTray.cs" "$src\DisplayScale.cs"
    if ($LASTEXITCODE) { throw "MoonlightWebTray.cs failed to compile" }
    Write-Host "    built $OutDir\MoonlightWebTray.exe"
} finally {
    Remove-Item $tmp -Recurse -Force -ErrorAction SilentlyContinue
}
