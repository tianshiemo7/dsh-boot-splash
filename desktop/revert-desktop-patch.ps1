#requires -Version 5.1
<#
.SYNOPSIS
    Revert the dsh-boot-splash patch from an installed DSH Desktop app tree.

.DESCRIPTION
    Restores every file recorded in the latest apply-manifest (or -Manifest) from
    its verified backup copy, and removes lib/native-ui/startup-splash.html when
    the manifest recorded it as added.

    Idempotent: files already at their pre-patch sha256 are skipped, so running
    this twice is a no-op. Never deletes a backup; the manifest stays in the state
    directory for audit.

.PARAMETER AppRoot
    resources/app of the installed app. Default: resolved from $env:DSH_DESKTOP_APP or the

.PARAMETER Manifest
    Explicit manifest path. Default: the newest *.json in -StateDir (latest.json
    is preferred when present).

.PARAMETER BackupRoot
    Backup root used by the apply run. Default: <project>\.backup

.PARAMETER StateDir
    Manifest directory written by apply. Default: <project>\desktop\.state

.PARAMETER Force
    Restore even when the current file hash does not match the recorded
    post-patch hash (i.e. the file was edited by something else).

.PARAMETER Quiet
    Only print the summary (used by apply -Force).

.EXAMPLE
    powershell -ExecutionPolicy Bypass -File .\revert-desktop-patch.ps1
#>
[CmdletBinding()]
param(
    [string] $AppRoot = '',
    [string] $Manifest = '',
    [string] $BackupRoot = '',
    [string] $StateDir = '',
    [switch] $Force,
    [switch] $Quiet
)

$ErrorActionPreference = 'Stop'
$scriptDir = if ($PSScriptRoot) { $PSScriptRoot } else { Split-Path -Parent $MyInvocation.MyCommand.Path }
$ProjectRoot = Split-Path -Parent $scriptDir
. (Join-Path $ProjectRoot 'scripts\dsh-env.ps1')
$AppRoot = Resolve-DshAppRoot $AppRoot
if ([string]::IsNullOrWhiteSpace($BackupRoot)) { $BackupRoot = Join-Path $ProjectRoot '.backup' }
if ([string]::IsNullOrWhiteSpace($StateDir)) { $StateDir = Join-Path $scriptDir '.state' }

function Write-Step([string] $message) { Write-Host "  $message" }
function Write-Head([string] $message) { Write-Host "`n$message" -ForegroundColor Cyan }

function Get-Sha256([string] $path) {
    if (-not (Test-Path -LiteralPath $path)) { return $null }
    return (Get-FileHash -LiteralPath $path -Algorithm SHA256).Hash.ToLowerInvariant()
}

function Resolve-ManifestPath {
    param([string] $explicit, [string] $stateDir)
    if (-not [string]::IsNullOrWhiteSpace($explicit)) {
        if (-not (Test-Path -LiteralPath $explicit)) { throw "manifest not found: $explicit" }
        return (Resolve-Path -LiteralPath $explicit).Path
    }
    if (-not (Test-Path -LiteralPath $stateDir)) { return $null }
    $candidates = @(Get-ChildItem -LiteralPath $stateDir -Filter '*.json' -File |
        Where-Object { $_.Name -ne 'latest.json' } |
        Sort-Object LastWriteTime -Descending)
    if ($candidates.Count -eq 0) { return $null }
    return $candidates[0].FullName
}

Write-Head 'dsh-boot-splash - revert desktop patch'
if (-not (Test-Path -LiteralPath $AppRoot)) { throw "app root not found: $AppRoot" }

