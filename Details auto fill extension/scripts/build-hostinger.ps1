<#
.SYNOPSIS
  Builds the Hostinger (Node.js) deployment package for SmartFill.

.EXAMPLE
  powershell -ExecutionPolicy Bypass -File scripts\build-hostinger.ps1 -Domain api.kiddough.com `
    -DbName u123_smartfill -DbUser u123_smartfill -DbPass "secret"

  Output (in dist\):
    hostinger-node\smartfill-node-api.zip -> upload as the Node.js app on Hostinger
    hostinger-node\API_TOKEN.txt          -> paste in SmartFill Dashboard -> Database Sync
    smartfill-extension\                  -> Chrome "Load unpacked" folder
    smartfill-extension.zip               -> Chrome Web Store upload / share
#>
param(
  [Parameter(Mandatory = $true)][string]$Domain,      # domain/subdomain the Node app is attached to (no https://)
  [string]$DbHost = 'localhost',
  [string]$DbPort = '3306',
  [string]$DbName = 'YOUR_HOSTINGER_DB_NAME',
  [string]$DbUser = 'YOUR_HOSTINGER_DB_USER',
  [string]$DbPass = 'YOUR_HOSTINGER_DB_PASSWORD',
  [string]$Token = '',                                # reuse an existing API token (default: generate a new one)
  [switch]$KeepLocalhost                              # keep 127.0.0.1/localhost dev permissions in the extension
)

$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.IO.Compression
Add-Type -AssemblyName System.IO.Compression.FileSystem

$Domain = ($Domain -replace '^https?://', '').TrimEnd('/')
$root = Split-Path -Parent $PSScriptRoot
$dist = Join-Path $root 'dist'
$utf8 = New-Object System.Text.UTF8Encoding($false)
$apiUrl = "https://$Domain/api/sync"

function Write-Utf8([string]$path, [string]$text) { [IO.File]::WriteAllText($path, $text, $utf8) }

function Copy-Into([string]$relPath, [string]$destRoot) {
  $dest = Join-Path $destRoot $relPath
  New-Item -ItemType Directory -Force (Split-Path -Parent $dest) | Out-Null
  Copy-Item (Join-Path $root $relPath) $dest
}

# Zip with forward-slash entry names (PS 5.1 Compress-Archive writes '\', which breaks extraction on Linux)
function New-Zip([string]$sourceDir, [string]$zipPath) {
  if (Test-Path $zipPath) { Remove-Item $zipPath -Force }
  $zip = [IO.Compression.ZipFile]::Open($zipPath, 'Create')
  try {
    $base = (Resolve-Path $sourceDir).Path.TrimEnd('\') + '\'
    Get-ChildItem $sourceDir -Recurse -File -Force | ForEach-Object {
      $rel = $_.FullName.Substring($base.Length).Replace('\', '/')
      [void][IO.Compression.ZipFileExtensions]::CreateEntryFromFile($zip, $_.FullName, $rel)
    }
  } finally { $zip.Dispose() }
}

if (Test-Path $dist) { Remove-Item $dist -Recurse -Force }
New-Item -ItemType Directory -Force $dist | Out-Null

# ---------- 1. Node.js API ----------
$out = Join-Path $dist 'hostinger-node'
$app = Join-Path $out 'app'
New-Item -ItemType Directory -Force $app | Out-Null

foreach ($f in @(
    'server.js',
    'backend\node-mysql\sync-handler.js'
  )) { Copy-Into $f $app }
# web dashboard served by server.js (core\ is also required by sync-handler.js)
New-Item -ItemType Directory -Force (Join-Path $app 'extension') | Out-Null
foreach ($d in 'dashboard', 'core', 'assets') {
  Copy-Item (Join-Path $root "extension\$d") (Join-Path $app "extension\$d") -Recurse
}

$rootPkg = Get-Content (Join-Path $root 'package.json') -Raw | ConvertFrom-Json
$mysqlVersion = $rootPkg.dependencies.mysql2
Write-Utf8 (Join-Path $app 'package.json') @"
{
  "name": "smartfill-sync-api",
  "version": "$($rootPkg.version)",
  "private": true,
  "main": "server.js",
  "engines": { "node": ">=18" },
  "scripts": { "start": "node server.js" },
  "dependencies": { "mysql2": "$mysqlVersion" }
}
"@

if ($Token) {
  $token = $Token.Trim()
} else {
  $bytes = New-Object byte[] 32
  [Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($bytes)
  $token = -join ($bytes | ForEach-Object { $_.ToString('x2') })
}

$envText = @"
NODE_ENV=production
DB_HOST=$DbHost
DB_PORT=$DbPort
DB_NAME=$DbName
DB_USER=$DbUser
DB_PASS=$DbPass
SMARTFILL_API_TOKEN=$token
ALLOW_LOCAL_EXTENSION_SYNC=false
"@
Write-Utf8 (Join-Path $app '.env') $envText
Write-Utf8 (Join-Path $out 'API_TOKEN.txt') "API URL  : $apiUrl`r`nAPI TOKEN: $token`r`n`r`nSame values as environment variables (if you set them in hPanel instead of .env):`r`n$envText"

New-Zip $app (Join-Path $out 'smartfill-node-api.zip')
Copy-Item (Join-Path $root 'backend\sql\schema.sql') $out

# ---------- 2. Extension (production build) ----------
$extOut = Join-Path $dist 'smartfill-extension'
Copy-Item (Join-Path $root 'extension') $extOut -Recurse

$manifestPath = Join-Path $extOut 'manifest.json'
$manifest = [IO.File]::ReadAllText($manifestPath, $utf8)
if (-not $KeepLocalhost) {
  $manifest = $manifest -replace ',\s*"http://127\.0\.0\.1:4173/\*"', '' -replace ',\s*"http://localhost:4173/\*"', ''
}
if ($manifest -notmatch [regex]::Escape("https://$Domain/*")) {
  $manifest = $manifest -replace '("host_permissions"\s*:\s*\[)', "`$1`n    `"https://$Domain/*`","
}
Write-Utf8 $manifestPath $manifest
$null = ($manifest | ConvertFrom-Json)   # still valid JSON?

$constPath = Join-Path $extOut 'core\constants.js'
$const = [IO.File]::ReadAllText($constPath, $utf8)
$const = $const -replace "const DEFAULT_DATABASE_API_URL = '[^']*';", "const DEFAULT_DATABASE_API_URL = '$apiUrl';"
# zero-config extension: it syncs with the built-in token (the website asks for it instead)
$const = $const -replace "const DEFAULT_DATABASE_API_TOKEN = '[^']*';", "const DEFAULT_DATABASE_API_TOKEN = '$token';"
Write-Utf8 $constPath $const

New-Zip $extOut (Join-Path $dist 'smartfill-extension.zip')

Write-Host ''
Write-Host 'Build ready in dist\' -ForegroundColor Green
Write-Host "  Node app  : dist\hostinger-node\smartfill-node-api.zip  (unpacked copy in dist\hostinger-node\app)"
Write-Host "  API URL   : $apiUrl"
Write-Host '  API TOKEN : dist\hostinger-node\API_TOKEN.txt'
Write-Host '  Next      : follow DEPLOY-HOSTINGER.md'
