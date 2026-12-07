$ErrorActionPreference = 'Stop'
$taskRoot = [System.IO.Path]::GetFullPath((Join-Path $PSScriptRoot '..'))
Set-Location -LiteralPath $taskRoot
$env:PANNRUM_DESKTOP_DATA = Join-Path $taskRoot ('.tmp/native-host-' + [guid]::NewGuid().ToString())
$env:WEBVIEW2_USER_DATA_FOLDER = $env:PANNRUM_DESKTOP_DATA + '-webview'
$portProbe = [System.Net.Sockets.TcpListener]::new([System.Net.IPAddress]::Loopback, 0)
$portProbe.Start()
$port = $portProbe.LocalEndpoint.Port
$portProbe.Stop()
$env:WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS = "--remote-debugging-port=$port"
$env:PANNRUM_NATIVE_CDP = "http://127.0.0.1:$port"
$nativeProcess = Start-Process -FilePath (Join-Path $taskRoot 'desktop-dist/Pannrum/Pannrum.exe') -WindowStyle Hidden -PassThru
try {
  node --test --test-name-pattern='packaged Tauri' tests/host/canvas.test.mjs
  if ($LASTEXITCODE -ne 0) { throw 'The packaged Pannrum test failed.' }
  if ($nativeProcess.HasExited) { throw 'Closing the plugin also closed Pannrum.' }
} finally {
  if (-not $nativeProcess.HasExited) {
    $null = $nativeProcess.CloseMainWindow()
    if (-not $nativeProcess.WaitForExit(4000)) {
      Stop-Process -Id $nativeProcess.Id -ErrorAction SilentlyContinue
    }
  }
}
