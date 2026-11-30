$ErrorActionPreference='Stop'
$entry=Join-Path $PSScriptRoot 'Restart-PPIS.ps1'
$global:polarisStopFixture=@{};
$global:polarisStopFixture.stops=@();$global:polarisStopFixture.reads=0;$global:polarisStopFixture.mode='valid';$global:polarisStopFixture.exitOK=$true
$registry=Get-Content -LiteralPath (Join-Path (Split-Path -Parent $PSScriptRoot) 'config\services.json') -Raw | ConvertFrom-Json
$global:polarisStopFixture.ports=@{};foreach($pair in @(@('ppis-memory','memory'),@('ppis-assembly','assembly'),@('ppis-inspector','inspector'),@('embeddings','embeddings'))){$global:polarisStopFixture.ports[([uri](@($registry.services | Where-Object id -eq $pair[0])[0].url)).Port]=$pair[1]}
$global:polarisStopFixture.embeddingRoot=Join-Path $env:TEMP 'synthetic-embedding-home'
# Shadow every process operation; this suite cannot touch a real listener or process.
function Get-NetTCPConnection {param($LocalPort,$State,$ErrorAction)
 if($global:polarisStopFixture.mode -eq 'absent' -or $global:polarisStopFixture.stops.Count -gt 0){return @()}
 $global:polarisStopFixture.module=$global:polarisStopFixture.ports[[int]$LocalPort]
 [pscustomobject]@{OwningProcess=424242}
}
function Get-CimInstance {param($ClassName,$Filter)
 $global:polarisStopFixture.reads++
 $module=$global:polarisStopFixture.module;$exe=Join-Path $env:TEMP 'synthetic-python\python.exe';$command='python "'+(Join-Path $PSScriptRoot ($module+'\server.py'))+'"'
 if($module -eq 'embeddings'){$exe=Join-Path $global:polarisStopFixture.embeddingRoot 'llama-cpu\llama-server.exe';$command='"'+$exe+'" --alias nomic-embed-text-v2-moe'}
 if($global:polarisStopFixture.mode -eq 'suffix'){$command=$command.Replace('server.py','server.py.unrelated')}
 if($global:polarisStopFixture.mode -eq 'foreign' -or ($global:polarisStopFixture.mode -eq 'foreign-second' -and $module -eq 'assembly')){$exe=Join-Path $env:TEMP 'unrelated\other.exe';$command='unrelated';}
 $created=if($global:polarisStopFixture.mode -eq 'reused' -and $global:polarisStopFixture.reads -gt 1){'different'}else{'synthetic-created'}
 [pscustomobject]@{ProcessId=424242;Name=if($module -eq 'embeddings'){'llama-server.exe'}else{'python.exe'};ExecutablePath=$exe;CommandLine=$command;CreationDate=$created}
}
function Get-Process {param($Id,$ErrorAction)
 $p=[pscustomobject]@{Id=$Id};$p|Add-Member -MemberType ScriptMethod -Name WaitForExit -Value {param($timeout) $global:polarisStopFixture.exitOK};$p
}
function Stop-Process {param($Id,$ErrorAction) $global:polarisStopFixture.stops+=@($Id)}
function Check([bool]$condition,[string]$message){if(-not $condition){throw $message}}
function Run([string]$component,[string]$mode='valid'){
 $global:polarisStopFixture.mode=$mode;$global:polarisStopFixture.stops=@();$global:polarisStopFixture.reads=0
 & $entry -Action Stop -Component $component -EmbeddingRoot $global:polarisStopFixture.embeddingRoot | ConvertFrom-Json
}
function Rejected([scriptblock]$operation,[string]$match){
 $caught=$false;try{& $operation|Out-Null}catch{if($_.Exception.Message -notmatch $match){throw};$caught=$true};Check $caught ('Expected rejection: '+$match)
}
foreach($component in @('Memory','Assembly','Inspector','Embeddings')){
 $result=Run $component;Check ($result.status -eq 'Stop') 'Missing stop completion';Check ($global:polarisStopFixture.stops.Count -eq 1) 'Exact admitted process not stopped once'
 Run $component 'absent'|Out-Null;Check ($global:polarisStopFixture.stops.Count -eq 0) 'Already absent target mutated'
 Rejected {Run $component 'foreign'} 'Unexpected process';Check ($global:polarisStopFixture.stops.Count -eq 0) 'Foreign process stopped'
}
Rejected {Run Inspector 'suffix'} 'Unexpected process';Check ($global:polarisStopFixture.stops.Count -eq 0) 'Partial script-name match admitted'
Rejected {Run All 'foreign-second'} 'Unexpected process';Check ($global:polarisStopFixture.stops.Count -eq 0) 'Preflight mutated before checking all listeners'
Rejected {Run Inspector 'reused'} 'identity changed';Check ($global:polarisStopFixture.stops.Count -eq 0) 'Reused PID stopped'
$global:polarisStopFixture.exitOK=$false;Rejected {Run Inspector} 'Timed out stopping';$global:polarisStopFixture.exitOK=$true
Rejected {& $entry -Action Start -Component Inspector} 'Stop and Status only'
Write-Host 'PASS: exact PPIS process admission, four component stops, absent idempotence, foreign/partial/reused identities blocked, all-listener preflight, exit failure and Inspector start rejected; no real processes touched.'
Remove-Variable -Name polarisStopFixture -Scope Global
