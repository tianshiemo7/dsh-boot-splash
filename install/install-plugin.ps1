#Requires -Version 5.1
<#
.SYNOPSIS
  Install dsh-boot-splash into a DSH Desktop profile by junction + loader row.

.DESCRIPTION
  Two steps, both idempotent and both reversible by uninstall-plugin.ps1:

    1. Junction  <profile>\node_modules\dsh-boot-splash  ->  <ProjectRoot>
    2. Loader    a managed `- insert: [{id: boot-splash, name: dsh-boot-splash}]`
                 block appended to <profile>\cordis.patch.yml

  WHY THIS MODE (verified against the shipped app, DSH Desktop 2.0.18 /
  dsh 0.2.1-rc.2):

    * A Loader row's bare `name` is resolved by the Desktop's profile package
      resolver (app\lib\index.js, `installProfilePackageResolver`), which
      selects a package through `findOverlayPackage`: profile first, Desktop
      installation second, then resolves it with
      `createRequire(<profile>\package.json)`. A directory inside
      <profile>\node_modules is therefore exactly what a bare row name needs.
    * `findOverlayPackage` accepts the profile candidate only when its
      package.json is lexically inside <profile>\node_modules; a junction
      resolves lexically there (verified), so a junction is a valid candidate
      without a pnpm dependency entry.
    * The profile node half (`prepareDesktopProfile`) throws on a duplicate
      Loader entry id, so this script refuses to append `boot-splash` when the
      id already exists outside the managed markers.
    * There is no `dsh` CLI in the packaged install and the profile has no
      node_modules/pnpm-lock, so "add a dependency and run pnpm" would require
      bootstrapping a package manager the app already owns. A junction needs no
      pnpm run at all. The first Desktop boot that finds node_modules runs the
      app's own packaged pnpm install once (it materialises `.modules.yaml` and
      `pnpm-lock.yaml`); that install keeps the junction (verified with pnpm
      11.8.0 under nodeLinker: hoisted), and later boots skip migration.

  The script NEVER modifies the DSH installation, never runs pnpm, and never
  restarts or kills DSH. Defaults to a dry run; pass -Apply to write.

.PARAMETER ProjectRoot
  This plugin's package root (contains package.json, lib/, cordis.patch.yml).
  Defaults to the parent of install\.

.PARAMETER ProfileDir
  DSH profile directory. Defaults to %USERPROFILE%\.dsh\profiles\desktop.

.PARAMETER Apply
  Actually perform the changes. Without it the script only prints its plan.

.PARAMETER DryRun
  Explicit alias for the default; kept so the safe mode can be named.

.PARAMETER Force
  Replace a junction whose target is not this project. Never replaces a real
  directory.

.EXAMPLE
  powershell -ExecutionPolicy Bypass -File .\install\install-plugin.ps1

.EXAMPLE
  powershell -ExecutionPolicy Bypass -File .\install\install-plugin.ps1 -Apply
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

# $PSScriptRoot is not populated during parameter binding on Windows PowerShell 5.1.
if ([string]::IsNullOrWhiteSpace($ProjectRoot)) { $ProjectRoot = Split-Path -Parent $PSScriptRoot }
if ([string]::IsNullOrWhiteSpace($ProfileDir)) { $ProfileDir = Join-Path $env:USERPROFILE '.dsh\profiles\desktop' }

$PackageName = 'dsh-boot-splash'
$RowId = 'boot-splash'
$BeginMarker = '# BEGIN dsh-boot-splash (managed by install/install-plugin.ps1)'
$EndMarker = '# END dsh-boot-splash'

function Fail([string]$Message) {
    Write-Host ''
    Write-Host "ERROR: $Message" -ForegroundColor Red
    exit 1
}

function Info([string]$Message) {
    Write-Host $Message
}

function Step([string]$Message) {
    Write-Host ''
    Write-Host "== $Message" -ForegroundColor Cyan
}

