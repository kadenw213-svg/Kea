# For a PC with no Node: prints the path of Kea's service program, which can run the MCP server itself.
# When Kea's service isn't installed yet, it is downloaded from Kea's GitHub releases, checked against the release's
# own checksum, and installed quietly first. Only the path goes to the output; everything else goes to the error stream.
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
$keaHome = if ($env:KEA_HOME) { $env:KEA_HOME } else { Join-Path $env:LOCALAPPDATA 'KeaConnector' }
$releases = if ($env:KEA_RELEASE_URL) { $env:KEA_RELEASE_URL } else { 'https://github.com/kadenw213-svg/kea/releases/latest/download' }

function Get-KeaExe {
  $f = Join-Path $keaHome 'install.json'
  if (Test-Path $f) {
    try {
      $exe = (Get-Content $f -Raw | ConvertFrom-Json).exe
      if ($exe -and (Test-Path $exe)) { return $exe }
    } catch {}
  }
  foreach ($dir in 'kea-connector', 'Kea Connector') {
    $exe = Join-Path (Join-Path (Join-Path $env:LOCALAPPDATA 'Programs') $dir) 'Kea Connector.exe'
    if (Test-Path $exe) { return $exe }
  }
  return $null
}

$exe = Get-KeaExe
if (-not $exe) {
  try {
    [Console]::Error.WriteLine('[kea] Downloading Kea''s service (first use).')
    [Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
    $dir = Join-Path $keaHome 'updates'
    New-Item -ItemType Directory -Force $dir | Out-Null
    $meta = Invoke-RestMethod -Uri "$releases/kea-update.json" -UseBasicParsing
    $setup = Join-Path $dir 'Kea-Setup.exe'
    Invoke-WebRequest -Uri "$releases/$($meta.file)" -OutFile $setup -UseBasicParsing
    $sha = [Security.Cryptography.SHA512]::Create()
    $stream = [IO.File]::OpenRead($setup)
    try { $sum = [Convert]::ToBase64String($sha.ComputeHash($stream)) } finally { $stream.Close() }
    if ($sum -ne $meta.sha512) {
      Remove-Item $setup -Force
      throw 'The download did not match the release''s checksum.'
    }
    [Console]::Error.WriteLine('[kea] Installing Kea''s service.')
    Start-Process -FilePath $setup -ArgumentList '/S' -Wait
    $exe = Get-KeaExe
  } catch {
    [Console]::Error.WriteLine("[kea] $($_.Exception.Message)")
    exit 1
  }
}
if ($exe) { Write-Output $exe; exit 0 }
exit 1
