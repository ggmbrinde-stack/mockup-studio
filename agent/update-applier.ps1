param(
  [ValidateSet('apply','restore')][string]$Mode = 'apply',
  [string]$Source, [string]$Dest, [string]$Backup, [string]$Status,
  [string]$Version, [string]$Previous, [string]$TargetId, [string]$Commit,
  [string]$ExpectedCurrent, [string]$ExpectedCommit, [string]$ExpectedDependencyLock,
  [string]$RequestLock, [int]$RequestOwner
)
$ErrorActionPreference = 'Stop'
function Write-Status($data) {
  $data.time = (Get-Date).ToUniversalTime().ToString('o')
  $tmp = $Status + '.tmp'
  [IO.File]::WriteAllText($tmp, (ConvertTo-Json -Compress -Depth 8 -InputObject $data), (New-Object System.Text.UTF8Encoding($false)))
  Move-Item -LiteralPath $tmp -Destination $Status -Force
}
function Version([string]$root) {
  $xml = [IO.File]::ReadAllText((Join-Path $root 'CSXS\manifest.xml'))
  $m = [regex]::Match($xml, 'ExtensionBundleVersion="([0-9]+(?:\.[0-9]+){1,3})"')
  if (-not $m.Success) { throw "Invalid manifest: $root" }
  return $m.Groups[1].Value
}
function Hash-File([string]$file) {
  $stream = [IO.File]::OpenRead($file)
  $sha = [Security.Cryptography.SHA256]::Create()
  try { return [BitConverter]::ToString($sha.ComputeHash($stream)).Replace('-','').ToLowerInvariant() }
  finally { $stream.Dispose(); $sha.Dispose() }
}
function Hash-Tree([string]$root) {
  $result = @{}
  $base = [IO.Path]::GetFullPath($root).TrimEnd('\')
  foreach ($f in (Get-ChildItem -LiteralPath $base -Recurse -File -Force)) {
    $rel = $f.FullName.Substring($base.Length + 1).Replace('\','/')
    if ($f.Attributes -band [IO.FileAttributes]::ReparsePoint) { throw "Link in update tree: $rel" }
    if ($rel -match '(^|/)(node_modules|agent-downloads|agent-debug|vectorizer-profile|\.git)(/|$)' -or
        $rel -match '(^|/)(agent-status[^/]*\.json|agent-daemon\.json|agent-log\.txt|log\.txt|updater-backup\.json)$' -or
        $rel -match '\.zip$') { continue }
    $result[$rel] = Hash-File $f.FullName
  }
  return $result
}
function Assert-Mirror([string]$from, [string]$to) {
  $a = Hash-Tree $from; $b = Hash-Tree $to
  if ($a.Count -ne $b.Count) { throw 'Copied file count does not match.' }
  foreach ($key in $a.Keys) { if ($a[$key] -ne $b[$key]) { throw "Copied file mismatch: $key" } }
  foreach ($required in @('CSXS/manifest.xml','dist/index.html','host/core.jsx','host/place.jsx','agent/run.js')) {
    if (-not $b.ContainsKey($required)) { throw "Missing required file: $required" }
  }
}
function Assert-Backup([string]$root) {
  $meta = Join-Path $root 'updater-backup.json'
  if (-not (Test-Path -LiteralPath $meta)) { throw "Backup has no integrity manifest: $root" }
  $expected = Get-Content -LiteralPath $meta -Raw | ConvertFrom-Json
  if ($expected.format -ne 1 -or $expected.version -ne (Version $root)) { throw 'Backup identity is invalid.' }
  $actual = Hash-Tree $root
  $properties = @($expected.files.PSObject.Properties)
  if ($properties.Count -ne $actual.Count) { throw 'Backup file count differs from its manifest.' }
  foreach ($p in $properties) { if ($actual[$p.Name] -ne $p.Value) { throw "Backup file is corrupt: $($p.Name)" } }
  return $expected
}
function Copy-Tree([string]$from,[string]$to) {
  New-Item -ItemType Directory -Path $to -Force | Out-Null
  & robocopy $from $to /MIR /XJ /R:1 /W:1 /NFL /NDL /NP /XD node_modules agent-downloads agent-debug vectorizer-profile .git /XF updater-backup.json agent-status*.json agent-daemon.json agent-log.txt log.txt *.zip | Out-Null
  if ($LASTEXITCODE -ge 8) { throw "Copy failed (robocopy $LASTEXITCODE)." }
}
function Remove-PartialBackup([string]$backupPath) {
  $full = [IO.Path]::GetFullPath($backupPath)
  $parent = [IO.Path]::GetDirectoryName($full)
  if (-not $parent -or $parent -eq [IO.Path]::GetPathRoot($parent)) { throw 'Unsafe backup parent.' }
  $partialPath = [IO.Path]::GetFullPath($full + '.partial')
  if ($partialPath -ne ($full + '.partial') -or -not $partialPath.StartsWith($parent + [IO.Path]::DirectorySeparatorChar, [StringComparison]::OrdinalIgnoreCase)) {
    throw 'Unsafe partial backup path.'
  }
  if (-not (Test-Path -LiteralPath $partialPath)) { return }
  $entry = Get-Item -LiteralPath $partialPath -Force
  if (-not $entry.PSIsContainer -or ($entry.Attributes -band [IO.FileAttributes]::ReparsePoint)) { throw 'Partial backup is not a plain directory.' }
  foreach ($nested in (Get-ChildItem -LiteralPath $partialPath -Force -Recurse)) {
    if ($nested.Attributes -band [IO.FileAttributes]::ReparsePoint) { throw 'Partial backup contains a link; review it manually.' }
  }
  Remove-Item -LiteralPath $partialPath -Recurse -Force -ErrorAction Stop
}
$lock = $null; $backupReady = $false; $liveTouched = $false; $rolledBack = $false; $rollbackError = ''
$partialOwned = $false; $partialCleanupError = ''; $partial = ''
try {
  $lockDir = Join-Path $env:LOCALAPPDATA 'MockupStudio'
  New-Item -ItemType Directory -Path $lockDir -Force | Out-Null
  $lockPath = Join-Path $lockDir 'installer.lock'
  try { $lock = [IO.File]::Open($lockPath,[IO.FileMode]::OpenOrCreate,[IO.FileAccess]::ReadWrite,[IO.FileShare]::None) }
  catch { throw 'Another installer or update action is running.' }
  if ($RequestLock) {
    $request = Get-Content -LiteralPath $RequestLock -Raw | ConvertFrom-Json
    if ($request.pid -ne $RequestOwner -or $request.status -cne $Status) { throw 'The update request no longer owns the install.' }
  }
  if ((Version $Dest) -ne $ExpectedCurrent) { throw 'The installed version changed while the update was preparing.' }
  $currentCommit = ''
  $currentInfo = Join-Path $Dest 'build-info.json'
  if (Test-Path -LiteralPath $currentInfo) {
    $currentBuild = Get-Content -LiteralPath $currentInfo -Raw | ConvertFrom-Json
    $currentCommit = [string]$currentBuild.commit
  }
  if ($currentCommit -ne $ExpectedCommit) { throw 'The installed build changed while the update was preparing.' }
  if ($ExpectedDependencyLock -and (Hash-File (Join-Path $Dest 'agent\node_modules\.package-lock.json')) -ne $ExpectedDependencyLock) {
    throw 'The installed dependency tree changed while the update was preparing.'
  }
  if ($Mode -eq 'restore') { $null = Assert-Backup $Source }
  if ((Version $Source) -ne $Version) { throw 'Selected target manifest changed.' }
  if (Test-Path -LiteralPath $Backup) { throw 'Backup destination already exists.' }
  $partial = $Backup + '.partial'
  # This action's exact partial name is safe to discard under the shared exclusive lock.
  Remove-PartialBackup $Backup
  $partialOwned = $true
  Copy-Tree $Dest $partial
  Assert-Mirror $Dest $partial
  $meta = @{ format=1; version=(Version $Dest); commit=''; date=''; files=(Hash-Tree $partial) }
  $buildPath = Join-Path $Dest 'build-info.json'
  if (Test-Path -LiteralPath $buildPath) {
    $build = Get-Content -LiteralPath $buildPath -Raw | ConvertFrom-Json
    $meta.commit = [string]$build.commit; $meta.date = [string]$build.date
  }
  [IO.File]::WriteAllText((Join-Path $partial 'updater-backup.json'), (ConvertTo-Json -Depth 8 -InputObject $meta), (New-Object System.Text.UTF8Encoding($false)))
  $null = Assert-Backup $partial
  Move-Item -LiteralPath $partial -Destination $Backup
  $null = Assert-Backup $Backup
  $backupReady = $true
  $liveTouched = $true
  Copy-Tree $Source $Dest
  Assert-Mirror $Source $Dest
  if ((Version $Dest) -ne $Version) { throw 'Installed manifest does not match the selected target.' }
  if ($Commit) {
    $info = Get-Content -LiteralPath (Join-Path $Dest 'build-info.json') -Raw | ConvertFrom-Json
    if ($info.commit -ne $Commit) { throw 'Installed commit identity does not match.' }
  }
  Write-Status @{ state=$(if ($Mode -eq 'restore') {'restored'} else {'done'}); version=$Version; targetId=$TargetId; commit=$Commit; previous=$Previous; backup=$Backup; restart=$true }
} catch {
  $message = $_.Exception.Message
  if ($partialOwned) { try { Remove-PartialBackup $Backup } catch { $partialCleanupError = $_.Exception.Message } }
  if ($backupReady -and $liveTouched) {
    try { $null = Assert-Backup $Backup; Copy-Tree $Backup $Dest; Assert-Mirror $Backup $Dest; $rolledBack = $true }
    catch { $rollbackError = $_.Exception.Message }
  }
  Write-Status @{ state='error'; message=$message; rolledBack=$rolledBack; rollbackError=$rollbackError; backup=$(if ($backupReady) {$Backup} else {''}); partialBackup=$(if ($partialCleanupError) {$partial} else {''}); partialCleanupError=$partialCleanupError; liveTouched=$liveTouched; mode=$Mode }
  exit 1
} finally { if ($lock) { $lock.Dispose() } }
