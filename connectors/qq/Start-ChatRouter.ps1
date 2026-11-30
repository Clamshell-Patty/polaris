[CmdletBinding()]
param([Nullable[int]]$ExpectedRevision)
$ErrorActionPreference = 'Stop'
$polarisRoot = if ($env:POLARIS_ROOT) { $env:POLARIS_ROOT } else { Split-Path -Parent (Split-Path -Parent $PSScriptRoot) }
$reader = Join-Path $polarisRoot 'lifecycle\entries.mjs'
$launchJson = & node $reader --catalog
if ($LASTEXITCODE -ne 0) { throw 'QQ path configuration unavailable; no state was created.' }
$launch = ($launchJson | ConvertFrom-Json).chatRouter
$routerRoot = [string]$launch.dataRoot
if (-not [IO.Path]::IsPathRooted($routerRoot) -or -not (Test-Path -LiteralPath (Join-Path $routerRoot 'config/chat-router/policy.local.json')) -or -not (Test-Path -LiteralPath (Join-Path $routerRoot '.chat-router'))) { throw 'Existing QQ state unavailable; no empty fallback.' }
$python = [string]$launch.python
if (-not [IO.Path]::IsPathRooted($python) -or -not (Test-Path -LiteralPath $python)) { throw 'Configured QQ Python unavailable.' }
$worker = Join-Path $PSScriptRoot 'chat_router.py'
$stateDir = Join-Path $routerRoot '.chat-router'
$stateFile = Join-Path $stateDir 'status.json'
New-Item -ItemType Directory -Path $stateDir -Force | Out-Null
$revisionArgs = @()
if ($null -ne $ExpectedRevision) { $revisionArgs = @('--expected-revision', [string]$ExpectedRevision) }
& $python -B (Join-Path $PSScriptRoot 'chat_router_settings.py') on @revisionArgs
if ($LASTEXITCODE -ne 0) { throw 'Could not enable the router policy.' }
$existing = @(Get-CimInstance Win32_Process | Where-Object {
    $_.ExecutablePath -eq $python -and $_.CommandLine -like ('*"' + $worker + '"*')
})
if ($existing.Count -gt 0) {
    $state = Get-Content -LiteralPath $stateFile -Raw | ConvertFrom-Json
    if ($existing.Count -ne 1 -or $state.pid -ne $existing[0].ProcessId -or $state.state -ne 'ready' -or
        [DateTimeOffset]::UtcNow.ToUnixTimeSeconds() - $state.at -ge 20) { throw 'Existing worker is not confirmed ready.' }
    Write-Output 'Chat router already ready.'; exit 0
}
& $python -B $worker --check
if ($LASTEXITCODE -ne 0) { throw 'Router preflight failed. No application was started.' }
$started = Start-Process -FilePath $python -ArgumentList @('-B', ('"' + $worker + '"')) -WorkingDirectory $routerRoot -WindowStyle Hidden -PassThru -RedirectStandardOutput (Join-Path $stateDir 'stdout.log') -RedirectStandardError (Join-Path $stateDir 'stderr.log')
$deadline = (Get-Date).AddSeconds(20)
while ((Get-Date) -lt $deadline) {
    if ($started.HasExited) { throw 'Router exited during startup. Check .chat-router/status.json.' }
    if (Test-Path -LiteralPath $stateFile) {
        $state = Get-Content -LiteralPath $stateFile -Raw | ConvertFrom-Json
        if ($state.pid -eq $started.Id -and $state.state -eq 'ready') { Write-Output 'Chat router ready. Private DSH chat is excluded.'; exit 0 }
    }
    Start-Sleep -Milliseconds 300
}
throw 'Router did not become ready before the startup deadline. Check .chat-router/status.json.'
