$ErrorActionPreference = 'Stop'
$polarisRoot = if ($env:POLARIS_ROOT) { $env:POLARIS_ROOT } else { Split-Path -Parent (Split-Path -Parent $PSScriptRoot) }
$reader = Join-Path $polarisRoot 'lifecycle\entries.mjs'
$launchJson = & node $reader --catalog
if ($LASTEXITCODE -ne 0) { throw 'QQ path configuration unavailable; no state was created.' }
$launch = ($launchJson | ConvertFrom-Json).chatRouter
$routerRoot = [string]$launch.dataRoot
if (-not [IO.Path]::IsPathRooted($routerRoot) -or -not (Test-Path -LiteralPath (Join-Path $routerRoot 'config/chat-router/policy.local.json')) -or -not (Test-Path -LiteralPath (Join-Path $routerRoot '.chat-router'))) { throw 'Existing QQ state unavailable; no empty fallback.' }
$stateFile = Join-Path $routerRoot '.chat-router\status.json'
$python = [string]$launch.python
if (-not [IO.Path]::IsPathRooted($python) -or -not (Test-Path -LiteralPath $python)) { throw 'Configured QQ Python unavailable.' }
& $python -B (Join-Path $PSScriptRoot 'chat_router_settings.py') off
if ($LASTEXITCODE -ne 0) { throw 'Could not persist group revocation; inspect the policy before stopping.' }
if (-not (Test-Path -LiteralPath $stateFile)) { Write-Output 'No chat router status found.'; exit 0 }
$state = Get-Content -LiteralPath $stateFile -Raw | ConvertFrom-Json
$worker = Join-Path $PSScriptRoot 'chat_router.py'
$process = Get-CimInstance Win32_Process -Filter ('ProcessId=' + [int]$state.pid) -ErrorAction SilentlyContinue
if (-not $process) { Write-Output 'Chat router is stopped.'; exit 0 }
if ($process.ExecutablePath -ne $python -or $process.CommandLine -notlike ('*"' + $worker + '"*')) { throw 'Process identity mismatch; nothing was stopped.' }
Stop-Process -Id $process.ProcessId -ErrorAction Stop
& $python -B (Join-Path $PSScriptRoot 'chat_router_watchdog.py') --record-stop (Split-Path -Parent $stateFile)
Write-Output 'Chat router stopped. DSH group rejection remains enabled.'
