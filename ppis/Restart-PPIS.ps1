param(
 [ValidateSet('Start','Stop','Restart','Status')][string]$Action='Restart',
 [ValidateSet('All','Memory','Assembly','Embeddings','Inspector')][string]$Component='All',
 [string]$EmbeddingRoot=''
)
$ErrorActionPreference='Stop'
$root=$PSScriptRoot
# Explicit root is for guarded cutover/recovery; the normal controls use the canonical home.
if(-not $embeddingRoot){$embeddingRoot=Join-Path (Split-Path -Parent $root) '.private\ppis\embeddings'}
$entries=@(@{Port=3092;Module='memory'},@{Port=3093;Module='assembly'})
if($Component -eq 'Embeddings'){$entries=@(@{Port=18081;Module='embeddings'})}
elseif($Component -eq 'Inspector'){
 if($Action -notin @('Stop','Status')){throw 'Inspector bulk control supports Stop and Status only.'}
 $registry=Get-Content -LiteralPath (Join-Path (Split-Path -Parent $root) 'config\services.json') -Raw | ConvertFrom-Json
 $address=[uri](@($registry.services | Where-Object id -eq 'ppis-inspector')[0].url)
 if($address.Scheme -ne 'http' -or $address.Host -notin @('127.0.0.1','localhost') -or $address.Port -lt 1){throw 'Invalid Inspector registry address.'}
 $entries=@(@{Port=$address.Port;Module='inspector'})
}
elseif($Component -ne 'All'){$entries=@($entries | Where-Object {$_.Module -eq $Component})}
$found=@{}
# Inspect every selected listener before changing anything. All intentionally excludes shared embeddings.
foreach($e in $entries){
 foreach($listener in @(Get-NetTCPConnection -LocalPort $e.Port -State Listen -ErrorAction SilentlyContinue)){
  $process=Get-CimInstance Win32_Process -Filter "ProcessId=$($listener.OwningProcess)"
  $expected=Join-Path $root ($e.Module+'\server.py')
  $matches=$process -and $process.Name -match '^python(w)?\.exe$' -and $process.CommandLine -match ('(?:^|[\s"])'+[regex]::Escape($expected)+'(?:"|\s|$)')
  if($e.Module -eq 'embeddings'){
   $matches=$process -and $process.ExecutablePath -eq (Join-Path $embeddingRoot 'llama-cpu\llama-server.exe') -and $process.CommandLine -match '--alias\s+nomic-embed-text-v2-moe(?:\s|$)'
  }
  if(-not $matches){throw "Unexpected process on $($e.Port); no changes made."}
  if($found.ContainsKey($e.Module) -and $found[$e.Module].ProcessId -ne $process.ProcessId){throw 'Multiple listener identities; no changes made.'}
  $found[$e.Module]=$process
 }
}
if($Action -eq 'Status'){
 $state=@{};foreach($e in $entries){$state[$e.Module]=$found.ContainsKey($e.Module)}
 $state|ConvertTo-Json -Compress;exit
}
if($Action -in @('Start','Restart') -and $Component -ne 'Embeddings'){
 . (Join-Path $root 'Runtime.ps1')
 $python=$ppisPython
}
if($Action -in @('Start','Restart')){
 $required=if($Component -eq 'Embeddings'){Join-Path $embeddingRoot 'Start-Embeddings.ps1'}else{$python}
 if(-not (Test-Path -LiteralPath $required)){throw 'Installed PPIS launcher is missing.'}
}
if($Action -in @('Stop','Restart')){
 foreach($e in @($entries | Sort-Object Port -Descending)){
  if($found.ContainsKey($e.Module)){
   $admitted=$found[$e.Module]
   $current=Get-CimInstance Win32_Process -Filter "ProcessId=$($admitted.ProcessId)"
   if(-not $current -or $current.CreationDate -ne $admitted.CreationDate -or $current.ExecutablePath -ne $admitted.ExecutablePath -or $current.CommandLine -ne $admitted.CommandLine){throw 'Process identity changed; no stop attempted.'}
   $target=Get-Process -Id $admitted.ProcessId -ErrorAction Stop
   Stop-Process -Id $target.Id -ErrorAction Stop
   if(-not $target.WaitForExit(10000)){throw "Timed out stopping $($e.Module); no replacement started."}
   if(@(Get-NetTCPConnection -LocalPort $e.Port -State Listen -ErrorAction SilentlyContinue).Count){throw "Listener remains for $($e.Module); no stopped state claimed."}
  }
 }
}
$started=@()
foreach($e in $entries){
 if($Action -eq 'Restart' -or ($Action -eq 'Start' -and -not $found.ContainsKey($e.Module))){
  if($e.Module -eq 'embeddings'){
   $child=Start-Process -FilePath 'powershell.exe' -ArgumentList ('-NoProfile -ExecutionPolicy Bypass -File "'+(Join-Path $embeddingRoot 'Start-Embeddings.ps1')+'"') -WorkingDirectory $embeddingRoot -WindowStyle Hidden -PassThru
   $started+=@{component='embeddings';pid=$child.Id;log='embedding.log'}
   continue
  }
  $logs=Join-Path (Split-Path -Parent $root) '.private\ppis\logs'
  New-Item -ItemType Directory -Path $logs -Force | Out-Null
  $stem=$e.Module+'.'+(Get-Date -Format 'yyyyMMdd-HHmmss-fff')
  $oldPythonPath=$env:PYTHONPATH
  try {
   $env:PYTHONPATH=$ppisLibrary
   $child=Start-Process -FilePath $python -ArgumentList ('-u -B "'+(Join-Path $root ($e.Module+'\server.py'))+'"') -WorkingDirectory $root -WindowStyle Hidden -RedirectStandardOutput (Join-Path $logs ($stem+'.stdout.log')) -RedirectStandardError (Join-Path $logs ($stem+'.stderr.log')) -PassThru
   $started+=@{component=$e.Module;pid=$child.Id;log=$stem}
  } finally {$env:PYTHONPATH=$oldPythonPath}
 }
}
@{status=$Action;component=$Component;started=$started;message='Command completed; check status and logs for readiness. Other components unchanged.'}|ConvertTo-Json -Depth 4 -Compress
