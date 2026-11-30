[CmdletBinding()]
param()
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$vswhere = Join-Path ${env:ProgramFiles(x86)} 'Microsoft Visual Studio\Installer\vswhere.exe'
$vs = & $vswhere -latest -products '*' -requires Microsoft.VisualStudio.Component.VC.Tools.x86.x64 -property installationPath
if (-not $vs) { throw 'Visual Studio C++ build tools are required; no automatic installation.' }
$version = (Get-Content -LiteralPath (Join-Path $vs 'VC\Auxiliary\Build\Microsoft.VCToolsVersion.default.txt') -Raw).Trim()
$vc = Join-Path $vs "VC\Tools\MSVC\$version"
$sdk = Join-Path ${env:ProgramFiles(x86)} 'Windows Kits\10'
$sdkVersion = Get-ChildItem (Join-Path $sdk 'Include') -Directory |
    Where-Object { $_.Name -match '^\d+\.\d+\.\d+\.\d+$' } |
    Sort-Object { [version]$_.Name } -Descending |
    Where-Object {
        $candidate = $_.Name
        $paths = @('ucrt','shared','um','winrt','cppwinrt' | ForEach-Object { Join-Path $sdk "Include/$candidate/$_" }) +
                 @('ucrt','um' | ForEach-Object { Join-Path $sdk "Lib/$candidate/$_/x64" })
        -not @($paths | Where-Object { -not (Test-Path -LiteralPath $_ -PathType Container) }).Count
    } | Select-Object -First 1 -ExpandProperty Name
if (-not $sdkVersion) { throw 'Install a Windows SDK with x64 libraries and C++/WinRT headers.' }
$compiler = Join-Path $vc 'bin\Hostx64\x64\cl.exe'
$out = Join-Path $root '.dsh-local\screen\build'
New-Item -ItemType Directory -Path $out -Force | Out-Null
$includes = @((Join-Path $vc 'include')) + @('ucrt','shared','um','winrt','cppwinrt' | ForEach-Object { Join-Path $sdk "Include\$sdkVersion\$_" })
$libraries = @((Join-Path $vc 'lib\x64')) + @('ucrt','um' | ForEach-Object { Join-Path $sdk "Lib\$sdkVersion\$_\x64" })
foreach ($p in @($compiler) + $includes + $libraries) { if (-not (Test-Path -LiteralPath $p)) { throw "Missing build input: $p" } }
$source = Join-Path $root 'extensions\screen\native\ScreenCapture.cpp'
$exe = Join-Path $out 'dsh-screen.exe'
$argsList = @('/nologo','/std:c++20','/EHsc','/W4','/O2','/MT','/utf-8','/DUNICODE','/D_UNICODE',"/Fo$out\", "/Fe$exe") + @($includes | ForEach-Object { "/I$_" }) + @($source,'/link') + @($libraries | ForEach-Object { "/LIBPATH:$_" }) + @('windowsapp.lib','d3d11.lib','dxgi.lib','dwmapi.lib','user32.lib','ole32.lib','/DYNAMICBASE','/NXCOMPAT')
& $compiler @argsList
if ($LASTEXITCODE -ne 0) { throw 'Screen helper build failed.' }
[ordered]@{ builtAtUtc=[DateTime]::UtcNow.ToString('o'); sourceSha256=(Get-FileHash -LiteralPath $source -Algorithm SHA256).Hash; executableSha256=(Get-FileHash -LiteralPath $exe -Algorithm SHA256).Hash; compilerVersion=$version; windowsSdk=$sdkVersion; executable='dsh-screen.exe' } | ConvertTo-Json | Set-Content -LiteralPath (Join-Path $out 'build-receipt.json') -Encoding UTF8
Write-Output "Built $exe. No DSH profile, launcher or running service was changed."
