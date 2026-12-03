param([string]$Work, [string]$Status, [int]$OwnerPid)
$ErrorActionPreference = 'Stop'
$gate = $null
$installer = $null
$busy = 'Another update request is still active.'
try {
  $gatePath = Join-Path $Work 'agent-update.gate'
  try { $gate = [IO.File]::Open($gatePath, 'OpenOrCreate', 'ReadWrite', 'None') }
  catch [IO.IOException] { throw $busy }

  $request = Join-Path $Work 'agent-update.lock'
  if ([IO.File]::Exists($request)) {
    $previous = Get-Content -LiteralPath $request -Raw | ConvertFrom-Json
    if (-not $previous.status -or $previous.pid -isnot [ValueType] -or $previous.pid -le 0) {
      throw 'The update request record is invalid. Check for active updater processes before repairing it.'
    }
    if (Get-Process -Id $previous.pid -ErrorAction SilentlyContinue) { throw $busy }

    # A dead Node process may have left its PowerShell applier running.
    $local = Join-Path $env:LOCALAPPDATA 'MockupStudio'
    New-Item -ItemType Directory -Force -Path $local | Out-Null
    try { $installer = [IO.File]::Open((Join-Path $local 'installer.lock'), 'OpenOrCreate', 'ReadWrite', 'None') }
    catch [IO.IOException] { throw $busy }
  }

  $record = @{ pid = $OwnerPid; status = $Status } | ConvertTo-Json -Compress
  $temp = "$request.$OwnerPid.tmp"
  [IO.File]::WriteAllText($temp, $record)
  Move-Item -LiteralPath $temp -Destination $request -Force
} catch {
  [Console]::Error.WriteLine($_.Exception.Message)
  exit 1
} finally {
  if ($installer) { $installer.Dispose() }
  if ($gate) { $gate.Dispose() }
}
