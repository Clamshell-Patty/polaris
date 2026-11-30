param([string]$DshRoot,[ValidateSet('Status','StartRouter','StopRouter','StopSnowLuma','CheckSnowLuma')][string]$Action='Status')
$ErrorActionPreference='Stop'
$codeRoot=Join-Path (Split-Path -Parent $PSScriptRoot) 'lifecycle'
$catalog=(& node.exe (Join-Path $codeRoot 'entries.mjs') --catalog)|ConvertFrom-Json
if($LASTEXITCODE -ne 0){throw 'Registry launch definitions unavailable'}
. (Join-Path $codeRoot 'ChatRouter-Controls.ps1')
if($Action -eq 'Status'){
 $router=Get-ChatRouterView $catalog.chatRouter
 $snow=@{state='OFF';detail='Not started / no previous Launchpad check'}
 $file=Join-Path $catalog.tulpa.cwd '.launchpad\status.json'
 if(Test-Path -LiteralPath $file){$receipt=Get-Content -LiteralPath $file -Raw|ConvertFrom-Json
  $snow.detail='Last check: '+$receipt.message+' ('+$receipt.checked_at+')'
  $snow.state=if($receipt.phase -eq 'error'){'ERROR'}elseif($receipt.phase -eq 'ready'){'RDY'}else{'LOADING'}
  $process=Get-CimInstance Win32_Process -Filter ('ProcessId='+[int]$receipt.snow_pid) -ErrorAction SilentlyContinue
  if(-not $process -or $process.CommandLine -notlike ('*'+$catalog.tulpa.cwd+'\snowluma\index.mjs*') -or ([DateTimeOffset]$process.CreationDate).ToUnixTimeSeconds() -gt ([double]$receipt.updated+2)){$snow.state='OFF';$snow.detail='SnowLuma stopped. '+$snow.detail}
 }
 @{router=@{state=$(if($router.Text -eq 'Connected to QQ'){'RDY'}elseif(-not $router.Running){'OFF'}elseif($router.Text -like 'Blocked*'){'ERROR'}else{'CAUTION'});detail=$router.Text};snowluma=$snow}|ConvertTo-Json -Depth 5 -Compress
 return
}
$resolver=Join-Path $codeRoot 'entries.mjs'
if($Action -in @('StartRouter','StopRouter')){
 $child=Start-ChatRouterControl $resolver $(if($Action -eq 'StartRouter'){'Start'}else{'Stop'})
 if(-not $child.WaitForExit(110000)){throw 'Existing router helper is still running. Check its Launchpad log.'}
 if($child.ExitCode -ne 0){throw 'Existing router helper failed. Check .chat-router/launchpad.stderr.log.'}
}elseif($Action -eq 'StopSnowLuma'){
 $entry=(& node.exe $resolver --resolve Tulpa)|ConvertFrom-Json
 if($LASTEXITCODE -ne 0){throw 'SnowLuma entry unavailable'}
 & powershell.exe -NoProfile -ExecutionPolicy RemoteSigned -File (Join-Path $entry.cwd 'scripts\Manage-QQStack.ps1') -Component tulpa-snowluma -Action stop | Out-Null
 if($LASTEXITCODE -ne 0){throw 'SnowLuma stop failed'}
}else{
 $entry=(& node.exe $resolver --resolve Tulpa)|ConvertFrom-Json
 if($LASTEXITCODE -ne 0){throw 'Tulpa entry unavailable'}
 & powershell.exe -NoProfile -ExecutionPolicy RemoteSigned -File $entry.entry | Out-Null
 if($LASTEXITCODE -ne 0){throw 'Existing Tulpa/SnowLuma check failed. Check its last-check receipt.'}
}
@{ok=$true}|ConvertTo-Json -Compress
