# Shared exclusive lock for every installer mutation. Child helper processes inherit the
# owner's token while the parent retains the file handle; the OS releases it after a crash.
function Enter-InstallerMutation {
  $previous = $env:MS_INSTALL_LOCK_OWNER
  if ($previous) {
    $ownerPid = 0
    if (-not [int]::TryParse(($previous -split ':')[0], [ref]$ownerPid) -or
      $ownerPid -le 0 -or -not (Get-Process -Id $ownerPid -ErrorAction SilentlyContinue)) {
      throw 'An inherited installer lock is invalid. Restart setup and retry.'
    }
    return @{ Handle = $null; Previous = $previous }
  }
  $directory = Join-Path $env:LOCALAPPDATA 'MockupStudio'
  New-Item -ItemType Directory -Path $directory -Force | Out-Null
  $file = Join-Path $directory 'installer.lock'
  try { $handle = [IO.File]::Open($file,[IO.FileMode]::OpenOrCreate,[IO.FileAccess]::ReadWrite,[IO.FileShare]::None) }
  catch { throw 'Another installer action is running. Close it and retry. No panel files were changed.' }
  $env:MS_INSTALL_LOCK_OWNER = [string]$PID + ':' + [guid]::NewGuid().ToString('N')
  return @{ Handle = $handle; Previous = $previous }
}
function Exit-InstallerMutation($lock) {
  if (-not $lock) { return }
  if ($lock.Handle) { $lock.Handle.Dispose() }
  $env:MS_INSTALL_LOCK_OWNER = $lock.Previous
}
function Start-InstallerActionLog {
  if ($env:MS_INSTALL_LOG_ACTIVE) { return $false }
  $folder = Join-Path $env:USERPROFILE 'Documents\VectorizerBridge'
  New-Item -ItemType Directory -Path $folder -Force | Out-Null
  $file = Join-Path $folder 'installer-log.txt'
  Start-Transcript -LiteralPath $file -Append -Force | Out-Null
  $env:MS_INSTALL_LOG_ACTIVE = '1'
  Write-Host "Installer log: $file"
  return $true
}
function Stop-InstallerActionLog([bool]$Started) {
  if ($Started) {
    Stop-Transcript | Out-Null
    Remove-Item Env:MS_INSTALL_LOG_ACTIVE -ErrorAction SilentlyContinue
  }
}