function Resolve-FullPath([string]$Path) {
    $full = [System.IO.Path]::GetFullPath($Path)
    return $full.TrimEnd('\', '/')
}

function Get-Newline([string]$Text) {
    if ($Text -match "`r`n") { return "`r`n" }
    return "`n"
}

function Get-ManagedBlock([string]$Newline) {
    return (@(
        $BeginMarker
        '- insert:'
        "    - id: $RowId"
        "      name: $PackageName"
        $EndMarker
    ) -join $Newline)
}

function Remove-ManagedBlock([string]$Text) {
    $pattern = '(?ms)^' + [regex]::Escape($BeginMarker) + '.*?^' + [regex]::Escape($EndMarker) + '[^\r\n]*\r?\n?'
    return [regex]::Replace($Text, $pattern, '')
}

function Test-ManagedBlock([string]$Text) {
    return $Text.Contains($BeginMarker) -and $Text.Contains($EndMarker)
}

function Get-ManagedBlockText([string]$Text) {
    $begin = $Text.IndexOf($BeginMarker)
    if ($begin -lt 0) { return $null }
    $end = $Text.IndexOf($EndMarker, $begin)
    if ($end -lt 0) { return $null }
    $end += $EndMarker.Length
    return $Text.Substring($begin, $end - $begin)
}

function Test-RowOutsideBlock([string]$Text) {
    $stripped = Remove-ManagedBlock $Text
    return $stripped -match ('(?m)^\s*-\s*id:\s*' + [regex]::Escape($RowId) + '\s*$')
}

function Get-JunctionState([string]$Path) {
    if (-not (Test-Path -LiteralPath $Path)) {
        return @{ Exists = $false; IsLink = $false; Target = $null; IsDirectory = $false }
    }
    $item = Get-Item -LiteralPath $Path -Force
    $isReparse = ($item.Attributes -band [System.IO.FileAttributes]::ReparsePoint) -ne 0
    $target = $null
    if ($isReparse) {
        # Windows PowerShell 5.1 exposes `Target` only for reparse points; plain
        # directories omit the property entirely under Set-StrictMode.
        $targetProperty = $item.PSObject.Properties['Target']
        if ($null -ne $targetProperty) {
            $targetValue = $targetProperty.Value
            if ($targetValue -is [array]) { if ($targetValue.Count -gt 0) { $target = [string]$targetValue[0] } }
            elseif ($targetValue) { $target = [string]$targetValue }
        }
    }
    return @{
        Exists = $true
        IsLink = $isReparse
        Target = $target
        IsDirectory = $item.PSIsContainer
    }
}

function Write-Utf8NoBom([string]$Path, [string]$Text) {
    $encoding = New-Object System.Text.UTF8Encoding($false)
    [System.IO.File]::WriteAllText($Path, $Text, $encoding)
}

# ---------------------------------------------------------------- validation

$ProjectRoot = Resolve-FullPath $ProjectRoot
$ProfileDir = Resolve-FullPath $ProfileDir

Step 'Validate inputs'

if (-not (Test-Path -LiteralPath (Join-Path $ProjectRoot 'package.json'))) {
    Fail "ProjectRoot does not look like the plugin package: $ProjectRoot"
}
if (-not (Test-Path -LiteralPath (Join-Path $ProjectRoot 'lib\index.js'))) { Fail "missing $ProjectRoot\lib\index.js" }
if (-not (Test-Path -LiteralPath (Join-Path $ProjectRoot 'lib\client.js'))) { Fail "missing $ProjectRoot\lib\client.js" }
if (-not (Test-Path -LiteralPath (Join-Path $ProjectRoot 'cordis.patch.yml'))) { Fail "missing $ProjectRoot\cordis.patch.yml" }

$manifest = Get-Content -LiteralPath (Join-Path $ProjectRoot 'package.json') -Raw | ConvertFrom-Json
if ($manifest.name -ne $PackageName) {
    Fail "package.json name is '$($manifest.name)', expected '$PackageName'"
}
if (-not $manifest.dsh.client -or $manifest.dsh.client.platform -ne 'web') {
    Fail 'package.json must declare dsh.client.platform = "web" (browser half)'
}

$profileManifestPath = Join-Path $ProfileDir 'package.json'
$patchPath = Join-Path $ProfileDir 'cordis.patch.yml'
$modulesDir = Join-Path $ProfileDir 'node_modules'
$junctionPath = Join-Path $modulesDir $PackageName

if (-not (Test-Path -LiteralPath $profileManifestPath)) {
    Fail "profile not found (missing package.json): $ProfileDir"
}
if (-not (Test-Path -LiteralPath $patchPath)) {
    Fail "profile has no cordis.patch.yml: $patchPath"
}

Info "project root : $ProjectRoot"
Info "profile dir  : $ProfileDir"
Info "package      : $PackageName $($manifest.version)"
Info ("mode         : " + $(if ($Apply) { 'APPLY (writes profile)' } else { 'DRY RUN (no changes; pass -Apply to write)' }))

# ------------------------------------------------------------------- inspect

Step 'Inspect current state'

$junction = Get-JunctionState $junctionPath
$patchText = [System.IO.File]::ReadAllText($patchPath)
$newline = Get-Newline $patchText
$managedBlock = Test-ManagedBlock $patchText
$rowOutside = Test-RowOutsideBlock $patchText
$currentBlock = Get-ManagedBlockText $patchText
$desiredBlock = Get-ManagedBlock $newline

$needsJunction = $true
$junctionProblem = $null
if ($junction.Exists) {
    if (-not $junction.IsLink) {
        $junctionProblem = "node_modules\$PackageName already exists and is a real directory (not a junction). Refusing to touch it; remove it manually if it is stale."
    } elseif ($junction.Target -and ((Resolve-FullPath $junction.Target) -eq $ProjectRoot)) {
        $needsJunction = $false
    } else {
        $junctionProblem = "node_modules\$PackageName is a junction to '$($junction.Target)', not to this project."
    }
}

$needsRow = $true
$rowProblem = $null
if ($managedBlock) {
    if (($currentBlock -replace "`r`n", "`n") -eq ($desiredBlock -replace "`r`n", "`n")) { $needsRow = $false }
} elseif ($rowOutside) {
    $needsRow = $false
    $rowProblem = "A Loader row '$RowId' already exists outside the managed markers; leaving it alone (a second insert would duplicate the id and fail boot)."
}

if ($junction.Exists) {
    Info ("junction     : exists  link={0} target={1}" -f $junction.IsLink, $junction.Target)
} else {
    Info 'junction     : absent'
}
Info ("loader row   : {0}" -f $(if ($needsRow) { if ($managedBlock) { 'managed block present but stale -> rewrite' } else { 'append managed block' } } else { 'already present' }))
if ($junctionProblem) { Info "note         : $junctionProblem" }
if ($rowProblem) { Info "note         : $rowProblem" }

if ($junctionProblem -and -not $Force) { Fail $junctionProblem }
if ($junctionProblem -and $Force) { Info 'FORCE        : replacing the existing junction' }

$autoMigration = (-not (Test-Path -LiteralPath (Join-Path $profileManifestPath '..\pnpm-lock.yaml')))
Info 'resolution   : bare row name -> Desktop profile package resolver'
Info '               findOverlayPackage(profile first, install fallback) -> createRequire(<profile>\package.json)'
Info '               => <profile>\node_modules\dsh-boot-splash is the exact candidate the resolver accepts'
Info '               first boot after install: Desktop runs its packaged pnpm install once (no-op graph),'
Info '               writes .modules.yaml + pnpm-lock.yaml, keeps the junction; later boots skip migration.'

if (-not $needsJunction -and -not $needsRow) {
    Step 'Already installed — nothing to do'
    Info "Reload/restart DSH Desktop if the splash is not visible yet."
    exit 0
}

# --------------------------------------------------------------------- plan

Step 'Plan'
if ($needsJunction) {
    Info ("1. create junction : {0}  ->  {1}" -f $junctionPath, $ProjectRoot)
} else {
    Info '1. junction        : unchanged'
}
if ($needsRow) {
    Info '2. patch           : write managed block into'
    Info ("                     {0}" -f $patchPath)
    Info ("                     ({0})" -f $desiredBlock.Replace($newline, ' '))
} else {
    Info '2. patch           : unchanged'
}
Info ("3. backup          : {0}" -f (Join-Path $ProjectRoot ('.backup\' + (Get-Date -Format 'yyyyMMdd-HHmmss'))))

if (-not $Apply) {
    Step 'Dry run complete — no files were modified'
    Info 'Re-run with -Apply to perform the plan above.'
    exit 0
}

# -------------------------------------------------------------------- apply

$stamp = Get-Date -Format 'yyyyMMdd-HHmmss'
$backupDir = Join-Path $ProjectRoot ('.backup\' + $stamp)
New-Item -ItemType Directory -Path $backupDir -Force | Out-Null

$backups = @()
$actions = @()

if ($needsRow) {
    $patchBackup = Join-Path $backupDir 'cordis.patch.yml'
    Copy-Item -LiteralPath $patchPath -Destination $patchBackup -Force
    $backups += $patchBackup
}

Step 'Apply: junction'
if ($needsJunction) {
    if (-not (Test-Path -LiteralPath $modulesDir)) {
        New-Item -ItemType Directory -Path $modulesDir -Force | Out-Null
        $actions += "created directory $modulesDir"
    }
    if ($junction.Exists -and $Force) {
        Remove-Item -LiteralPath $junctionPath -Force -Recurse
        $actions += "removed existing junction $junctionPath"
    }
    New-Item -ItemType Junction -Path $junctionPath -Target $ProjectRoot | Out-Null
    $actions += "created junction $junctionPath -> $ProjectRoot"
    Info "created: $junctionPath -> $ProjectRoot"
} else {
    Info 'unchanged'
}

Step 'Apply: loader row'
if ($needsRow) {
    $nextText = $patchText
    if ($managedBlock) {
        $nextText = Remove-ManagedBlock $patchText
    }
    if ($nextText.Length -gt 0 -and -not $nextText.EndsWith($newline)) { $nextText += $newline }
    if ($nextText.Length -gt 0 -and -not ($nextText -match "(?m)^\s*$")) { $nextText += $newline }
    $nextText += $desiredBlock + $newline

    $tempPath = $patchPath + '.dshs-tmp'
    Write-Utf8NoBom $tempPath $nextText
    Move-Item -LiteralPath $tempPath -Destination $patchPath -Force
    $actions += "wrote managed insert block to $patchPath"
    Info "wrote: $patchPath"
} else {
    Info 'unchanged'
}

$backupManifest = @{
    tool = 'install-plugin.ps1'
    timestamp = $stamp
    package = $PackageName
    projectRoot = $ProjectRoot
    profileDir = $ProfileDir
    patchPath = $patchPath
    junctionPath = $junctionPath
    junctionTarget = $ProjectRoot
    rowId = $RowId
    actions = $actions
    backups = $backups
    preexisting = @{
        junctionExisted = $junction.Exists
        junctionTarget = $junction.Target
        managedBlockExisted = $managedBlock
        rowOutsideBlockExisted = $rowOutside
        nodeModulesExisted = (Test-Path -LiteralPath $modulesDir)
    }
}
Write-Utf8NoBom (Join-Path $backupDir 'install-manifest.json') ($backupManifest | ConvertTo-Json -Depth 8)

# ---------------------------------------------------------------- verify

Step 'Verify'
$ok = $true

$junctionAfter = Get-JunctionState $junctionPath
if (-not $junctionAfter.Exists -or -not $junctionAfter.IsLink) {
    Write-Host 'FAIL: junction missing or not a link' -ForegroundColor Red; $ok = $false
} elseif ((Resolve-FullPath $junctionAfter.Target) -ne $ProjectRoot) {
    Write-Host "FAIL: junction target is $($junctionAfter.Target)" -ForegroundColor Red; $ok = $false
} else {
    Info "ok: junction -> $($junctionAfter.Target)"
}

$packageAfter = Get-Content -LiteralPath (Join-Path $junctionPath 'package.json') -Raw | ConvertFrom-Json
if ($packageAfter.name -eq $PackageName) {
    Info "ok: junction package manifest reads $($packageAfter.name)@$($packageAfter.version)"
} else {
    Write-Host 'FAIL: package.json is not readable through the junction' -ForegroundColor Red; $ok = $false
}

$patchAfter = [System.IO.File]::ReadAllText($patchPath)
$blockCount = ([regex]::Matches($patchAfter, [regex]::Escape($BeginMarker))).Count
if ($blockCount -ne 1) {
    Write-Host "FAIL: expected exactly one managed block, found $blockCount" -ForegroundColor Red; $ok = $false
} else {
    Info 'ok: exactly one managed insert block'
}
if (Test-RowOutsideBlock $patchAfter) {
    Write-Host "FAIL: a second '$RowId' row exists outside the managed block" -ForegroundColor Red; $ok = $false
} else {
    Info 'ok: no duplicate loader row id'
}

$nodeCommand = Get-Command node -ErrorAction SilentlyContinue
if ($nodeCommand) {
    $checkScript = Join-Path $ProjectRoot 'test\resolve-check.mjs'
    if (Test-Path -LiteralPath $checkScript) {
        try {
            $json = & $nodeCommand.Source $checkScript $ProfileDir 2>$null
            $resolution = $json | ConvertFrom-Json
            if ($resolution.selected -eq 'profile' -and $resolution.clientFileExists) {
                Info "ok: node resolver selects the profile copy ($($resolution.resolvedEntry))"
                Info "ok: client bundle present ($($resolution.clientFile))"
            } else {
                Write-Host "FAIL: node resolver check: selected=$($resolution.selected) clientFileExists=$($resolution.clientFileExists)" -ForegroundColor Red
                $ok = $false
            }
        } catch {
            Info "note: node resolver check skipped ($($_.Exception.Message))"
        }
    }
} else {
    Info 'note: node not on PATH; skipped resolver smoke check'
}

if (-not $ok) { Fail 'verification failed (see above); review the backup before restarting DSH' }

Step 'Installed'
Info "Backup (profile files before this run): $backupDir"
Info 'Restart DSH Desktop to load the plugin (the client bundle revision is derived from file metadata).'
Info 'Uninstall: powershell -ExecutionPolicy Bypass -File .\install\uninstall-plugin.ps1 [-Apply]'
exit 0
