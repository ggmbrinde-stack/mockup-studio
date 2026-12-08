<# Check, back up and restore the current-user CEP installation. Bundled beside setup-menu.ps1. #>
[CmdletBinding()]
param(
  [ValidateSet('Check','Backup','List','Restore','WaitAgent','Recover')][string]$Action = 'Check',
  [string]$BackupId = '',
  [switch]$AllowInvalidSource
)
$ErrorActionPreference = 'Stop'
$id = 'com.bestofgifts.vectorizerbridge'
$bundle = if (Test-Path -LiteralPath (Join-Path $PSScriptRoot 'CSXS\manifest.xml')) { $PSScriptRoot } else { [IO.Path]::GetFullPath((Join-Path $PSScriptRoot '..')) }
$extRoot = [IO.Path]::GetFullPath((Join-Path $env:APPDATA 'Adobe\CEP\extensions')).TrimEnd('\')
$dest = Join-Path $extRoot $id
$work = Join-Path $env:USERPROFILE 'Documents\VectorizerBridge'
$backups = Join-Path $work 'backups\installer'
$hashTool = [Security.Cryptography.SHA256]::Create()
$lockFile = Join-Path $PSScriptRoot 'installer-lock.ps1'
function Hash([string]$file) {
  $stream = [IO.File]::OpenRead($file)
  try { return [BitConverter]::ToString($hashTool.ComputeHash($stream)).Replace('-','').ToLowerInvariant() }
  finally { $stream.Dispose() }
}
function Node-Path {
  $cmd = Get-Command node -ErrorAction SilentlyContinue
  if ($cmd) { return [string]$cmd.Source }
  $private = Join-Path $env:LOCALAPPDATA 'Programs\nodejs\node.exe'
  if (Test-Path -LiteralPath $private) { return $private }
  return ''
}
function Identity([string]$root) {
  $manifest = Join-Path $root 'CSXS\manifest.xml'
  if (-not (Test-Path -LiteralPath $manifest)) { return @{ Version='unknown'; Build='unknown' } }
  $xml = [IO.File]::ReadAllText($manifest)
  $v = [regex]::Match($xml,'ExtensionBundleVersion="([0-9]+(?:\.[0-9]+){0,3})"')
  $version = if ($v.Success) { $v.Groups[1].Value } else { 'unknown' }
  $htmlFile = Join-Path $root 'dist\index.html'
  if (-not (Test-Path -LiteralPath $htmlFile)) { return @{ Version=$version; Build='unknown' } }
  $html = [IO.File]::ReadAllText($htmlFile)
  $asset = [regex]::Match($html,'(?:src|href)="([./]*assets/[^" ]+\.js)"')
  if (-not $asset.Success) { return @{ Version=$version; Build=(Hash $htmlFile).Substring(0,12) } }
  $js = Join-Path (Join-Path $root 'dist') $asset.Groups[1].Value
  if (-not (Test-Path -LiteralPath $js)) { return @{ Version=$version; Build='asset missing' } }
  $code = [IO.File]::ReadAllText($js)
  $m = [regex]::Match($code,'id:`versionText`[\s\S]{0,400}?`(20\d{11})`')
  $build = if ($m.Success) { $m.Groups[1].Value } else { (Hash $js).Substring(0,12) }
  return @{ Version=$version; Build=$build }
}
function Required([string]$root) {
  $files = @('CSXS\manifest.xml','index.html','dist\index.html','host\core.jsx','host\place.jsx',
    'js\bridge\host.js','agent\run.js','agent\package.json','agent\package-lock.json')
  $htmlPath = Join-Path $root 'dist\index.html'
  if (Test-Path -LiteralPath $htmlPath) {
    $html = [IO.File]::ReadAllText($htmlPath)
    foreach ($m in [regex]::Matches($html,'(?:src|href)=["'']([^"'']+)["'']')) {
      $ref = $m.Groups[1].Value
      if ($ref -match '^(https?:|data:|#)') { continue }
      $asset = [IO.Path]::GetFullPath((Join-Path (Join-Path $root 'dist') $ref))
      if (-not $asset.StartsWith([IO.Path]::GetFullPath($root).TrimEnd('\')+'\',[StringComparison]::OrdinalIgnoreCase)) { throw "Unsafe panel asset: $ref" }
      $files += $asset.Substring([IO.Path]::GetFullPath($root).TrimEnd('\').Length + 1)
    }
  }
  return @($files | Select-Object -Unique)
}
function Clean-Tree([string]$path, [string]$allowedRoot) {
  $full = [IO.Path]::GetFullPath($path).TrimEnd('\')
  $parent = [IO.Path]::GetFullPath($allowedRoot).TrimEnd('\')
  if (-not $full.StartsWith($parent+'\',[StringComparison]::OrdinalIgnoreCase)) { throw "Unsafe cleanup path: $full" }
  if (-not (Test-Path -LiteralPath $full)) { return }
  foreach ($component in @($parent,$full)) {
    if ((Get-Item -LiteralPath $component -Force).Attributes -band [IO.FileAttributes]::ReparsePoint) { throw "Refusing cleanup through a junction or link: $component" }
  }
  $empty = Join-Path $env:TEMP ('ms-empty-'+[guid]::NewGuid().ToString('N'))
  New-Item -ItemType Directory -Path $empty | Out-Null
  try {
    & robocopy $empty $full /MIR /XJ /R:1 /W:1 /NFL /NDL /NP | Out-Null
    if ($LASTEXITCODE -ge 8) { throw "Cleanup failed for $full" }
    Remove-Item -LiteralPath $full -Force
  } finally { Remove-Item -LiteralPath $empty -Force -ErrorAction SilentlyContinue }
}
function Copy-Tree([string]$from,[string]$to) {
  New-Item -ItemType Directory -Path $to -Force | Out-Null
  # Per-PC credentials (*.local.json) never go into backups or come back from one.
  & robocopy $from $to /E /XJ /R:1 /W:1 /NFL /NDL /NP /XF *.local.json | Out-Null
  if ($LASTEXITCODE -ge 8) { throw "Could not copy $from (robocopy exit $LASTEXITCODE)" }
}
function Recover-Interrupted {
  if (Test-Path -LiteralPath $dest) { return }
  $old = @(Get-ChildItem -LiteralPath $extRoot -Directory -Force -ErrorAction SilentlyContinue |
    Where-Object { $_.Name -like '.mockup-studio-backup-*' -or $_.Name -like '.mockup-restore-old-*' })
  if (-not $old.Count) { return }
  if ($old.Count -ne 1) { throw 'Several interrupted installs are present. Current panel was not changed; ask for help before retrying.' }
  if (($old[0].Attributes -band [IO.FileAttributes]::ReparsePoint) -or
    -not (Test-Path -LiteralPath (Join-Path $old[0].FullName 'CSXS\manifest.xml'))) {
    throw 'Interrupted installation cannot be safely recovered automatically; current panel was not changed.'
  }
  Move-Item -LiteralPath $old[0].FullName -Destination $dest
  Write-Host "Recovered the previous panel after an interrupted replacement: $dest"
}
function Invoke-Manifest([string]$node,[string]$mode,[string]$folder,[string]$Other = '',[switch]$Quiet) {
  $previous = $ErrorActionPreference
  $ErrorActionPreference = 'Continue' # PowerShell 5.1 wraps native stderr as error records.
  try {
    $argsList = @((Join-Path $PSScriptRoot 'backup-manifest.cjs'), $mode, $folder)
    if ($Other) { $argsList += $Other }
    $lines = @(& $node @argsList 2>&1)
    $code = $LASTEXITCODE
    if (-not $Quiet) { foreach ($line in $lines) { Write-Host ([string]$line) } }
    return [int]$code
  } finally { $ErrorActionPreference = $previous }
}
function Check-Agent-Exit {
  $busy = 'Vectorizing is in progress. Let it finish, then retry. Nothing was changed.'
  # One-shot runs: a fresh status in an active state with a live process means a job is in flight.
  $nowMs = [DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds()
  foreach ($file in @(Get-ChildItem -LiteralPath $work -Filter 'agent-status*.json' -File -ErrorAction SilentlyContinue)) {
    try { $job = Get-Content -LiteralPath $file.FullName -Raw | ConvertFrom-Json } catch { continue }
    if ($job.state -notin @('starting','launching','loading','uploading','vectorizing','result','downloading')) { continue }
    $jobTime = 0.0; $jobPid = 0
    if (-not [double]::TryParse([string]$job.time,[ref]$jobTime) -or ($nowMs - $jobTime) -ge 1800000) { continue }
    if (-not [int]::TryParse([string]$job.pid,[ref]$jobPid) -or $jobPid -le 0) {
      # The host writes a pid-less 'starting' marker just before it launches run.js.
      if ($job.state -eq 'starting' -and ($nowMs - $jobTime) -ge 0 -and ($nowMs - $jobTime) -lt 15000) { throw $busy }
      continue
    }
    if (Get-Process -Id $jobPid -ErrorAction SilentlyContinue) { throw $busy }
  }
  $pids = @()
  $info = Join-Path $work 'agent-daemon.json'
  if (Test-Path -LiteralPath $info) {
    try {
      $pidValue = (Get-Content -LiteralPath $info -Raw | ConvertFrom-Json).pid
      $parsed = 0
      if (-not [int]::TryParse([string]$pidValue,[ref]$parsed) -or $parsed -le 0) { throw 'Missing positive daemon PID.' }
      $pids += $parsed
    } catch { throw 'Warm agent control file has no valid PID; the installation was not replaced. Stop the agent and retry.' }
    $node = Node-Path
    $ctl = Join-Path $dest 'agent\daemon\ctl.js'
    if (-not $node -or -not (Test-Path -LiteralPath $ctl)) { throw 'Warm agent may be running, but its control script or Node.js is unavailable.' }
    # --result makes ctl refuse (profile-busy) instead of stopping a daemon with jobs in flight.
    $result = Join-Path ([IO.Path]::GetTempPath()) ('mockup-ctl-stop-' + [guid]::NewGuid().ToString('N') + '.json')
    $state = ''
    try {
      & $node $ctl stop --work $work --result $result 2>&1 | Out-Null
      $stopCode = $LASTEXITCODE
      try { $state = [string]((Get-Content -LiteralPath $result -Raw | ConvertFrom-Json).state) } catch { }
    } finally { Remove-Item -LiteralPath $result -Force -ErrorAction SilentlyContinue }
    if ($state -eq 'profile-busy') { throw $busy }
    if ($stopCode -ne 0) { throw 'Could not stop the warm agent. Close it and retry.' }
  }
  foreach ($file in @(Get-ChildItem -LiteralPath $work -Filter 'agent-status*.json' -File -ErrorAction SilentlyContinue)) {
    try { $item = Get-Content -LiteralPath $file.FullName -Raw | ConvertFrom-Json; if ($item.pid -and [int]$item.pid -gt 0) { $pids += [int]$item.pid } } catch { }
  }
  foreach ($agentPid in @($pids | Select-Object -Unique)) {
    $deadline = (Get-Date).AddSeconds(12)
    while ((Get-Date) -lt $deadline) {
      $process = Get-Process -Id $agentPid -ErrorAction SilentlyContinue
      if (-not $process -or $process.ProcessName -notmatch '^node(\.exe)?$') { break }
      Start-Sleep -Milliseconds 250
    }
    $process = Get-Process -Id $agentPid -ErrorAction SilentlyContinue
    if ($process -and $process.ProcessName -match '^node(\.exe)?$') { throw "Agent process $agentPid is still running; no folders were replaced. Close the agent and retry." }
  }
  Write-Host 'No recorded agent process is still running. No other Node or Chrome process was stopped.'
}
function Save-Backup([switch]$AllowInvalid) {
  if (-not (Test-Path -LiteralPath $dest)) { return 0 }
  $node = Node-Path
  if (-not $node) { throw 'Node.js is needed to validate a backup.' }
  $identity = Identity $dest
  $bundled = Identity $bundle
  $trusted = $null
  $reference = 'snapshot'
  if ($identity.Version -eq $bundled.Version -and $identity.Build -eq $bundled.Build) {
    if ((Invoke-Manifest $node 'compare' $bundle -Other $dest -Quiet) -ne 0) {
      if ($AllowInvalid) { Write-Warning 'Current installation differs from bundled runtime files.'; return 2 }
      throw 'Cannot back up an installation that differs from the bundled runtime files.'
    }
    $reference = 'bundled'
  } else {
    foreach ($folder in @(Get-ChildItem -LiteralPath $backups -Directory -ErrorAction SilentlyContinue)) {
      try {
        $meta = Get-Content -LiteralPath (Join-Path $folder.FullName 'installer-backup.json') -Raw | ConvertFrom-Json
        if ($meta.version -eq $identity.Version -and $meta.build -eq $identity.Build) {
          if ((Invoke-Manifest $node 'verify' $folder.FullName -Quiet) -eq 0) { $trusted = $meta; break }
        }
      } catch { }
    }
    if ($trusted) {
      if ($trusted.sourceTrust -in @('bundled','matching')) { $reference = 'matching' }
      foreach ($property in $trusted.files.PSObject.Properties) {
        if ($property.Name -like '*.local.json') { continue } # older backups may list one
        $file = Join-Path $dest $property.Name.Replace('/','\')
        if (-not (Test-Path -LiteralPath $file) -or (Hash $file) -ne $property.Value) {
          if ($AllowInvalid) { Write-Warning "Current installation is damaged: $($property.Name)"; return 2 }
          throw "Cannot back up a damaged installation: $($property.Name)"
        }
      }
    }
  }
  New-Item -ItemType Directory -Path $backups -Force | Out-Null
  $name = 'v'+$identity.Version+'-b'+$identity.Build+'-'+(Get-Date -Format 'yyyyMMdd-HHmmss')+'-'+[guid]::NewGuid().ToString('N').Substring(0,8)
  $pending = Join-Path $backups ('.pending-'+[guid]::NewGuid().ToString('N'))
  try {
    Copy-Tree $dest $pending
    if ((Invoke-Manifest $node 'create' $pending -Other $reference) -ne 0) {
      if ($AllowInvalid) { Write-Warning 'The current install is incomplete; no validated backup was saved.'; return 2 }
      throw 'The current install could not be validated for backup.'
    }
    if ((Invoke-Manifest $node 'verify' $pending) -ne 0) { throw 'The copied backup did not pass integrity verification.' }
    Move-Item -LiteralPath $pending -Destination (Join-Path $backups $name)
    $script:LastBackupName = $name
    if ($reference -eq 'snapshot') { Write-Warning 'Backup file hashes and required files passed, but the older source build has no trusted reference for a full integrity comparison.' }
    Write-Host "Saved backup: $name (source: $reference)"
    return 0
  } finally { if (Test-Path -LiteralPath $pending) { Clean-Tree $pending $backups } }
}
# Keeps the newest 5 installer backups by creation time; the ones named in $Keep are never removed.
# Called only after a successful backup or restore.
function Remove-OldBackups([string[]]$Keep) {
  $all = @(Get-ChildItem -LiteralPath $backups -Directory -Force -ErrorAction SilentlyContinue | Where-Object {
    $_.Name -notlike '.pending-*' -and (Test-Path -LiteralPath (Join-Path $_.FullName 'installer-backup.json')) } |
    Sort-Object CreationTimeUtc -Descending)
  foreach ($old in @($all | Select-Object -Skip 5)) {
    if ($Keep -contains $old.Name) { continue }
    try { Clean-Tree $old.FullName $backups } catch { Write-Warning "Old backup kept: $($old.Name)" }
  }
}
$script:LastBackupName = ''
$mutationLock = $null
$actionLog = $false
try {
  if ($Action -in @('Backup','Restore','Recover','WaitAgent')) {
    if (-not (Test-Path -LiteralPath $lockFile)) { throw 'Installer lock helper is missing; current panel was kept.' }
    . $lockFile
    $mutationLock = Enter-InstallerMutation
    if ($Action -ne 'WaitAgent') { $actionLog = Start-InstallerActionLog }
  }
  switch ($Action) {
    'Recover' { Recover-Interrupted; break }
    'Check' {
      $installed = Identity $dest; $bundled = Identity $bundle
      Write-Host "Installed: v$($installed.Version), build $($installed.Build)"
      Write-Host "Bundled:   v$($bundled.Version), build $($bundled.Build)"
      $issues = @()
      if (-not (Test-Path -LiteralPath $dest)) { $issues += 'Panel is not installed.' }
      else {
        foreach ($rel in (Required $bundle)) {
          $actual = Join-Path $dest $rel
          if (-not (Test-Path -LiteralPath $actual)) { $issues += "Missing: $rel" }
          elseif ($installed.Version -eq $bundled.Version -and $installed.Build -eq $bundled.Build -and
            (Hash $actual) -ne (Hash (Join-Path $bundle $rel))) { $issues += "Different from bundled build: $rel" }
        }
        foreach ($rel in (Required $dest)) { if (-not (Test-Path -LiteralPath (Join-Path $dest $rel))) { $issues += "Missing installed asset: $rel" } }
        if ($installed.Version -eq $bundled.Version -and $installed.Build -eq $bundled.Build) {
          $checker = Node-Path
          if ($checker) {
            if ((Invoke-Manifest $checker 'compare' $bundle -Other $dest) -ne 0) { $issues += 'Installed runtime differs from bundled build.' }
          } else { $issues += 'Full runtime integrity could not be checked without Node.js.' }
        }
        if ($installed.Version -ne $bundled.Version -or $installed.Build -ne $bundled.Build) {
          $matching = $null
          $checker = Node-Path
          foreach ($folder in @(Get-ChildItem -LiteralPath $backups -Directory -ErrorAction SilentlyContinue)) {
            try {
              $meta = Get-Content -LiteralPath (Join-Path $folder.FullName 'installer-backup.json') -Raw | ConvertFrom-Json
              if ($meta.version -eq $installed.Version -and $meta.build -eq $installed.Build) {
                if ((Invoke-Manifest $checker 'verify' $folder.FullName -Quiet) -eq 0) { $matching = $meta; break }
              }
            } catch { }
          }
          if ($matching) {
            foreach ($property in $matching.files.PSObject.Properties) {
              if ($property.Name -like '*.local.json') { continue } # older backups may list one
              $relative = $property.Name.Replace('/','\')
              $file = Join-Path $dest $relative
              if (-not (Test-Path -LiteralPath $file)) { $issues += "Missing: $relative" }
              elseif ((Hash $file) -ne $property.Value) { $issues += "Corrupt: $relative" }
            }
          } else { $issues += 'Installed build differs from bundle; no matching validated backup is available for full integrity comparison.' }
        }
      }
      $node = Node-Path
      if (-not $node) { $issues += 'Node.js missing.' }
      else {
        try { $version = [string](& $node --version); if ($LASTEXITCODE -ne 0 -or $version -notmatch '^v(\d+)\.(\d+)\.' -or [int]$Matches[1] -lt 22 -or ([int]$Matches[1] -eq 22 -and [int]$Matches[2] -lt 12)) { $issues += "Node.js unsupported or broken: $version" } else { Write-Host "Node.js: $version" } }
        catch { $issues += 'Node.js could not start.' }
        $npm = @('npm.cmd','npm.exe' | ForEach-Object { Join-Path (Split-Path -Parent $node) $_ } | Where-Object { Test-Path -LiteralPath $_ }) | Select-Object -First 1
        if (-not $npm) { $issues += 'npm missing beside Node.js.' }
        else {
          try {
            $npmVersion = [string](& cmd.exe /d /c ('"' + $npm + '" --version'))
            if ($LASTEXITCODE -ne 0 -or $npmVersion -notmatch '^\d+\.\d+') { $issues += 'npm is broken.' }
            else { Write-Host "npm: $npmVersion" }
          } catch { $issues += 'npm could not start.' }
        }
        $browserLib = Join-Path $dest 'agent\core\lib.js'
        if (Test-Path -LiteralPath $browserLib) {
          $previousCheckDir = $env:MS_AGENT_CHECK_DIR
          $env:MS_AGENT_CHECK_DIR = Join-Path $dest 'agent'
          try {
            $browser = [string](& $node -e "process.stdout.write(require(require('path').join(process.env.MS_AGENT_CHECK_DIR,'core','lib.js')).findBrowser() || '')" 2>$null)
            if ($LASTEXITCODE -ne 0 -or -not $browser) { $issues += 'Chrome or Edge not found at an agent-supported path.' }
            else { Write-Host "Browser: $browser" }
          } catch { $issues += 'Chrome or Edge could not be checked.' }
          finally { $env:MS_AGENT_CHECK_DIR = $previousCheckDir }
        } else { $issues += 'Agent browser discovery file missing.' }
        if (Test-Path -LiteralPath (Join-Path $dest 'agent\node_modules\puppeteer-core\package.json')) {
          $previousCheckDir = $env:MS_AGENT_CHECK_DIR
          $env:MS_AGENT_CHECK_DIR = Join-Path $dest 'agent'
          try { & $node -e "require(require('path').join(process.env.MS_AGENT_CHECK_DIR,'node_modules','puppeteer-core'))" 2>$null; if ($LASTEXITCODE -ne 0) { $issues += 'Puppeteer cannot load.' } else { Write-Host 'Puppeteer: loads successfully' } }
          catch { $issues += 'Puppeteer cannot load.' }
          finally { $env:MS_AGENT_CHECK_DIR = $previousCheckDir }
        } else { $issues += 'Puppeteer missing.' }
      }
      # Read only. install.ps1 sets PlayerDebugMode=1 for these CSXS versions; without it CEP hides the panel.
      $debugOff = @('9','10','11','12','13','14','15','16' | Where-Object {
        [string](Get-ItemProperty -LiteralPath "HKCU:\Software\Adobe\CSXS.$_" -Name PlayerDebugMode -ErrorAction SilentlyContinue).PlayerDebugMode -ne '1' })
      if ($debugOff.Count) { $issues += 'CEP debug mode (PlayerDebugMode) is off for CSXS ' + ($debugOff -join ', ') + '; Illustrator may hide the panel. Repair turns it on.' }
      else { Write-Host 'CEP debug mode: on for CSXS 9-16' }
      $daemonInfo = Join-Path $work 'agent-daemon.json'
      if (Test-Path -LiteralPath $daemonInfo) {
        try {
          $daemonPid = [int](Get-Content -LiteralPath $daemonInfo -Raw | ConvertFrom-Json).pid
          if ($daemonPid -gt 0 -and (Get-Process -Id $daemonPid -ErrorAction SilentlyContinue)) { Write-Host "Warm Chrome: running (agent PID $daemonPid). Install, Repair and Restore stop it first." }
        } catch { }
      }
      foreach ($issue in $issues) { Write-Host "PROBLEM: $issue" }
      if (-not $issues.Count) { Write-Host 'Healthy: required files and dependencies are present.' }
      else { exit 2 }
      break
    }
    'List' {
      $found = @(Get-ChildItem -LiteralPath $backups -Directory -ErrorAction SilentlyContinue | Where-Object { $_.Name -notlike '.pending-*' } | Sort-Object Name -Descending)
      if (-not $found.Count) { Write-Host 'No saved installer backup exists yet.' }
      foreach ($folder in $found) {
        try { $meta = Get-Content -LiteralPath (Join-Path $folder.FullName 'installer-backup.json') -Raw | ConvertFrom-Json; Write-Host "$($folder.Name) | v$($meta.version), build $($meta.build) | $($meta.created) | source $($meta.sourceTrust)" }
        catch { Write-Host "$($folder.Name) | missing or unreadable metadata (cannot restore)" }
      }
      break
    }
    'WaitAgent' { Check-Agent-Exit; break }
    'Backup' {
      $result = Save-Backup -AllowInvalid:$AllowInvalidSource
      if ($result -eq 0 -and $script:LastBackupName) { Remove-OldBackups @($script:LastBackupName) }
      exit $result
    }
    'Restore' {
      Recover-Interrupted
      if ($BackupId -notmatch '^[A-Za-z0-9._-]+$' -or $BackupId.StartsWith('.')) { throw 'Invalid backup selection.' }
      $selected = [IO.Path]::GetFullPath((Join-Path $backups $BackupId)).TrimEnd('\')
      if (-not $selected.StartsWith([IO.Path]::GetFullPath($backups).TrimEnd('\')+'\',[StringComparison]::OrdinalIgnoreCase) -or -not (Test-Path -LiteralPath $selected)) { throw 'Selected backup does not exist.' }
      $node = Node-Path
      if (-not $node) { throw 'Node.js is required to verify the selected backup.' }
      if ((Invoke-Manifest $node 'verify' $selected) -ne 0) { throw 'The selected backup is missing or corrupt. Current installation was not changed.' }
      $selectedIdentity = Identity $selected
      $ai = @(Get-Process -Name Illustrator -ErrorAction SilentlyContinue)
      if ($ai.Count) { throw 'Close Illustrator before restoring. No documents were closed.' }
      $stage = Join-Path $extRoot ('.mockup-restore-stage-'+[guid]::NewGuid().ToString('N'))
      $old = Join-Path $extRoot ('.mockup-restore-old-'+[guid]::NewGuid().ToString('N'))
      $committed = $false
      try {
        Copy-Tree $selected $stage
        if ((Invoke-Manifest $node 'verify' $stage) -ne 0) { throw 'Staged backup failed integrity check; current installation was not changed.' }
        Remove-Item -LiteralPath (Join-Path $stage 'installer-backup.json') -Force
        $saved = Save-Backup -AllowInvalid
        if ($saved -eq 2) { Write-Warning 'Current installation was damaged; no validated backup of it was saved.' }
        Check-Agent-Exit
        if (Test-Path -LiteralPath $dest) {
          # Backups hold no *.local.json; keep the installed per-PC credentials.
          & robocopy $dest $stage *.local.json /S /XJ /R:1 /W:1 /NFL /NDL /NP /XD node_modules agent-downloads agent-debug vectorizer-profile | Out-Null
          if ($LASTEXITCODE -ge 8) { throw "Could not keep local settings (robocopy exit $LASTEXITCODE); current installation was not changed." }
          Move-Item -LiteralPath $dest -Destination $old
        }
        try {
          Move-Item -LiteralPath $stage -Destination $dest
          $placed = Identity $dest
          if ($placed.Version -ne $selectedIdentity.Version -or $placed.Build -ne $selectedIdentity.Build) { throw 'Restored build identity did not match the selected backup.' }
          $committed = $true
        } catch {
          if (Test-Path -LiteralPath $old) {
            if (Test-Path -LiteralPath $dest) { Clean-Tree $dest $extRoot }
            Move-Item -LiteralPath $old -Destination $dest
          }
          throw
        }
        Write-Host "Restored: v$($placed.Version), build $($placed.Build). Restart Illustrator."
        Remove-OldBackups @($script:LastBackupName, $BackupId)
      } finally {
        if (-not $committed -and (Test-Path -LiteralPath $old) -and -not (Test-Path -LiteralPath $dest)) { Move-Item -LiteralPath $old -Destination $dest }
        if (Test-Path -LiteralPath $stage) { Clean-Tree $stage $extRoot }
        if ($committed -and (Test-Path -LiteralPath $old)) { try { Clean-Tree $old $extRoot } catch { Write-Warning "Previous install remains at $old" } }
      }
      break
    }
  }
} catch {
  Write-Host ('ERROR: '+$_.Exception.Message) -ForegroundColor Red
  exit 1
} finally {
  if ($mutationLock) { Stop-InstallerActionLog $actionLog }
  if ($mutationLock) { Exit-InstallerMutation $mutationLock }
  $hashTool.Dispose()
}
