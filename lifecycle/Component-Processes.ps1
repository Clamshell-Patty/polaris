[CmdletBinding()]
param([ValidateSet('List','Stop')][string]$Action='List')
$ErrorActionPreference='Stop'

function Test-ComponentProcess($Process, [string]$Component, $Catalog, [string]$Root) {
    $exe=[string]$Process.ExecutablePath
    $cmd=[string]$Process.CommandLine
    if (-not $exe -or -not $cmd) { return $false }
    # Include orphan renderers as roots if the main pet process has vanished.
    if ($Component -eq 'pet') { return $exe -ieq $Catalog.pet.exe }
    if ($Component -eq 'blender') { return $exe -ieq $Catalog.blender.exe }
    if ($Component -eq 'strata') {
        return $exe -ieq (Join-Path $Catalog.strata.cwd '.venv-serve\Scripts\python.exe') -and $cmd -match '(?i)(?:^|\s)-m\s+serve\.server(?:\s|$)'
    }
    if ($Component -eq 'dsh') {
        $entries=@((Join-Path $Root 'scripts\Start-Dsh.ps1'),(Join-Path $Root 'scripts\Start-StrataDsh.mjs'),(Join-Path $Root 'node_modules\@deepseek-ai\dsh\lib\bin.js'))
        foreach ($entry in $entries) {
            $normalized=$cmd.Replace('/','\')
            # Require an actual entrypoint, never a script path mentioned in -Command/-e.
            $prefix='(?i)^\s*(?:"[^"]+"|\S+)\s+'
            $leaf=[IO.Path]::GetFileName($exe)
            if ($leaf -in @('powershell.exe','pwsh.exe')) {
                $prefix+='(?:(?:-NoProfile|-NonInteractive|-STA|-NoLogo)\s+|-WindowStyle\s+\w+\s+|-ExecutionPolicy\s+\w+\s+)*-File\s+'
            } elseif ($leaf -ne 'node.exe') { continue }
            if ($normalized -match ($prefix+'"?'+[regex]::Escape($entry)+'"?(?:\s|$)')) { return $true }
        }
    }
    return $false
}
function Get-ComponentRecords($Processes, $Catalog, [string]$Root) {
    $result=@{}
    foreach ($component in @('dsh','strata','pet','blender')) {
        $matches=@($Processes | Where-Object { Test-ComponentProcess $_ $component $Catalog $Root })
        $ids=@($matches | ForEach-Object { [int]$_.ProcessId })
        # Only the highest matched root of each tree is a stop target.
        $result[$component]=@($matches | Where-Object {
            $parent=[int]$_.ParentProcessId; $seen=@{}
            while ($parent -gt 0 -and -not $seen.ContainsKey($parent)) {
                if ($parent -in $ids) { return $false }
                $seen[$parent]=$true
                $ancestor=$Processes | Where-Object ProcessId -eq $parent | Select-Object -First 1
                if (-not $ancestor) { break }; $parent=[int]$ancestor.ParentProcessId
            }
            return $true
        } | ForEach-Object { [pscustomobject]@{pid=[int]$_.ProcessId; created=$_.CreationDate.ToUniversalTime().Ticks.ToString()} })
    }
    return $result
}
function Assert-ProcessIdentity($Current, $Expected, $Component, $Catalog, $Root) {
    if (-not $Current -or [int]$Current.ProcessId -ne [int]$Expected.pid -or
        $Current.CreationDate.ToUniversalTime().Ticks.ToString() -cne [string]$Expected.created -or
        -not (Test-ComponentProcess $Current $Component $Catalog $Root)) { throw 'Process identity changed; refresh status before trying again.' }
}

if ($MyInvocation.InvocationName -eq '.') { return }
$catalog=(& node.exe (Join-Path $PSScriptRoot 'entries.mjs') --catalog)|ConvertFrom-Json
if($LASTEXITCODE -ne 0){throw 'Process definitions unavailable'}
$root=$catalog.dsh.cwd
if ($Action -eq 'List') {
    $processes=@(Get-CimInstance Win32_Process)
    $records=Get-ComponentRecords $processes $catalog $root
    $records.speechWorkers=@($processes | Where-Object { $_.Name -match '^python(w)?\.exe$' -and $_.CommandLine -match '[\\/]tts-worker\.py(?:[" ]|$)' }).Count
    $records | ConvertTo-Json -Depth 5 -Compress
} else {
    $request=[Console]::In.ReadToEnd() | ConvertFrom-Json
    if ($request.component -notin @('dsh','strata','pet','blender') -or @($request.processes).Count -eq 0) { throw 'No verified component was selected.' }
    foreach ($expected in @($request.processes)) {
        if ([int]$expected.pid -le 0) { throw 'Invalid process identity.' }
        $current=Get-CimInstance Win32_Process -Filter ('ProcessId = '+[int]$expected.pid)
        if (-not $current) { continue }
        Assert-ProcessIdentity $current $expected $request.component $catalog $root
        & taskkill.exe /PID ([int]$expected.pid) /T /F | Out-Null
        if ($LASTEXITCODE -ne 0 -and (Get-Process -Id ([int]$expected.pid) -ErrorAction SilentlyContinue)) { throw 'The selected process could not be stopped.' }
    }
}
