[CmdletBinding()]
param([ValidateSet('Dsh','Strata')][string]$Component, [ValidateSet('Strata','LmStudio')][string]$Provider='Strata', [string]$PipeName, [switch]$Phone, [switch]$Blender)
$ErrorActionPreference='Stop'
$Host.UI.RawUI.WindowTitle="AI Launchpad - $Component"
[Console]::OutputEncoding=New-Object Text.UTF8Encoding($false)
$pipe=$null; $writer=$null
try {
 $node=(Get-Command node.exe -ErrorAction Stop).Source
 $resolved=& $node (Join-Path $PSScriptRoot 'entries.mjs') --resolve $Component
 if ($LASTEXITCODE -ne 0) { throw 'Launch entry resolution failed; check registry launch references and the canonical entries reader.' }
 $target=$resolved | ConvertFrom-Json
 if ($Component -eq 'Strata') {
  Set-Location -LiteralPath $target.cwd
  & $target.entry
  if ($LASTEXITCODE -ne 0) { throw "Strata start entry exited with code $LASTEXITCODE." }
 } else {
  if ($PipeName -notmatch '^dsh-launchpad-[a-f0-9-]{36}$') { throw 'Invalid local pipe name' }
  $pipe=New-Object IO.Pipes.NamedPipeClientStream('.', $PipeName, [IO.Pipes.PipeDirection]::Out)
  $pipe.Connect(10000); $writer=New-Object IO.StreamWriter($pipe, (New-Object Text.UTF8Encoding($false))); $writer.AutoFlush=$true
  Set-Location -LiteralPath $target.cwd
  $options=@{Provider=$Provider;NoOpen=$true}
  if ($Provider -eq 'Strata') { $options.EnableCloudTools=$true } else { $options.LmStudioOnDemand=$true }
  if ($Phone) {
   $catalog=(& node.exe (Join-Path $PSScriptRoot 'entries.mjs') --catalog)|ConvertFrom-Json
   if($LASTEXITCODE -ne 0){throw 'Phone launch settings unavailable'}
   $trustedHost=[string]$catalog.phone.hostname
   if ($trustedHost -notmatch '^(?=.{1,253}$)[a-zA-Z0-9](?:[a-zA-Z0-9.-]*[a-zA-Z0-9])?$') { throw 'The external launch catalog must supply a valid phone hostname.' }
   $options.TrustedHost=$trustedHost
  }
  if ($Blender) { $options.EnableBlender=$true }
  # Keep native stderr on the visible console. Merging it into this pipeline in
  # Windows PowerShell turns harmless native warnings into terminating errors.
  & $target.entry @options | ForEach-Object {
   $line=$_.ToString(); [Console]::WriteLine($line)
   # Only the local startup link travels over this private in-memory pipe.
   # Console output stays visible; no token-bearing transcript is written.
   if ($line -match '^dsh web: http://127\.0\.0\.1:3080/') { $writer.WriteLine($line) }
  }
 }
} catch {
 $message=$_.Exception.Message -replace 'https?://\S*\?token=\S+', '[private startup link]'
 [Console]::Error.WriteLine($message)
 @{component=$Component;error=$message;at=[DateTime]::UtcNow.ToString('o')} | ConvertTo-Json | Set-Content -LiteralPath (Join-Path $root '.dsh-local\launchpad\console-error.json') -Encoding UTF8
 exit 1
} finally { if ($writer) {$writer.Dispose()}; if ($pipe) {$pipe.Dispose()} }
