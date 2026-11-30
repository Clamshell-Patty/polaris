$ErrorActionPreference='Stop'
$sdk=Join-Path $PSScriptRoot 'vendor\Microsoft.Web.WebView2'
$bin=Join-Path $PSScriptRoot 'bin'
New-Item -ItemType Directory -Path $bin -Force | Out-Null
foreach($name in @('Microsoft.Web.WebView2.Core.dll','Microsoft.Web.WebView2.WinForms.dll')) {
    Copy-Item -LiteralPath (Join-Path $sdk "lib\net462\$name") -Destination $bin
}
Copy-Item -LiteralPath (Join-Path $sdk 'runtimes\win-x64\native\WebView2Loader.dll') -Destination $bin
& "$env:WINDIR\Microsoft.NET\Framework64\v4.0.30319\csc.exe" /nologo /target:winexe /platform:x64 /win32icon:"$PSScriptRoot\Polaris.ico" /out:"$bin\Polaris.exe" /r:"$env:WINDIR\Microsoft.NET\Framework64\v4.0.30319\Microsoft.VisualBasic.dll" /r:System.Security.dll /r:System.Windows.Forms.dll /r:System.Drawing.dll /r:System.Web.Extensions.dll /r:"$bin\Microsoft.Web.WebView2.Core.dll" /r:"$bin\Microsoft.Web.WebView2.WinForms.dll" (Join-Path $PSScriptRoot 'Program.cs') (Join-Path $PSScriptRoot 'DshBrowser.cs') (Join-Path $PSScriptRoot 'MemorySea.cs') (Join-Path $PSScriptRoot 'PpisPanel.cs') (Join-Path $PSScriptRoot 'LifecyclePanel.cs') (Join-Path $PSScriptRoot 'PhoneConnection.cs')
if($LASTEXITCODE -ne 0){throw 'Desktop compile failed'}
