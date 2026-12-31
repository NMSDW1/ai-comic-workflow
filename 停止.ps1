$ErrorActionPreference = 'Stop'
$projectRoot = $PSScriptRoot
$pidPath = Join-Path $projectRoot 'server.pid'
if (-not (Test-Path -LiteralPath $pidPath)) { Write-Output '项目没有已记录的运行进程。'; exit 0 }
$serverProcessId = [int][IO.File]::ReadAllText($pidPath).Trim()
$processInfo = Get-CimInstance Win32_Process -Filter ('ProcessId = ' + $serverProcessId)
if (-not $processInfo) { Write-Output '服务已经停止。'; exit 0 }
$expectedScript = Join-Path $projectRoot 'server.js'
if ($processInfo.Name -ne 'node.exe' -or -not $processInfo.CommandLine.Contains($expectedScript)) { throw '进程身份不匹配，未停止任何进程。' }
Stop-Process -Id $serverProcessId
Write-Output ('已停止本项目服务，PID=' + $serverProcessId)
