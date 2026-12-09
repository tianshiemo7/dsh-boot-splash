#requires -Version 5.1
<#
.SYNOPSIS
  Uninstall dsh-boot-splash from a DSH Desktop profile.

.DESCRIPTION
  Reverses install\\install-plugin.ps1:

    1. removes the managed loader block from <profile>\\cordis.patch.yml
       (between the BEGIN/END markers; nothing else in the file is touched),
    2. removes the <profile>\\node_modules\\dsh-boot-splash junction when it
       points at this project.

  It never touches the pnpm metadata files or the Desktop installation; the
  remaining node_modules directory is harmless and the Desktop treats the
  profile as already materialised. Defaults to a dry run; pass -Apply to write.

.PARAMETER ProjectRoot
  This plugin's package root. Defaults to the parent of install\\.

.PARAMETER ProfileDir
  DSH profile directory. Defaults to %USERPROFILE%\\.dsh\\profiles\\desktop.

.PARAMETER Apply
  Actually perform the changes.

.PARAMETER Force
  Remove the junction even when its target is not this project.
#>
[CmdletBinding()]
param(
  [string]$ProjectRoot = '',
  [string]$ProfileDir = '',
  [switch]$Apply,
  [switch]$DryRun,
  [switch]$Force
)

Set-StrictMode -Version 2.0
$ErrorActionPreference = 'Stop'

if ([string]::IsNullOrWhiteSpace($ProjectRoot)) { $ProjectRoot = Split-Path -Parent $PSScriptRoot }
if ([string]::IsNullOrWhiteSpace($ProfileDir)) { $ProfileDir = Join-Path $env:USERPROFILE '.dsh\profiles\desktop' }

$PackageName = 'dsh-boot-splash'
$BeginMarker = '# BEGIN dsh-boot-splash (managed by install/install-plugin.ps1)'
$EndMarker = '# END dsh-boot-splash'

function Fail([string]$Message) {
  Write-Host ''
  Write-Host "ERROR: $Message" -ForegroundColor Red
  exit 1
}
function Info([string]$Message) { Write-Host $Message }
function Step([string]$Message) { Write-Host ''; Write-Host "== $Message" -ForegroundColor Cyan }

function Resolve-FullPath([string]$Path) {
  return ([System.IO.Path]::GetFullPath($Path)).TrimEnd('\', '/')
}

function Get-LinkState([string]$Path) {
  if (-not (Test-Path -LiteralPath $Path)) {
    return @{ Exists = $false; IsLink = $false; Target = $null }
  }
  $item = Get-Item -LiteralPath $Path -Force
  $isReparse = ($item.Attributes -band [System.IO.FileAttributes]::ReparsePoint) -ne 0
  $target = $null
  if ($isReparse) {
    $property = $item.PSObject.Properties['Target']
    if ($null -ne $property) {
      $value = $property.Value
      if ($value -is [array]) { if ($value.Count -gt 0) { $target = [string]$value[0] } }
      elseif ($value) { $target = [string]$value }
    }
  }
  return @{ Exists = $true; IsLink = $isReparse; Target = $target }
}

function Remove-ManagedBlock([string]$Text) {
  $pattern = '(?ms)^' + [regex]::Escape($BeginMarker) + '.*?^' + [regex]::Escape($EndMarker) + '[^\r\n]*\r?\n?'
  return [regex]::Replace($Text, $pattern, '')
}

$ProjectRoot = Resolve-FullPath $ProjectRoot
$ProfileDir = Resolve-FullPath $ProfileDir
$patchPath = Join-Path $ProfileDir 'cordis.patch.yml'
$junctionPath = Join-Path (Join-Path $ProfileDir 'node_modules') $PackageName

Step 'Inspect'
if (-not (Test-Path -LiteralPath (Join-Path $ProfileDir 'package.json'))) { Fail "profile not found: $ProfileDir" }
if (-not (Test-Path -LiteralPath $patchPath)) { Fail "profile has no cordis.patch.yml: $patchPath" }

$patchText = [System.IO.File]::ReadAllText($patchPath)
$hasBlock = $patchText.Contains($BeginMarker) -and $patchText.Contains($EndMarker)
$junction = Get-LinkState $junctionPath
$junctionIsOurs = $junction.Exists -and $junction.IsLink -and $junction.Target -and ((Resolve-FullPath $junction.Target) -eq $ProjectRoot)

Info "project root : $ProjectRoot"
Info "profile dir  : $ProfileDir"
Info "loader block : $(if ($hasBlock) { 'present' } else { 'absent' })"
if ($junction.Exists) {
  Info "junction     : link=$($junction.IsLink) target=$($junction.Target)"
} else {
  Info 'junction     : absent'
}
Info ("mode         : " + $(if ($Apply) { 'APPLY (writes profile)' } else { 'DRY RUN (no changes; pass -Apply to write)' }))

if ($junction.Exists -and -not $junction.IsLink -and -not $Force) {
  Fail "node_modules\$PackageName is a real directory; refusing to delete it without -Force"
}
if ($junction.Exists -and $junction.IsLink -and -not $junctionIsOurs -and -not $Force) {
  Fail "node_modules\$PackageName points at '$($junction.Target)', not this project; pass -Force to remove it anyway"
}

if (-not $hasBlock -and -not $junction.Exists) {
  Info ''
  Info 'Nothing to uninstall.'
  exit 0
}

Step 'Plan'
if ($hasBlock) { Info "1. remove managed block from $patchPath" } else { Info '1. loader block : nothing to remove' }
if ($junction.Exists) { Info "2. remove junction $junctionPath" } else { Info '2. junction      : nothing to remove' }

if (-not $Apply -or $DryRun) {
  Write-Host ''
  Write-Host 'DRY RUN - nothing written. Re-run with -Apply to uninstall.' -ForegroundColor Yellow
  exit 0
}

Step 'Apply'
if ($hasBlock) {
  $backupRoot = Join-Path $ProjectRoot '.backup'
  $timestamp = Get-Date -Format 'yyyyMMdd-HHmmss'
  $backupDir = Join-Path $backupRoot ("$timestamp-uninstall")
  New-Item -ItemType Directory -Force -Path $backupDir | Out-Null
  Copy-Item -LiteralPath $patchPath -Destination (Join-Path $backupDir 'cordis.patch.yml') -Force
  $encoding = New-Object System.Text.UTF8Encoding($false)
  [System.IO.File]::WriteAllText($patchPath, (Remove-ManagedBlock $patchText), $encoding)
  Info "removed loader block (backup: $backupDir)"
} else {
  Info 'loader block : already absent'
}

if ($junction.Exists) {
  Remove-Item -LiteralPath $junctionPath -Force -Recurse
  Info "removed junction $junctionPath"
} else {
  Info 'junction less : already absent'
}

Step 'Verify'
$afterText = [System.IO.File]::ReadAllText($patchPath)
if ($afterText.Contains($BeginMarker) -or $afterText.Contains($EndMarker)) {
  Write-Host 'FAIL: loader markers are still present' -ForegroundColor Red
  exit 1
}
if (Test-Path -LiteralPath $junctionPath) {
  Write-Host 'FAIL: junction still exists' -ForegroundColor Red
  exit 1
}
Info 'ok: loader block removed, junction removed'
Info ''
Info 'Restart DSH Desktop to boot without the splash.'
