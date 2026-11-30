# Retained desktop entry: delegate to the configured desktop.
[CmdletBinding()]
param()
$ErrorActionPreference='Stop'
$hostRoot=Split-Path -Parent (Split-Path -Parent $PSScriptRoot)
$polarisRoot=$env:POLARIS_ROOT
if(-not $polarisRoot){$polarisRoot=(Get-Content -LiteralPath (Join-Path $hostRoot '.dsh-local\launchpad\polaris-root.json') -Raw -Encoding UTF8|ConvertFrom-Json).root}
if(-not $polarisRoot -or -not [IO.Path]::IsPathRooted($polarisRoot)){throw 'Configured desktop root is unavailable.'}
$entry=Join-Path $polarisRoot 'Start-Polaris.cmd'
if(-not (Test-Path -LiteralPath $entry -PathType Leaf)){throw 'Configured desktop entry is unavailable.'}
& $entry
if($LASTEXITCODE -ne 0){throw 'Configured desktop entry failed.'}
