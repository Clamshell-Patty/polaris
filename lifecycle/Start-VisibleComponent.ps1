[CmdletBinding()]
param([ValidateSet('Dsh','Strata')][string]$Component, [ValidateSet('Strata','LmStudio')][string]$Provider='Strata', [string]$PipeName, [switch]$Phone, [switch]$Blender)
$ErrorActionPreference='Stop'
$roots=(& node.exe (Join-Path $PSScriptRoot 'entries.mjs') --roots)|ConvertFrom-Json
if($LASTEXITCODE -ne 0){throw 'Controller roots unavailable'}
$entry=Join-Path $PSScriptRoot 'Component-Console.ps1'
$arguments='-NoProfile -ExecutionPolicy Bypass -File "'+$entry+'" -Component '+$Component+' -Provider '+$Provider
if ($PipeName) { if ($PipeName -notmatch '^dsh-launchpad-[a-f0-9-]{36}$') { throw 'Invalid local pipe name' }; $arguments+=' -PipeName '+$PipeName }
if ($Phone) { $arguments+=' -Phone' }
if ($Blender) { $arguments+=' -Blender' }
$child=Start-Process -FilePath (Join-Path $env:SystemRoot 'System32\WindowsPowerShell\v1.0\powershell.exe') -ArgumentList $arguments -WorkingDirectory $roots.hostRoot -WindowStyle Normal -PassThru
$child.WaitForExit()
exit $child.ExitCode
