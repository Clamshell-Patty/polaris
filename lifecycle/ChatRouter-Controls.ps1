function Get-ChatRouterView([object]$Launch) {
    $RouterRoot = [string]$Launch.dataRoot
    $worker = [string](@($Launch.required)[0])
    $python = [string]$Launch.python
    foreach ($file in @($RouterRoot, $worker, $python)) {
        if (-not $file -or -not [IO.Path]::IsPathRooted($file)) { throw 'QQ status paths unavailable.' }
    }
    $result = @{ Text='Stopped'; Running=$false }
    $statusFile = Join-Path $RouterRoot '.chat-router\status.json'
    if (-not (Test-Path -LiteralPath $statusFile)) { return $result }
    $receipt = Get-Content -LiteralPath $statusFile -Raw -Encoding UTF8 | ConvertFrom-Json
    $age=[DateTimeOffset]::Now.ToUnixTimeSeconds()-[double]$receipt.at
    if ($receipt.watchdog -and $age -ge 60) { $result.Text += ' (watchdog: router_silent)' }
    $process = Get-CimInstance Win32_Process -Filter ('ProcessId=' + [int]$receipt.pid) -ErrorAction Stop
    if (-not $process -or $process.ExecutablePath -ne $python -or $process.CommandLine -notlike ('*"' + $worker + '"*')) { return $result }
    if (([DateTimeOffset]$process.CreationDate).ToUnixTimeSeconds() -gt ([double]$receipt.at + 2)) { return $result }
    $result.Running = $true
    if ([DateTimeOffset]::Now.ToUnixTimeSeconds() - [double]$receipt.at -gt 20) {
        $result.Text = if ($receipt.watchdog -and $age -ge 60) { 'Process running; watchdog: router_silent' } else { 'Process running; status is stale' }
        return $result
    }
    $result.Text = switch ($receipt.state) {
        'ready' { 'Connected to QQ' }
        'connecting' { 'Connecting to QQ...' }
        'disconnected' { 'Disconnected; retrying...' }
        'blocked-config-changed' { 'Blocked: routing configuration changed' }
        'blocked' { 'Blocked: check router configuration' }
        default { 'Starting / stopping' }
    }
    if ($receipt.watchdog) {
        $alarms=@($receipt.watchdog.alarms.PSObject.Properties | Where-Object { $_.Value -gt 0 } | ForEach-Object { $_.Name })
        if ($receipt.watchdog.recording_errors -gt 0 -and 'recording_error' -notin $alarms) { $alarms += 'recording_error' }
        if ($alarms.Count) { $result.Text += ' (watchdog: ' + ($alarms -join ', ') + ')' }
    }
    return $result
}

function Start-ChatRouterControl([string]$Resolver, [ValidateSet('Start','Stop')][string]$Action) {
    $component = if ($Action -eq 'Stop') { 'ChatRouterStop' } else { 'ChatRouter' }
    $resolved = & node.exe $Resolver --resolve $component
    if ($LASTEXITCODE -ne 0) { throw 'Chat router entry is unavailable.' }
    $entry = $resolved | ConvertFrom-Json
    $catalogJson = & node.exe $Resolver --catalog
    if ($LASTEXITCODE -ne 0) { throw 'QQ data path unavailable.' }
    $dataRoot = [string](($catalogJson | ConvertFrom-Json).chatRouter.dataRoot)
    if (-not $dataRoot -or -not [IO.Path]::IsPathRooted($dataRoot)) { throw 'QQ data path unavailable.' }
    $logs = Join-Path $dataRoot '.chat-router'
    if (-not (Test-Path -LiteralPath $logs -PathType Container)) { throw 'Existing QQ log folder unavailable; no empty fallback.' }
    $child = Start-Process -FilePath (Join-Path $env:SystemRoot 'System32\WindowsPowerShell\v1.0\powershell.exe') -ArgumentList @('-NoProfile','-WindowStyle','Hidden','-ExecutionPolicy','RemoteSigned','-File',('"'+$entry.entry+'"')) -WorkingDirectory $entry.cwd -WindowStyle Hidden -PassThru -RedirectStandardOutput (Join-Path $logs 'launchpad.stdout.log') -RedirectStandardError (Join-Path $logs 'launchpad.stderr.log')
    $null = $child.Handle
    return $child
}
