<#
.SYNOPSIS
  Uninstalls the Mockup Studio CEP extension for the current user.
.DESCRIPTION
  Stops the warm agent daemon, then removes
  %APPDATA%\Adobe\CEP\extensions\com.bestofgifts.vectorizerbridge.
  Preserves artwork, SVGs, settings and profile in %USERPROFILE%\Documents\VectorizerBridge.
.PARAMETER RemoveDebugMode
  Also clear PlayerDebugMode for CSXS 9-16 (the versions install.ps1 sets).
#>
[CmdletBinding()]
param(
  [switch]$RemoveDebugMode
)

$ErrorActionPreference = 'Stop'
$ExtensionId = 'com.bestofgifts.vectorizerbridge'
$Dest = [IO.Path]::GetFullPath((Join-Path $env:APPDATA "Adobe\CEP\extensions\$ExtensionId")).TrimEnd('\')
$RuntimeData = [IO.Path]::GetFullPath((Join-Path $env:USERPROFILE 'Documents\VectorizerBridge')).TrimEnd('\')
$lockScript = Join-Path $PSScriptRoot 'installer-lock.ps1'
if (-not (Test-Path -LiteralPath $lockScript)) { $lockScript = Join-Path $PSScriptRoot 'tools\installer-lock.ps1' }
if (-not (Test-Path -LiteralPath $lockScript)) { throw 'Installer lock helper is missing; current panel was kept.' }
. $lockScript
$mutationLock = Enter-InstallerMutation
$actionLog = $false
try {
$actionLog = Start-InstallerActionLog

function Write-Log($msg) {
  Write-Host ("[{0}] {1}" -f (Get-Date -Format 'yyyy-MM-dd HH:mm:ss'), $msg)
}

Write-Log "Mockup Studio uninstaller starting."
Write-Log "Extension folder target: $Dest"
Write-Log "Artwork, SVGs, settings and profile will be kept: $RuntimeData"

# Use the same recorded-PID stop/wait guard as install and restore. A vanished daemon
# control file alone does not prove that its Node process or an active job has exited.
if (Test-Path -LiteralPath $Dest) {
  $maintenance = Join-Path $PSScriptRoot 'installer-maintenance.ps1'
  if (-not (Test-Path -LiteralPath $maintenance)) { $maintenance = Join-Path $PSScriptRoot 'tools\installer-maintenance.ps1' }
  if (-not (Test-Path -LiteralPath $maintenance)) { throw 'Installer maintenance helper is missing; current panel was kept.' }
  & powershell.exe -NoProfile -ExecutionPolicy Bypass -File $maintenance -Action WaitAgent | Out-Host
  if ($LASTEXITCODE -ne 0) { throw 'A recorded background agent has not exited; current panel was kept.' }
}

# Safety guard: only ever delete inside the CEP extensions folder, never runtime data.
$extRoot = [IO.Path]::GetFullPath((Join-Path $env:APPDATA 'Adobe\CEP\extensions')).TrimEnd('\').ToLowerInvariant()
$destNorm = $Dest.ToLowerInvariant()
$runtimeNorm = $RuntimeData.ToLowerInvariant()
if (-not $destNorm.StartsWith($extRoot + '\') -or $destNorm -eq $runtimeNorm -or $destNorm.StartsWith($runtimeNorm + '\')) {
  throw "Safety check failed: '$Dest' is not a CEP extension folder. Aborting."
}

$aiPids = @()
try {
  $aiPids = @(Get-Process -Name 'Illustrator' -ErrorAction SilentlyContinue | Select-Object -ExpandProperty Id)
} catch {
  Write-Log "Could not check Illustrator process: $($_.Exception.Message)"
}
if ($aiPids.Count -gt 0) {
  Write-Log "WARNING: Adobe Illustrator is running (PID(s): $($aiPids -join ', ')). Close it before uninstalling."
} else {
  Write-Log "Illustrator process not detected."
}

# Stop the warm daemon first: it serves code from this folder and holds a Chrome profile,
# so deleting underneath it leaves an orphan process and locked files.
$ctl = Join-Path $Dest 'agent\daemon\ctl.js'
$node = Get-Command node -ErrorAction SilentlyContinue
$nodePath = if ($node) { [string]$node.Source } else { Join-Path $env:LOCALAPPDATA 'Programs\nodejs\node.exe' }
$infoFile = Join-Path $RuntimeData 'agent-daemon.json'
if ((Test-Path -LiteralPath $infoFile) -and (-not (Test-Path -LiteralPath $ctl) -or -not (Test-Path -LiteralPath $nodePath))) {
  throw 'A warm agent may be running, but its control script or Node.js is missing. Stop the agent before removing the panel.'
}
if ((Test-Path $ctl) -and (Test-Path -LiteralPath $nodePath)) {
  Write-Log "Stopping warm agent daemon (if running) ..."
  try {
    & $nodePath $ctl stop --work $RuntimeData 2>&1 | ForEach-Object { Write-Log "  $_" }
    if ($LASTEXITCODE -ne 0) { throw "Daemon control exited with $LASTEXITCODE." }
  } catch {
    if (Test-Path -LiteralPath $infoFile) { throw "Daemon stop failed; keeping the installed panel: $($_.Exception.Message)" }
    Write-Log "WARNING: daemon control failed but no daemon record remains: $($_.Exception.Message)"
  }
  Start-Sleep -Milliseconds 800
  if (Test-Path $infoFile) { Write-Log "WARNING: $infoFile still exists; the daemon may still be running." }
  else { Write-Log "Daemon stopped." }
} else {
  Write-Log "No daemon control script in the installed folder; nothing to stop."
}

if (Test-Path $Dest) {
  try {
    if ((Get-Item -LiteralPath $Dest -Force).Attributes -band [IO.FileAttributes]::ReparsePoint) { throw 'Refusing to remove a linked extension folder.' }
    # Windows PowerShell 5.1 fails partway through deep node_modules paths. Robocopy's
    # empty mirror handles those paths, leaving an empty directory to remove.
    $empty = Join-Path $env:TEMP ('ms-empty-' + [guid]::NewGuid().ToString('N'))
    New-Item -ItemType Directory -Path $empty | Out-Null
    try {
      & robocopy $empty $Dest /MIR /XJ /R:1 /W:1 /NFL /NDL /NP | Out-Null
      if ($LASTEXITCODE -ge 8) { throw "robocopy could not clear the extension (exit $LASTEXITCODE)." }
    } finally {
      Remove-Item -LiteralPath $empty -Force -ErrorAction SilentlyContinue
    }
    Remove-Item -LiteralPath $Dest -Force
    if (Test-Path -LiteralPath $Dest) { throw 'The extension directory still exists.' }
    Write-Log "Removed extension folder: $Dest"
  } catch {
    throw "Failed to remove '$Dest': $($_.Exception.Message). Close Illustrator and any agent Chrome windows, then retry."
  }
} else {
  Write-Log "Extension folder not found (already removed): $Dest"
}

$csxsVersions = @('9','10','11','12','13','14','15','16')
if ($RemoveDebugMode) {
  foreach ($ver in $csxsVersions) {
    $keyPath = "HKCU:\Software\Adobe\CSXS.$ver"
    try {
      if (Test-Path $keyPath) {
        Remove-ItemProperty -Path $keyPath -Name 'PlayerDebugMode' -ErrorAction SilentlyContinue
        Write-Log "Cleared PlayerDebugMode at $keyPath (if present)."
      } else {
        Write-Log "Registry key not found: $keyPath"
      }
    } catch {
      Write-Log "WARNING: Failed to update $keyPath : $($_.Exception.Message)"
    }
  }
} else {
  Write-Log "PlayerDebugMode left unchanged (pass -RemoveDebugMode to clear CSXS 9-16)."
}

Write-Log "Uninstall complete. User runtime data preserved: $RuntimeData"
} finally {
  Stop-InstallerActionLog $actionLog
  Exit-InstallerMutation $mutationLock
}
