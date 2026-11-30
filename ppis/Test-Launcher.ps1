param([string]$Launcher=(Join-Path $PSScriptRoot 'Restart-PPIS.ps1'))
$ErrorActionPreference='Stop'
$global:ppisFixtureRoot=Split-Path -Parent $Launcher
$global:ppisFixtureMode='stopped'; $global:ppisFixtureLaunched=@(); $global:ppisFixtureStopped=@()
function Get-NetTCPConnection {param($LocalPort,$State,$ErrorAction) if($global:ppisFixtureMode -ne 'stopped' -and $LocalPort -notin $global:ppisFixtureStopped){[pscustomobject]@{OwningProcess=$LocalPort}}}
function Get-CimInstance {param($ClassName,$Filter) $port=[int]($Filter -replace '\D',''); $module=if($port -eq 3092){'memory'}else{'assembly'}; [pscustomobject]@{ProcessId=$port;Name='python.exe';CreationDate=1;ExecutablePath='fixture-python.exe';CommandLine=if($global:ppisFixtureMode -eq 'foreign'){'other.py'}else{"python $global:ppisFixtureRoot\$module\server.py"}}}
function New-Item {param($ItemType,$Path,[switch]$Force)}
function Get-Process {param($Id,$ErrorAction) $p=[pscustomobject]@{Id=$Id}; $p|Add-Member -MemberType ScriptMethod -Name WaitForExit -Value {param($timeout) return $true}; $p}
function Stop-Process {param($Id,$ErrorAction) $global:ppisFixtureStopped+=@($Id)}
function Start-Process {param($FilePath,$ArgumentList,$WorkingDirectory,$WindowStyle,$RedirectStandardOutput,$RedirectStandardError,[switch]$PassThru)
 if($WindowStyle -ne 'Hidden' -or $ArgumentList -notlike '-u -B *' -or -not $RedirectStandardOutput.EndsWith('.stdout.log') -or -not $RedirectStandardError.EndsWith('.stderr.log')){throw 'Capture contract failed'}
 $global:ppisFixtureLaunched+=@($ArgumentList); [pscustomobject]@{Id=100+$global:ppisFixtureLaunched.Count}
}
$prior=$env:PYTHONPATH
& $launcher -Action Start | Out-Null
if($global:ppisFixtureLaunched.Count -ne 2 -or $env:PYTHONPATH -ne $prior){throw 'Start/env restore failed'}
$global:ppisFixtureMode='running'; $global:ppisFixtureLaunched=@()
& $launcher -Action Start | Out-Null
if($global:ppisFixtureLaunched.Count -ne 0 -or $global:ppisFixtureStopped.Count -ne 0){throw 'Reused running worker changed'}
& $launcher -Action Stop | Out-Null
if(($global:ppisFixtureStopped -join ',') -ne '3093,3092'){throw 'Stop order failed'}
$global:ppisFixtureMode='foreign'; $global:ppisFixtureStopped=@(); $rejected=$false
try { & $launcher -Action Restart | Out-Null } catch { $rejected=$_.Exception.Message -like 'Unexpected process*' }
if(-not $rejected -or $global:ppisFixtureStopped.Count -or $global:ppisFixtureLaunched.Count){throw 'Foreign owner rejection failed'}
$global:ppisFixtureMode='running'; $global:ppisFixtureStopped=@(); $global:ppisFixtureLaunched=@()
& $launcher -Action Restart -Component Assembly | Out-Null
if(($global:ppisFixtureStopped -join ',') -ne '3093' -or $global:ppisFixtureLaunched.Count -ne 1 -or $global:ppisFixtureLaunched[0] -notlike '*assembly*'){throw 'Individual Assembly affected another component'}
$global:ppisFixtureStopped=@();$global:ppisFixtureLaunched=@()
& $launcher -Action Stop -Component Memory | Out-Null
if(($global:ppisFixtureStopped -join ',') -ne '3092' -or $global:ppisFixtureLaunched.Count){throw 'Individual Memory affected another component'}
$ppisPreviousRuntime=$env:POLARIS_PPIS_RUNTIME
$global:ppisFixtureMode='running';$global:ppisFixtureStopped=@();$global:ppisFixtureLaunched=@()
try {
 $env:POLARIS_PPIS_RUNTIME=Join-Path ([System.IO.Path]::GetTempPath()) ('ppis-missing-'+[guid]::NewGuid().ToString('N'))
 $rejected=$false
 try { & $launcher -Action Restart -Component Assembly | Out-Null } catch { $rejected=$_.Exception.Message -like 'Qualified PPIS runtime missing*' }
 if(-not $rejected -or $global:ppisFixtureStopped.Count -or $global:ppisFixtureLaunched.Count){throw 'Missing runtime stopped a live worker'}
} finally {$env:POLARIS_PPIS_RUNTIME=$ppisPreviousRuntime}
'PASS: missing runtime rejected before stopping; individual Memory/Assembly isolation; hidden captured unbuffered startup, environment restored, running services reused, stop ordering, foreign listener rejected before changes.'