$manifestPath = Resolve-ManifestPath -explicit $Manifest -stateDir $StateDir
if ($null -eq $manifestPath) {
    # No manifest: the tree may still be unpatched. Report and succeed when clean.
    $markerFound = $false
    foreach ($rel in @('lib\main.js', 'lib\host-process-entry.js')) {
        $path = Join-Path $AppRoot $rel
        if (Test-Path -LiteralPath $path) {
            $text = [System.IO.File]::ReadAllText($path)
            if ($text.Contains('dsh-boot-splash:begin')) { $markerFound = $true }
        }
    }
    if ($markerFound) {
        Write-Host 'No apply manifest found, but the tree still contains dsh-boot-splash markers.' -ForegroundColor Red
        Write-Host 'Cannot restore safely without the backups. Reinstall or restore resources/app from a backup.' -ForegroundColor Red
        exit 1
    }
    Write-Host 'No manifest and no markers: nothing to revert.' -ForegroundColor Yellow
    exit 0
}

$record = [System.IO.File]::ReadAllText($manifestPath) | ConvertFrom-Json
if (-not $Quiet) {
    Write-Step ("app root  : {0}" -f $AppRoot)
    Write-Step ("manifest  : {0}" -f $manifestPath)
    Write-Step ("applied at: {0} (app {1})" -f [string] $record.appliedAt, [string] $record.appVersion)
}

$failures = 0
foreach ($file in @($record.files)) {
    $target = [string] $file.target
    if ([string]::IsNullOrWhiteSpace($target)) { $target = Join-Path $AppRoot ([string] $file.relative) }
    $relative = [string] $file.relative
    $action = [string] $file.action
    $beforeHash = if ($file.sha256Before) { ([string] $file.sha256Before).ToLowerInvariant() } else { $null }
    $afterHash = if ($file.sha256After) { ([string] $file.sha256After).ToLowerInvariant() } else { $null }
    $current = Get-Sha256 $target

    if ($action -eq 'add') {
        if ($null -eq $current) {
            Write-Step ("{0}: already absent" -f $relative)
            continue
        }
        if ($null -ne $afterHash -and $current -ne $afterHash -and -not $Force) {
            Write-Host ("WARNING: {0} changed since it was added (sha256 {1}); refusing to delete (use -Force)" -f $relative, $current.Substring(0, 12)) -ForegroundColor Yellow
            $failures++
            continue
        }
        Remove-Item -LiteralPath $target -Force
        Write-Step ("{0}: removed" -f $relative)
        continue
    }

    if ($null -eq $current) {
        Write-Host ("WARNING: {0} is missing; restore it from {1}" -f $relative, [string] $file.backup) -ForegroundColor Yellow
        $failures++
        continue
    }
    if ($null -ne $beforeHash -and $current -eq $beforeHash) {
        Write-Step ("{0}: already at the pre-patch content" -f $relative)
        continue
    }
    if ($null -ne $afterHash -and $current -ne $afterHash -and -not $Force) {
        Write-Host ("WARNING: {0} was modified after patching (sha256 {1}); refusing to overwrite (use -Force)" -f $relative, $current.Substring(0, 12)) -ForegroundColor Yellow
        $failures++
        continue
    }
    $backup = [string] $file.backup
    if ([string]::IsNullOrWhiteSpace($backup) -or -not (Test-Path -LiteralPath $backup)) {
        Write-Host ("ERROR: backup missing for {0}: {1}" -f $relative, $backup) -ForegroundColor Red
        $failures++
        continue
    }
    $backupHash = Get-Sha256 $backup
    if ($null -ne $beforeHash -and $backupHash -ne $beforeHash) {
        Write-Host ("ERROR: backup for {0} does not match the recorded pre-patch hash" -f $relative) -ForegroundColor Red
        $failures++
        continue
    }
    Copy-Item -LiteralPath $backup -Destination $target -Force
    $restored = Get-Sha256 $target
    if ($null -ne $beforeHash -and $restored -ne $beforeHash) {
        Write-Host ("ERROR: restore verification failed for {0}" -f $relative) -ForegroundColor Red
        $failures++
        continue
    }
    Write-Step ("{0}: restored (sha256 {1})" -f $relative, $restored.Substring(0, 12))
}

if ($failures -gt 0) {
    Write-Host ("`nRevert incomplete: {0} problem(s). See warnings above." -f $failures) -ForegroundColor Red
    exit 1
}
Write-Host "`nReverted. Restart DSH Desktop to drop the splash." -ForegroundColor Green
exit 0

