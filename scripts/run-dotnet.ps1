$ErrorActionPreference = 'Stop'
$dotnetFromRoot = if ($env:DOTNET_ROOT) { Join-Path $env:DOTNET_ROOT 'dotnet.exe' } else { $null }
$dotnetCommand = Get-Command dotnet -ErrorAction SilentlyContinue
$dotnet = if ($dotnetFromRoot -and (Test-Path -LiteralPath $dotnetFromRoot)) {
  $dotnetFromRoot
} elseif ($dotnetCommand) {
  $dotnetCommand.Source
} else {
  throw '未找到 .NET SDK，请安装 .NET 8 SDK 并配置 DOTNET_ROOT 或 PATH'
}
$env:DOTNET_CLI_TELEMETRY_OPTOUT = '1'
& $dotnet @args
exit $LASTEXITCODE
