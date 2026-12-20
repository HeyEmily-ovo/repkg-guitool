$ErrorActionPreference = 'Stop'
$projectRoot = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
$dotnetFromRoot = if ($env:DOTNET_ROOT) { Join-Path $env:DOTNET_ROOT 'dotnet.exe' } else { $null }
$dotnetCommand = Get-Command dotnet -ErrorAction SilentlyContinue
$dotnet = if ($dotnetFromRoot -and (Test-Path -LiteralPath $dotnetFromRoot)) {
  $dotnetFromRoot
} elseif ($dotnetCommand) {
  $dotnetCommand.Source
} else {
  throw '未找到 .NET SDK，请安装 .NET 8 SDK 并配置 DOTNET_ROOT 或 PATH'
}
$packageMeta = Get-Content -LiteralPath (Join-Path $projectRoot 'package.json') -Raw | ConvertFrom-Json
$appVersion = $packageMeta.version
if ([string]::IsNullOrWhiteSpace($appVersion)) { throw '无法从 package.json 读取版本号' }
$targetTriple = 'x86_64-pc-windows-msvc'
$sidecarDirectory = Join-Path $projectRoot 'src-tauri\binaries'
$publishDirectory = Join-Path $sidecarDirectory 'publish'
$sidecarPath = Join-Path $sidecarDirectory "repkg-bridge-$targetTriple.exe"
$artifactRoot = Join-Path $projectRoot 'artifacts'
$portableDirectory = Join-Path $artifactRoot "RePKG-GUI-v$appVersion-win-x64-portable"
$zipPath = "$portableDirectory.zip"
$portableSidecarName = 'repkg-bridge.exe'

$env:DOTNET_CLI_TELEMETRY_OPTOUT = '1'
& $dotnet publish (Join-Path $projectRoot 'bridge\RePKG.Bridge\RePKG.Bridge.csproj') `
  --configuration Release --runtime win-x64 --self-contained true `
  -p:PublishSingleFile=true -p:IncludeNativeLibrariesForSelfExtract=true -p:PublishTrimmed=false `
  -p:DebugType=none -p:DebugSymbols=false -p:Deterministic=true `
  --output $publishDirectory
if ($LASTEXITCODE -ne 0) { throw 'Bridge 发布失败' }

Copy-Item -LiteralPath (Join-Path $publishDirectory 'repkg-bridge.exe') -Destination $sidecarPath -Force
Push-Location $projectRoot
try {
  & node (Join-Path $projectRoot 'node_modules\@tauri-apps\cli\tauri.js') build --no-bundle
  if ($LASTEXITCODE -ne 0) { throw 'Tauri 构建失败' }
} finally {
  Pop-Location
}

if (Test-Path -LiteralPath $portableDirectory) { Remove-Item -LiteralPath $portableDirectory -Recurse -Force }
if (Test-Path -LiteralPath $zipPath) { Remove-Item -LiteralPath $zipPath -Force }
New-Item -ItemType Directory -Path $portableDirectory -Force | Out-Null
Copy-Item -LiteralPath (Join-Path $projectRoot 'src-tauri\target\release\repkg-gui.exe') -Destination (Join-Path $portableDirectory 'RePKG GUI.exe')
Copy-Item -LiteralPath $sidecarPath -Destination (Join-Path $portableDirectory $portableSidecarName)
Copy-Item -LiteralPath (Join-Path $projectRoot 'LICENSE') -Destination $portableDirectory
Copy-Item -LiteralPath (Join-Path $projectRoot 'THIRD-PARTY-NOTICES.txt') -Destination $portableDirectory
$expectedPortableFiles = @('RePKG GUI.exe', $portableSidecarName, 'LICENSE', 'THIRD-PARTY-NOTICES.txt')
$actualPortableFiles = @(Get-ChildItem -LiteralPath $portableDirectory -File | Select-Object -ExpandProperty Name)
if ($actualPortableFiles.Count -ne $expectedPortableFiles.Count) {
  throw "便携目录文件数异常：$($actualPortableFiles.Count)"
}
foreach ($expectedFile in $expectedPortableFiles) {
  if ($actualPortableFiles -notcontains $expectedFile) {
    throw "便携目录缺少运行文件：$expectedFile"
  }
}
Compress-Archive -Path (Join-Path $portableDirectory '*') -DestinationPath $zipPath -CompressionLevel Optimal
Get-Item -LiteralPath $zipPath
