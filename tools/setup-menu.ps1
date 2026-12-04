<#
  Mockup Studio - setup menu.
  Started by Install-Mockup-Studio.cmd after it unpacks the embedded payload.
  Installs/updates the panel, removes it, or opens the user's files.

  The payload sits next to this file; Node.js or npm dependencies may need internet.
  No repository is needed. Plain (numbered) mode is used when output is redirected,
  when the host is not ConsoleHost, or when VB_NO_UI=1 is set.
#>
[CmdletBinding()]
param([switch]$Plain)

$ErrorActionPreference = 'Stop'

$script:ExtId = 'com.bestofgifts.vectorizerbridge'
$script:ExtDir = Join-Path $env:APPDATA ('Adobe\CEP\extensions\' + $script:ExtId)
$script:RuntimeData = Join-Path $env:USERPROFILE 'Documents\VectorizerBridge'
$script:Items = @('Check current installation', 'Repair app', 'Restore previous version', 'Install or update', 'Remove from this computer', 'Open my files', 'Quit')
$script:Sel = 0
$script:ExitCode = 0
$script:LastActionExit = 0
$script:RepairConfirmed = $false
$script:Unicode = $false
$script:Ansi = $false
$script:PlainMode = [bool]$Plain
$script:C = @{ accent = ''; text = ''; dim = ''; ok = ''; warn = ''; bold = ''; reset = '' }
$script:G = @{ node = '*'; dl = '/'; dr = '\'; arrow = '>'; dot = '-' }

# --------------------------------------------------------------------------- setup

function Initialize-SetupUi {
  if ($env:VB_NO_UI -eq '1') { $script:PlainMode = $true }
  try {
    if ([Console]::IsInputRedirected -or [Console]::IsOutputRedirected) { $script:PlainMode = $true }
  } catch { $script:PlainMode = $true }
  try { if ($Host.Name -ne 'ConsoleHost') { $script:PlainMode = $true } } catch { $script:PlainMode = $true }
  if ($env:NO_COLOR) { $script:PlainMode = $true }

  if (-not $script:PlainMode) {
    try {
      if (-not ('Vb.Console' -as [type])) {
        Add-Type -Namespace Vb -Name Console -MemberDefinition @'
[System.Runtime.InteropServices.DllImport("kernel32.dll", SetLastError = true)]
public static extern System.IntPtr GetStdHandle(int nStdHandle);
[System.Runtime.InteropServices.DllImport("kernel32.dll", SetLastError = true)]
public static extern bool GetConsoleMode(System.IntPtr hConsoleHandle, out uint lpMode);
[System.Runtime.InteropServices.DllImport("kernel32.dll", SetLastError = true)]
public static extern bool SetConsoleMode(System.IntPtr hConsoleHandle, uint dwMode);
'@
      }
      $handle = [Vb.Console]::GetStdHandle(-11)
      $mode = 0
      if ([Vb.Console]::GetConsoleMode($handle, [ref]$mode)) {
        if ([Vb.Console]::SetConsoleMode($handle, $mode -bor 0x0004)) { $script:Ansi = $true }
      }
    } catch { $script:Ansi = $false }
  }

  # The logo glyphs and the arrows are outside the OEM code page (850/437), so a stock
  # console wrote every one of them as '?'. Switching the console to UTF-8 is what fixes it:
  # the glyphs stay only when that switch actually took effect, otherwise the ASCII
  # fallbacks already in $script:G are used.
  if (-not $script:PlainMode) {
    try {
      [Console]::OutputEncoding = New-Object System.Text.UTF8Encoding $false
      $script:Unicode = ([int][Console]::OutputEncoding.CodePage -eq 65001)
    } catch { $script:Unicode = $false }
  }

  if ($script:Unicode) {
    $script:G = @{
      node  = [string][char]0x25CF
      dl    = [string][char]0x2571
      dr    = [string][char]0x2572
      arrow = [string][char]0x203A
      dot   = [string][char]0x00B7
    }
  }

  if ($script:PlainMode -or -not $script:Ansi) { return }

  $e = [char]27
  $script:C = @{
    accent = "$e[38;2;217;119;87m"
    text   = "$e[38;2;229;229;229m"
    dim    = "$e[38;2;140;140;140m"
    ok     = "$e[38;2;124;203;138m"
    warn   = "$e[38;2;230;192;123m"
    bold   = "$e[1m"
    reset  = "$e[0m"
  }
}

# --------------------------------------------------------------------------- data

function Get-InstalledVersion {
  $manifest = Join-Path $script:ExtDir 'CSXS\manifest.xml'
  if (-not (Test-Path -LiteralPath $manifest)) { return $null }
  try {
    $text = [IO.File]::ReadAllText($manifest)
    $m = [regex]::Match($text, 'ExtensionBundleVersion\s*=\s*"([^"]+)"')
    if ($m.Success) { return $m.Groups[1].Value.Trim() }
  } catch { }
  return 'unknown'
}

function Get-BundledVersion {
  $manifest = Join-Path $PSScriptRoot 'CSXS\manifest.xml'
  if (-not (Test-Path -LiteralPath $manifest)) { return 'unknown' }
  $m = [regex]::Match([IO.File]::ReadAllText($manifest), 'ExtensionBundleVersion\s*=\s*"([0-9]+(?:\.[0-9]+){0,3})"')
  if ($m.Success) { return $m.Groups[1].Value }
  return 'unknown'
}

function Assert-NoDowngrade {
  $installed = Get-InstalledVersion
  $bundled = Get-BundledVersion
  if (-not $installed -or $installed -eq 'unknown' -or $bundled -eq 'unknown') { return }
  if ([version]$installed -gt [version]$bundled) {
    throw "Installed v$installed is newer than bundled v$bundled. Use a newer installer, or Restore previous version to select a saved build. No files were changed."
  }
}

# The bundled version when the panel is missing or older than the bundle, else ''.
function Get-InstallOffer {
  $installed = Get-InstalledVersion
  $bundled = Get-BundledVersion
  if ($bundled -eq 'unknown') { return '' }
  if (-not $installed) { return $bundled }
  try { if ([version]$bundled -gt [version]$installed) { return $bundled } } catch { }
  return ''
}

function Get-Status {
  $ai = @()
  try { $ai = @(Get-Process -Name Illustrator -ErrorAction SilentlyContinue) } catch { }
  return @{
    Version = (Get-InstalledVersion)
    Illustrator = ($ai.Count -gt 0)
    Offer = (Get-InstallOffer)
    User = $(if ($env:USERNAME) { [string]$env:USERNAME } else { 'there' })
  }
}

# --------------------------------------------------------------------------- render

function Out-Line([string]$Text) {
  [Console]::Write($Text + "`n")
}

function Render-Header($St) {
  $version = ''
  $state = 'Ready to install.'
  $stateColor = 'dim'
  if ($St.Version) {
    $version = ' ' + $script:G.dot + ' v' + $St.Version
    $state = 'Installed; use Check to verify.'
    $stateColor = 'ok'
  }

  $m1 = '  ' + $script:G.node + '  '
  $m2 = ' ' + $script:G.dl + ' ' + $script:G.dr + ' '
  $m3 = $script:G.node + '   ' + $script:G.node

  Out-Line ''
  Out-Line ('  ' + $script:C.accent + $m1 + $script:C.reset + '   ' + $script:C.bold + $script:C.accent + 'MOCKUP STUDIO' + $script:C.reset + $script:C.dim + $version + $script:C.reset)
  Out-Line ('  ' + $script:C.accent + $m2 + $script:C.reset + '   ' + $script:C[$stateColor] + $state + $script:C.reset)
  Out-Line ('  ' + $script:C.accent + $m3 + $script:C.reset)
  Out-Line ''
  Out-Line ('  ' + $script:C.text + 'This installs or updates the panel inside Illustrator.' + $script:C.reset)
  Out-Line ('  ' + $script:C.dim + 'It takes about a minute.' + $script:C.reset)
  if ($St.Offer) {
    Out-Line ''
    Out-Line ('  ' + $script:C.bold + $script:C.accent + 'Press Enter to install v' + $St.Offer + $script:C.reset)
  }

  if ($St.Illustrator) {
    Out-Line ''
    Out-Line ('  ' + $script:C.warn + 'Illustrator is open. Close it first, then come back.' + $script:C.reset)
  }

  Out-Line ''
}

function Render-Menu {
  for ($i = 0; $i -lt $script:Items.Count; $i++) {
    $selected = ($i -eq $script:Sel)
    if ($selected) {
      Out-Line ('  ' + $script:C.accent + $script:G.arrow + ' ' + $script:C.bold + $script:Items[$i] + $script:C.reset)
    } else {
      Out-Line ('    ' + $script:C.text + $script:Items[$i] + $script:C.reset)
    }
  }
}

function Render-Footer {
  Out-Line ''
  $up = 'Up'
  $down = 'Down'
  if ($script:Unicode) {
    $up = [string][char]0x2191
    $down = [string][char]0x2193
  }
  Out-Line ('  ' + $script:C.dim + $up + ' ' + $down + '  choose     Enter  run' + $script:C.reset)
  Out-Line ''
}

function Show-PlainScreen($St) {
  Out-Line ''
  Out-Line '  MOCKUP STUDIO'
  if ($St.Version) { Out-Line ('  Installed v' + $St.Version) } else { Out-Line '  Ready to install' }
  Out-Line ''
  Out-Line '  This installs or updates the panel inside Illustrator.'
  if ($St.Offer) { Out-Line ('  Press Enter to install v' + $St.Offer) }
  if ($St.Illustrator) { Out-Line '  Illustrator is open. Close it first, then come back.' }
  Out-Line ''
  for ($i = 0; $i -lt $script:Items.Count; $i++) {
    Out-Line ('  ' + ($i + 1) + '  ' + $script:Items[$i])
  }
  Out-Line ''
}

# --------------------------------------------------------------------------- actions

function Wait-Return {
  Out-Line ''
  if ($script:PlainMode) {
    [void](Read-Host '  Press Enter to return')
    return
  }
  Out-Line ('  ' + $script:C.dim + 'Press any key to return to the menu.' + $script:C.reset)
  [void][Console]::ReadKey($true)
}

function Confirm-Action([string]$Question, [switch]$DefaultYes) {
  $hint = if ($DefaultYes) { '(Y/n)' } else { '(y/N)' }
  if ($script:PlainMode) {
    Out-Line ('  ' + $Question + ' ' + $hint + ' ')
    $a = Read-Host
    if ($null -eq $a) { return $false }
    $a = ([string]$a).Trim().ToLowerInvariant()
    return ($a -eq 'y' -or ($DefaultYes -and $a -eq ''))
  }
  Out-Line ''
  [Console]::Write('  ' + $script:C.warn + $Question + '  ' + $hint + ' ' + $script:C.reset)
  $k = [Console]::ReadKey($true)
  Out-Line ([string]$k.KeyChar)
  return (([string]$k.KeyChar).ToLowerInvariant() -eq 'y' -or ($DefaultYes -and $k.Key -eq 'Enter'))
}

function Write-ActionHeader([string]$Title) {
  Out-Line ''
  Out-Line ('  ' + $script:C.bold + $script:C.accent + $Title + $script:C.reset)
  Out-Line ('  ' + $script:C.dim + ('-' * 40) + $script:C.reset)
  Out-Line ''
}

function Invoke-LocalScript([string]$Name, [string[]]$ExtraArgs = @()) {
  $file = Join-Path $PSScriptRoot $Name
  if (-not (Test-Path -LiteralPath $file)) {
    Out-Line ''
    Out-Line ('  ' + $script:C.warn + 'Missing ' + $Name + ' in the installer payload.' + $script:C.reset)
    return $false
  }
  Out-Line ('  ' + $script:C.dim + 'Running ' + $Name + ' ...' + $script:C.reset)
  Out-Line ''
  & powershell.exe -NoProfile -ExecutionPolicy Bypass -File $file @ExtraArgs | Out-Host
  $script:LastActionExit = $LASTEXITCODE
  return ($LASTEXITCODE -eq 0)
}

# The vectorizer agent is a Node.js program and install.ps1 installs its npm dependencies.
# install.ps1 now fetches the official Node.js LTS into %LOCALAPPDATA%\Programs\nodejs when
# the PC has none, so a missing Node is no longer a reason to refuse - it is only worth
# announcing, because that download needs an internet connection.
function Get-NodeProblem {
  $node = Get-Command node -ErrorAction SilentlyContinue
  if ($node) { return '' } # install.ps1 validates its sibling npm launcher and version.
  if (Test-Path -LiteralPath (Join-Path $env:LOCALAPPDATA 'Programs\nodejs\node.exe')) { return '' }
  return 'Node.js was not found on this PC.'
}

function Show-NodeWillInstall([string]$Problem, [switch]$CleanInstall) {
  Out-Line ('  ' + $script:C.warn + $Problem + $script:C.reset)
  Out-Line ('  ' + $script:C.text + 'Setup will download the official Node.js LTS build (about 30 MB, checksum-' + $script:C.reset)
  Out-Line ('  ' + $script:C.text + 'verified) into your own AppData folder. No admin rights, no PATH change.' + $script:C.reset)
  Out-Line ('  ' + $script:C.dim + 'The agent needs it to run; an existing Node.js is used instead and never touched.' + $script:C.reset)
  Out-Line ('  ' + $script:C.dim + 'This download needs an internet connection.' + $script:C.reset)
  if ($CleanInstall) { Out-Line ('  ' + $script:C.dim + 'If it fails, your previous panel stays installed.' + $script:C.reset) }
  Out-Line ''
}

function Open-DataFolder {
  $target = $script:RuntimeData
  if (-not (Test-Path -LiteralPath $target)) {
    $target = Join-Path $env:USERPROFILE 'Documents'
  }
  try { Start-Process -FilePath 'explorer.exe' -ArgumentList ('"' + $target + '"') } catch { }
}

function Get-IllustratorArgs([string]$Question) {
  # install.ps1 refuses to run while Illustrator is open unless -Force is passed; ask here
  # instead of failing after the copy has started.
  $result = @{ Ok = $true; Extra = @() }
  $ai = @(Get-Process -Name Illustrator -ErrorAction SilentlyContinue)
  if ($ai.Count -gt 0) {
    if (-not (Confirm-Action $Question)) { $result.Ok = $false; return $result }
    $result.Extra = @('-Force')
  }
  return $result
}

function Invoke-ActionCore([int]$Index) {
  if ($Index -eq 5) { Open-DataFolder; return }
  if ($Index -eq 6) { return }
  if (-not $script:PlainMode) { Clear-Host }

  if ($Index -eq 0) {
    Write-ActionHeader 'Check current installation (read only)'
    $ok = Invoke-LocalScript 'installer-maintenance.ps1' @('-Action','Check')
    if ($ok) { $script:ExitCode = 0 }
    elseif ($script:LastActionExit -eq 2) { $script:ExitCode = 2 }
    else { $script:ExitCode = 1 }
    if ($script:ExitCode -eq 2 -and (Confirm-Action 'Repair now?' -DefaultYes)) {
      $script:RepairConfirmed = $true
      Invoke-Action 1
      return
    }
    Wait-Return
    return
  }

  if ($Index -eq 1) {
    Write-ActionHeader 'Repair app'
    [void](Invoke-LocalScript 'installer-maintenance.ps1' @('-Action','Check'))
    Assert-NoDowngrade
    Out-Line '  The bundled build shown above will replace the panel. Artwork, SVGs, settings and signed-in profile are kept.'
    $confirmed = $script:RepairConfirmed
    $script:RepairConfirmed = $false
    if (-not $confirmed -and -not (Confirm-Action 'Repair using this bundled build?')) { Out-Line '  Cancelled.'; return }
    $nodeProblem = Get-NodeProblem
    if ($nodeProblem) { Show-NodeWillInstall $nodeProblem }
    $ask = Get-IllustratorArgs 'Illustrator is open. Repair anyway? You must restart it afterwards.'
    if (-not $ask.Ok) { Out-Line '  Cancelled. Close Illustrator and retry.'; return }
    $ok = Invoke-LocalScript 'install.ps1' (@('-Clean') + $ask.Extra)
    if ($ok) { $script:ExitCode = 0; Out-Line '  Repair finished. Restart Illustrator.' }
    else { $script:ExitCode = 1; Out-Line '  Repair failed. The prior installation was kept.' }
    Wait-Return
    return
  }

  if ($Index -eq 2) {
    Write-ActionHeader 'Restore previous version'
    $gear = if ($script:Unicode) { [string][char]0x2699 + ' ' } else { '' }
    Out-Line ('  ' + $script:C.dim + 'Backups made by in-panel updates are restored from the panel (' + $gear + 'Settings ' + $script:G.arrow + ' Updates ' + $script:G.arrow + ' Restore previous version).' + $script:C.reset)
    Out-Line ''
    $backupRoot = Join-Path $script:RuntimeData 'backups\installer'
    $saved = @(Get-ChildItem -LiteralPath $backupRoot -Directory -ErrorAction SilentlyContinue | Where-Object { $_.Name -notlike '.pending-*' } | Sort-Object Name -Descending)
    if (-not $saved.Count) { Out-Line '  No saved installer backup exists yet. Install or repair once to create one.'; Wait-Return; return }
    for ($i=0; $i -lt $saved.Count; $i++) {
      try { $meta = Get-Content -LiteralPath (Join-Path $saved[$i].FullName 'installer-backup.json') -Raw | ConvertFrom-Json
        $trust = if ($meta.sourceTrust -in @('bundled','matching')) { 'matched source' } else { 'snapshot; original integrity unverified' }
        Out-Line ('  ' + ($i+1) + '. v' + $meta.version + ', build ' + $meta.build + ' (' + $meta.created + '; ' + $trust + ')') }
      catch { Out-Line ('  ' + ($i+1) + '. ' + $saved[$i].Name + ' (metadata missing; cannot restore)') }
    }
    $answer = Read-Host '  Select backup number (Enter to cancel)'
    $number = 0
    if (-not [int]::TryParse([string]$answer,[ref]$number) -or $number -lt 1 -or $number -gt $saved.Count) { Out-Line '  Cancelled.'; return }
    if (-not (Confirm-Action 'Restore selected build? Illustrator must be closed.')) { Out-Line '  Cancelled.'; return }
    $ok = Invoke-LocalScript 'installer-maintenance.ps1' @('-Action','Restore','-BackupId',$saved[$number-1].Name)
    if ($ok) { $script:ExitCode = 0; Out-Line '  Restore complete. Restart Illustrator.' }
    else { $script:ExitCode = 1; Out-Line '  Restore failed. The current panel was kept.' }
    Wait-Return
    return
  }

  if ($Index -eq 3) {
    Write-ActionHeader 'Install or update'
    [void](Invoke-LocalScript 'installer-maintenance.ps1' @('-Action','Check'))
    Assert-NoDowngrade
    if (-not (Confirm-Action 'Install the bundled build shown above?')) { Out-Line '  Cancelled.'; return }
    $nodeProblem = Get-NodeProblem
    if ($nodeProblem) { Show-NodeWillInstall $nodeProblem }
    $ask = Get-IllustratorArgs 'Illustrator is open. Install anyway? You must restart it afterwards.'
    if (-not $ask.Ok) { Out-Line '  Cancelled. Close Illustrator and retry.'; return }
    $ok = Invoke-LocalScript 'install.ps1' $ask.Extra
    if ($ok) { $script:ExitCode = 0; Out-Line '  Installed. Restart Illustrator.' }
    else { $script:ExitCode = 1; Out-Line '  Install failed. The prior installation was kept.' }
    Wait-Return
    return
  }

  Write-ActionHeader 'Remove from this computer'
  if (-not (Test-Path -LiteralPath $script:ExtDir)) { Out-Line '  The panel is not installed.'; Wait-Return; return }
  if (-not (Confirm-Action 'Remove Mockup Studio?')) { Out-Line '  Cancelled.'; return }
  $ok = Invoke-LocalScript 'uninstall.ps1'
  if ($ok) { $script:ExitCode = 0; Out-Line '  Removed. Artwork, SVGs, settings, profile and saved backups were kept.' }
  else { $script:ExitCode = 1; Out-Line '  Uninstall failed. See the messages above.' }
  Wait-Return
}
function Invoke-Action([int]$Index) {
  if ($Index -eq 0 -or $Index -ge 5) { Invoke-ActionCore $Index; return }
  $lock = $null
  $transcribing = $false
  $log = Join-Path $script:RuntimeData 'installer-log.txt'
  try {
    . (Join-Path $PSScriptRoot 'installer-lock.ps1')
    $lock = Enter-InstallerMutation
    $transcribing = Start-InstallerActionLog
    Invoke-ActionCore $Index
  } catch {
    $script:ExitCode = 1
    Out-Line ('  ERROR: ' + $_.Exception.Message)
    Out-Line ('  Installer log (if started): ' + $log)
    Wait-Return
  } finally {
    Stop-InstallerActionLog $transcribing
    if ($lock) { Exit-InstallerMutation $lock }
  }
}
# --------------------------------------------------------------------------- main

Initialize-SetupUi

while ($true) {
  $status = Get-Status
  if ($status.Offer) { $script:Sel = 3 } # matches the "Press Enter to install" hint
  if (-not $script:PlainMode) { Clear-Host }
  if ($script:PlainMode) {
    Show-PlainScreen $status
  } else {
    Render-Header $status
  }

  $choice = -1

  if ($script:PlainMode) {
    $answer = Read-Host '  Choose 1-7 (q to quit)'
    if ($null -eq $answer) { break }
    $answer = ([string]$answer).Trim()
    if ($answer -eq 'q' -or $answer -eq 'Q') { break }
    $n = 0
    if ($answer -eq '' -and $status.Offer) { $n = $script:Sel + 1 }
    elseif (-not [int]::TryParse($answer, [ref]$n)) { continue }
    if ($n -lt 1 -or $n -gt $script:Items.Count) { continue }
    $choice = $n - 1
  } else {
    $menuTop = [Console]::CursorTop
    for ($i = 0; $i -lt $script:Items.Count; $i++) { Out-Line '' }
    Render-Footer
    while ($true) {
      try { [Console]::SetCursorPosition(0, $menuTop) } catch { }
      Render-Menu
      $key = [Console]::ReadKey($true)
      if ($key.Key -eq 'UpArrow') {
        $script:Sel = ($script:Sel + $script:Items.Count - 1) % $script:Items.Count
        continue
      }
      if ($key.Key -eq 'DownArrow') {
        $script:Sel = ($script:Sel + 1) % $script:Items.Count
        continue
      }
      if ($key.Key -eq 'Escape') { exit $script:ExitCode }
      if ($key.Key -eq 'Enter') { $choice = $script:Sel; break }
      $n = 0
      if ([int]::TryParse([string]$key.KeyChar, [ref]$n) -and $n -ge 1 -and $n -le $script:Items.Count) {
        $script:Sel = $n - 1
        $choice = $script:Sel
        break
      }
    }
  }

  if ($choice -eq 6) { exit $script:ExitCode }
  Invoke-Action $choice
}
exit $script:ExitCode
