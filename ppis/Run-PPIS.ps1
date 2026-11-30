param([Parameter(Mandatory=$true)][ValidateSet('Memory','Assembly','Inspector')][string]$Component)
$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot 'Runtime.ps1')
$ppisPreviousPath = $env:PYTHONPATH
try {
    $env:PYTHONPATH = $ppisLibrary
    & $ppisPython -u -B (Join-Path $PSScriptRoot ($Component.ToLowerInvariant()+'\server.py'))
    if ($LASTEXITCODE -ne 0) { throw "PPIS $Component exited with code $LASTEXITCODE" }
} finally { $env:PYTHONPATH = $ppisPreviousPath }
