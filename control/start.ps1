param([Parameter(Mandatory)][string]$DshRoot,[ValidateSet('Dsh','Strata')][string]$Component)
$ErrorActionPreference='Stop'
$root=Split-Path -Parent $PSScriptRoot
# Compatibility entry: submit once; the controller owns the original visible launcher.
& node.exe (Join-Path $PSScriptRoot 'dsh.mjs') --request $root $DshRoot ('start'+$Component)
if($LASTEXITCODE -ne 0){throw 'Controller request rejected; no direct launch was attempted.'}
