$ErrorActionPreference='Stop'
. (Join-Path $PSScriptRoot 'Component-Processes.ps1')
$root='C:/fixture/original-dsh'
$catalog=[pscustomobject]@{dsh=[pscustomobject]@{cwd=$root};pet=[pscustomobject]@{exe='C:/fixture/pet/electron.exe'};blender=[pscustomobject]@{exe='C:/fixture/blender/blender.exe'};strata=[pscustomobject]@{cwd='C:/fixture/strata'}}
function global:node.exe { param([Parameter(ValueFromRemainingArguments=$true)]$Arguments);$global:LASTEXITCODE=0;if($Arguments -contains '--roots'){@{hostRoot=$root}|ConvertTo-Json -Compress}else{$catalog|ConvertTo-Json -Depth 6 -Compress} }

function Assert($Value,$Message) { if(-not $Value){throw $Message} }
function P($Id,$Parent,$Exe,$Cmd) { [pscustomobject]@{ProcessId=$Id;ParentProcessId=$Parent;ExecutablePath=$Exe;CommandLine=$Cmd;CreationDate=[datetime]'2026-10-04T00:00:00Z'} }
$pet=P 101 0 $catalog.pet.exe 'electron.exe .'
$renderer=P 102 101 $catalog.pet.exe 'electron.exe --type=renderer'
$strata=P 201 0 (Join-Path $catalog.strata.cwd '.venv-serve\Scripts\python.exe') 'python.exe -m serve.server --engine strata'
$dsh=P 301 0 'C:\Windows\System32\WindowsPowerShell\v1.0\powershell.exe' ('powershell.exe -File "'+(Join-Path $root 'scripts\Start-Dsh.ps1')+'" -Provider Strata')
$child=P 302 301 'C:\node\node.exe' ('node.exe "'+(Join-Path $root 'scripts\Start-StrataDsh.mjs')+'" web')
$unrelated=P 401 0 'C:\elsewhere\electron.exe' 'electron.exe .'
$result=Get-ComponentRecords @($pet,$renderer,$strata,$dsh,$child,$unrelated) $catalog $root
Assert ($result.pet.Count -eq 1 -and $result.pet[0].pid -eq 101) 'Only the installed pet main process should match.'
$orphanResult=Get-ComponentRecords @($renderer,$unrelated) $catalog $root
Assert ($orphanResult.pet.Count -eq 1 -and $orphanResult.pet[0].pid -eq 102) 'A leftover pet renderer must remain stoppable after the main process disappears.'
Assert ($result.dsh.Count -eq 1 -and $result.dsh[0].pid -eq 301) 'DSH wrapper must own only its own tree.'
Assert ($result.strata.Count -eq 1 -and $result.strata[0].pid -eq 201) 'Strata must be a separate tree from DSH.'
Assert (-not (Test-ComponentProcess $unrelated 'pet' $catalog $root)) 'Do not match other Electron applications.'
$diagnostic=P 402 0 $dsh.ExecutablePath ('powershell.exe -Command Get-Content '+(Join-Path $root 'scripts\Start-Dsh.ps1'))
Assert (-not (Test-ComponentProcess $diagnostic 'dsh' $catalog $root)) 'A diagnostic mentioning a launch script is not DSH.'
Assert-ProcessIdentity $pet $result.pet[0] 'pet' $catalog $root
$reused=P 101 0 $catalog.pet.exe 'electron.exe .'; $reused.CreationDate=$reused.CreationDate.AddSeconds(1)
$rejected=$false
try { Assert-ProcessIdentity $reused $result.pet[0] 'pet' $catalog $root } catch { $rejected=$true }
Assert $rejected 'Reused PID must be rejected.'
$rejected=$false
try { Assert-ProcessIdentity $strata $result.pet[0] 'pet' $catalog $root } catch { $rejected=$true }
Assert $rejected 'Different component must be rejected.'

# Exercise the real Stop branch with a synthetic process inventory and a
# recording replacement for taskkill. No operating-system mutation is possible.
$global:launchpadFixtureProcesses=@($pet,$renderer,$strata,$dsh,$child,$unrelated)
$global:launchpadFixtureStopped=@()
function Get-CimInstance { param($ClassName,$Filter) if(-not $Filter){return $global:launchpadFixtureProcesses}; $target=[int]($Filter -replace '\D',''); $global:launchpadFixtureProcesses | Where-Object ProcessId -eq $target }
function taskkill.exe { $global:launchpadFixtureStopped+=@($args); $global:LASTEXITCODE=0 }
$originalInput=[Console]::In
try {
    $worker=P 501 0 'C:\fixture\python.exe' 'python.exe "C:\fixture\tts-worker.py"'
    $worker | Add-Member Name 'python.exe'
    $global:launchpadFixtureProcesses+=@($worker)
    $listed=(& (Join-Path $PSScriptRoot 'Component-Processes.ps1') -Action List)|ConvertFrom-Json
    Assert ($listed.speechWorkers -eq 1) 'The shared list must count the existing speech worker.'
    Assert ($listed.dsh.Count -eq 1 -and $listed.strata.Count -eq 1) 'Speech inventory must preserve workload identities.'
    $global:launchpadFixtureProcesses=@($pet,$renderer,$strata,$dsh,$child,$unrelated)
    $listed=(& (Join-Path $PSScriptRoot 'Component-Processes.ps1') -Action List)|ConvertFrom-Json
    Assert ($listed.speechWorkers -eq 0) 'Known absence must produce zero workers.'
    $request=@{component='strata';processes=@($result.strata)} | ConvertTo-Json -Depth 4
    [Console]::SetIn([IO.StringReader]::new($request))
    & (Join-Path $PSScriptRoot 'Component-Processes.ps1') -Action Stop
    Assert (($global:launchpadFixtureStopped -join ' ') -eq '/PID 201 /T /F') 'Stopping Strata must target only its root, never DSH.'
    $global:launchpadFixtureStopped=@(); $global:launchpadFixtureProcesses=@($reused)
    [Console]::SetIn([IO.StringReader]::new((@{component='pet';processes=@($result.pet)} | ConvertTo-Json -Depth 4)))
    $rejected=$false
    try { & (Join-Path $PSScriptRoot 'Component-Processes.ps1') -Action Stop } catch { $rejected=$true }
    Assert ($rejected -and $global:launchpadFixtureStopped.Count -eq 0) 'Changed process identity must never reach taskkill.'
} finally {
    [Console]::SetIn($originalInput)
    Remove-Item Function:\Get-CimInstance,Function:\taskkill.exe,Function:\node.exe
}
Write-Output 'Process fixtures passed: exact installed paths, roots/descendants, Strata-only stop dispatch, unrelated Electron/diagnostics, and PID reuse rejection. No real process was stopped.'
