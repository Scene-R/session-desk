$ErrorActionPreference = 'Stop'
$deskNode = (Get-Command node -ErrorAction SilentlyContinue).Source
if (-not $deskNode) {
    $deskNode = Join-Path $env:USERPROFILE '.cache/codex-runtimes/codex-primary-runtime/dependencies/node/bin/node.exe'
}
if (-not (Test-Path -LiteralPath $deskNode)) { throw 'Node.js 24 이상이 필요합니다.' }
& $deskNode (Join-Path $PSScriptRoot 'manager.mjs') start --open
