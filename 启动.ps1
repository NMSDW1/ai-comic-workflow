param([switch]$NoBrowser, [ValidateRange(1024,65515)][int]$Port = 8765)
$ErrorActionPreference = 'Stop'
$projectRoot = $PSScriptRoot
$bundledNode = Join-Path $projectRoot 'runtime\node.exe'
$nodeExecutable = $null
if (Test-Path -LiteralPath $bundledNode -PathType Leaf) { $nodeExecutable = $bundledNode }
else {
    $nodeCommand = Get-Command node.exe -ErrorAction SilentlyContinue
    if ($nodeCommand) { $nodeExecutable = $nodeCommand.Source }
}
if (-not $nodeExecutable) { throw '找不到Node.js。请解压完整的Windows64位便携包，或安装Node.js 24后重试。' }
$nodeMajor = & $nodeExecutable -p "Number(process.versions.node.split('.')[0])"
if ($LASTEXITCODE -ne 0 -or [int]$nodeMajor -lt 22) { throw '需要Node.js 22或更高版本；建议使用包内Node.js 24。' }
$pidPath = Join-Path $projectRoot 'server.pid'
$portPath = Join-Path $projectRoot 'server.port'
$serverScript = Join-Path $projectRoot 'server.js'
$health = $null
$selectedPort = $Port
if (Test-Path -LiteralPath $pidPath) {
    $previousProcessId = [int][IO.File]::ReadAllText($pidPath).Trim()
    $previousProcess = Get-CimInstance Win32_Process -Filter ('ProcessId = ' + $previousProcessId)
    if ($previousProcess -and $previousProcess.Name -eq 'node.exe' -and $previousProcess.CommandLine.Contains($serverScript)) {
        if (Test-Path -LiteralPath $portPath) { $selectedPort = [int][IO.File]::ReadAllText($portPath).Trim() }
        try { $candidateHealth = Invoke-RestMethod -Uri ('http://127.0.0.1:' + $selectedPort + '/api/health') -TimeoutSec 2; if ($candidateHealth.pid -eq $previousProcessId -and $candidateHealth.app -eq 'novel-screen-prototype') { $health = $candidateHealth } } catch {}
    }
}
if (-not $health) {
    $selectedPort = 0
    for ($candidatePort = $Port; $candidatePort -lt $Port + 20; $candidatePort++) {
        $probe = [Net.Sockets.TcpListener]::new([Net.IPAddress]::Loopback, $candidatePort)
        try { $probe.Start(); $selectedPort = $candidatePort; break } catch {} finally { $probe.Stop() }
    }
    if (-not $selectedPort) { throw '找不到空闲端口，请通过启动.ps1 -Port指定其他端口。未停止其他程序。' }
    $logsPath = Join-Path $projectRoot 'logs'
    [IO.Directory]::CreateDirectory($logsPath) | Out-Null
    $stamp = Get-Date -Format 'yyyyMMdd-HHmmss-fff'
    $arguments = '"' + $serverScript + '" --port ' + $selectedPort
    Start-Process -FilePath $nodeExecutable -ArgumentList $arguments -WorkingDirectory $projectRoot -WindowStyle Hidden -RedirectStandardOutput (Join-Path $logsPath ($stamp + '-stdout.log')) -RedirectStandardError (Join-Path $logsPath ($stamp + '-stderr.log')) | Out-Null
    for ($attempt = 0; $attempt -lt 20; $attempt++) {
        Start-Sleep -Milliseconds 250
        try { $candidateHealth = Invoke-RestMethod -Uri ('http://127.0.0.1:' + $selectedPort + '/api/health') -TimeoutSec 1; if ($candidateHealth.app -eq 'novel-screen-prototype' -and (Test-Path -LiteralPath $pidPath) -and [IO.File]::ReadAllText($pidPath).Trim() -eq [string]$candidateHealth.pid) { $health = $candidateHealth; break } } catch {}
    }
    if (-not $health) { throw '启动失败，请查看本程序logs目录。' }
}
$address = 'http://127.0.0.1:' + $selectedPort + '/'
Write-Output ('启动成功：' + $address + '，PID=' + $health.pid)
Write-Output ('Node.js：' + $nodeExecutable)
if (-not $NoBrowser) { Start-Process $address }
