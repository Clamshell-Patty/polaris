[CmdletBinding()]
param(
    [Parameter(Mandatory)][ValidateRange(1,2147483647)][int]$PreviousPid,
    [Parameter(Mandatory)][ValidateRange(0,2147483647)][int]$ExpectedRevision
)
$ErrorActionPreference = 'Stop'
$polarisRoot = if ($env:POLARIS_ROOT) { $env:POLARIS_ROOT } else { Split-Path -Parent (Split-Path -Parent $PSScriptRoot) }
$reader = Join-Path $polarisRoot 'lifecycle\entries.mjs'
$launchJson = & node $reader --catalog
if ($LASTEXITCODE -ne 0) { throw 'QQ path configuration unavailable; no state was created.' }
$launch = ($launchJson | ConvertFrom-Json).chatRouter
$routerRoot = [string]$launch.dataRoot
if (-not [IO.Path]::IsPathRooted($routerRoot) -or -not (Test-Path -LiteralPath (Join-Path $routerRoot 'config/chat-router/policy.local.json')) -or -not (Test-Path -LiteralPath (Join-Path $routerRoot '.chat-router'))) { throw 'Existing QQ state unavailable; no empty fallback.' }
$routerPython = [string]$launch.python
if (-not [IO.Path]::IsPathRooted($routerPython) -or -not (Test-Path -LiteralPath $routerPython)) { throw 'Configured QQ Python unavailable.' }
$routerWorker = Join-Path $PSScriptRoot 'chat_router.py'
$receipt = [ordered]@{at=[DateTimeOffset]::Now.ToString('o'); previousPid=$PreviousPid; expectedRevision=$ExpectedRevision; ready=$false}
try {
    $deadline = (Get-Date).AddSeconds(15)
    do {
        $previous = Get-CimInstance Win32_Process -Filter ('ProcessId=' + $PreviousPid) -ErrorAction SilentlyContinue
        if (-not $previous) { break }
        if ($previous.ExecutablePath -ne $routerPython -or $previous.CommandLine -notlike ('*"' + $routerWorker + '"*')) {
            throw 'Previous worker identity changed; restart aborted.'
        }
        Start-Sleep -Milliseconds 200
    } while ((Get-Date) -lt $deadline)
    if ($previous) { throw 'Previous router has not exited; no second worker was started.' }
    & (Join-Path $PSScriptRoot 'Start-ChatRouter.ps1') -ExpectedRevision $ExpectedRevision
    if ($LASTEXITCODE -ne 0) { throw 'Router restart did not become ready.' }
    $status = Get-Content -LiteralPath (Join-Path $routerRoot '.chat-router\status.json') -Raw | ConvertFrom-Json
    if ($status.state -ne 'ready' -or $status.pid -eq $PreviousPid) { throw 'New ready worker not confirmed.' }
    $receipt.ready = $true
    $receipt.pid = $status.pid
} catch { $receipt.error = 'RESTART_FAILED_OR_SUPERSEDED_CHECK_STATUS' }
finally {
    $receipt | ConvertTo-Json | Set-Content -LiteralPath (Join-Path $routerRoot '.chat-router\restart-result.json') -Encoding UTF8
}
if (-not $receipt.ready) { exit 1 }
