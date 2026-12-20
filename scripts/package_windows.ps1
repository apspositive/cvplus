param(
    [string]$Version = "",
    [string]$Arch = "x64",
    [switch]$SkipConverter
)

$ErrorActionPreference = "Stop"
$Root = Split-Path -Parent $PSScriptRoot
Set-Location $Root

if (-not $Version) {
    $pkg = Get-Content (Join-Path $Root "package.json") -Raw | ConvertFrom-Json
    $Version = $pkg.version
}

Write-Host "Building CV Plus $Version for Windows ($Arch)"
node scripts/build_desktop.mjs
if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }

if (-not $SkipConverter) {
    try {
        node scripts/build_converter.mjs
    } catch {
        Write-Warning "Converter binary was not built — the app will use an external converter if available."
    }
}

$OutDir = Join-Path $Root "dist"
New-Item -ItemType Directory -Force -Path $OutDir | Out-Null

Set-Location (Join-Path $Root "apps\desktop")
npx --no-install electron-builder --win "--$Arch" --config electron-builder.yml --publish never
if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }

Set-Location $Root
$artifacts = Get-ChildItem (Join-Path $OutDir "CVPlus-*windows*")
$lines = foreach ($f in $artifacts) {
    $hash = (Get-FileHash $f.FullName -Algorithm SHA256).Hash.ToLower()
    "$hash  $($f.Name)"
}
if ($lines) {
    $lines | Set-Content (Join-Path $OutDir "SHA256SUMS.txt") -Encoding ascii
}
Write-Host "Windows installer complete:"
$artifacts | ForEach-Object { Write-Host "  $($_.FullName)" }
