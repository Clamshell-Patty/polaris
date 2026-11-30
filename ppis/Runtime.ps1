# Resolve only PPIS's Python environment and Asuna library. No service is started here.
$ppisRuntimeRoot = if ($env:POLARIS_PPIS_RUNTIME) { $env:POLARIS_PPIS_RUNTIME } else { Join-Path (Split-Path -Parent $PSScriptRoot) '.private\ppis\runtime' }
$ppisPython = Join-Path $ppisRuntimeRoot '.venv\Scripts\python.exe'
$ppisLibrary = Join-Path $ppisRuntimeRoot 'asuna\python'
if (-not (Test-Path -LiteralPath $ppisPython) -or -not (Test-Path -LiteralPath (Join-Path $ppisLibrary 'asuna\state.py'))) {
    throw 'Qualified PPIS runtime missing. Build it using deploy/ppis-bootstrap.py; the live services have not been changed.'
}
