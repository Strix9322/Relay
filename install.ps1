# Relay one-line Windows installer:
#   irm https://raw.githubusercontent.com/Strix9322/Relay/main/install.ps1 | iex
$ErrorActionPreference = 'Stop'
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12

$Repo = 'Strix9322/Relay'
$AssetUrl = "https://github.com/$Repo/releases/latest/download/Relay-win-x64.zip"
$InstallDir = Join-Path $env:LOCALAPPDATA 'Programs\Relay'
$TempRoot = Join-Path ([IO.Path]::GetTempPath()) ("relay-install-" + [Guid]::NewGuid().ToString('N').Substring(0, 8))
$ZipPath = Join-Path $TempRoot 'Relay-win-x64.zip'
$StageDir = Join-Path $TempRoot 'stage'

function New-Shortcut {
  param([string]$LinkPath, [string]$TargetPath, [string]$WorkDir)
  $shell = New-Object -ComObject WScript.Shell
  $shortcut = $shell.CreateShortcut($LinkPath)
  $shortcut.TargetPath = $TargetPath
  $shortcut.WorkingDirectory = $WorkDir
  $shortcut.IconLocation = "$TargetPath,0"
  $shortcut.Description = 'Relay — AI desktop workspace'
  $shortcut.Save()
}

try {
  Write-Host 'Installing Relay...' -ForegroundColor Cyan
  New-Item -ItemType Directory -Path $StageDir -Force | Out-Null

  Write-Host "Downloading latest release from $AssetUrl" -ForegroundColor DarkGray
  $curl = Get-Command curl.exe -ErrorAction SilentlyContinue
  if ($curl) {
    & $curl.Source -fSL --retry 3 --progress-bar $AssetUrl -o $ZipPath
    if ($LASTEXITCODE -ne 0) { throw "Download failed (HTTP error). Make sure a GitHub Release has been published for $Repo." }
  } else {
    $ProgressPreference = 'SilentlyContinue'
    Invoke-WebRequest -Uri $AssetUrl -OutFile $ZipPath -UseBasicParsing
  }

  Write-Host 'Extracting archive...' -ForegroundColor DarkGray
  $tar = Get-Command tar.exe -ErrorAction SilentlyContinue
  if ($tar) {
    & $tar.Source -xf $ZipPath -C $StageDir
    if ($LASTEXITCODE -ne 0) { Expand-Archive -Path $ZipPath -DestinationPath $StageDir -Force }
  } else {
    Expand-Archive -Path $ZipPath -DestinationPath $StageDir -Force
  }

  $exe = Get-ChildItem -Path $StageDir -Filter 'Relay.exe' -Recurse -File | Select-Object -First 1
  if (-not $exe) { throw 'Relay.exe was not found inside the downloaded archive.' }
  $sourceRoot = $exe.Directory.FullName

  $running = Get-Process -Name 'Relay' -ErrorAction SilentlyContinue
  if ($running) {
    Write-Host 'Closing running Relay instance...' -ForegroundColor DarkGray
    $running | Stop-Process -Force -ErrorAction SilentlyContinue
    Start-Sleep -Milliseconds 800
  }

  if (Test-Path $InstallDir) {
    Remove-Item -Path $InstallDir -Recurse -Force
  }
  New-Item -ItemType Directory -Path (Split-Path $InstallDir -Parent) -Force | Out-Null
  Move-Item -Path $sourceRoot -Destination $InstallDir

  $targetExe = Join-Path $InstallDir 'Relay.exe'
  $startMenu = Join-Path $env:APPDATA 'Microsoft\Windows\Start Menu\Programs\Relay.lnk'
  New-Shortcut -LinkPath $startMenu -TargetPath $targetExe -WorkDir $InstallDir

  $desktopDir = [Environment]::GetFolderPath('Desktop')
  if ($desktopDir -and (Test-Path $desktopDir)) {
    New-Shortcut -LinkPath (Join-Path $desktopDir 'Relay.lnk') -TargetPath $targetExe -WorkDir $InstallDir
  }

  Write-Host "Relay installed to $InstallDir" -ForegroundColor Green
  Write-Host 'Launching Relay...' -ForegroundColor Cyan
  Start-Process -FilePath $targetExe -WorkingDirectory $InstallDir
} finally {
  if (Test-Path $TempRoot) {
    Remove-Item -Path $TempRoot -Recurse -Force -ErrorAction SilentlyContinue
  }
}
