#requires -Version 5.1
<#
.SYNOPSIS
    Apply the dsh-boot-splash patch to an installed DSH Desktop 2.0.18 app tree.

.DESCRIPTION
    Copies lib/native-ui/startup-splash.html and inserts the startup-splash code
    into lib/main.js (3 sites) and lib/host-process-entry.js (3 sites), exactly as
    described by desktop/patch/insertions.json.

    Safety properties:
      * anchors are matched as whole, case-sensitive lines and must be unique;
      * markers make a second application detectable (refused, see -Force);
      * every touched file is backed up before writing;
      * every patched .js file is `node --check`ed, and the ENTIRE patch is rolled
        back automatically if any check fails;
      * nothing is written unless -Yes is passed (the full diff is printed first);
      * -DryRun prints the same plan and never writes.

    The script only edits lib/main.js, lib/host-process-entry.js and adds
    lib/native-ui/startup-splash.html. It does not touch, and does not need,
    lib/electron-runtime-*.js: the injected helpers use the local aliases that
    main.js already imports (createDesktopLocalWindow `y`, revealApplication `x`,
    auxiliaryWindowChromeOptions `S`), plus one extra `nativeTheme` import.

.PARAMETER AppRoot
    resources/app of the installed app. Default: resolved from $env:DSH_DESKTOP_APP or the

.PARAMETER NodeExe
    Node used for the post-patch syntax check. Default: the DSH bundled runtime node.

.PARAMETER BackupRoot
    Where file copies + a manifest copy are stored. Default: <project>\.backup

.PARAMETER StateDir
    Where the canonical manifest is stored. Default: <project>\desktop\.state

.PARAMETER Yes
    Actually write. Without it the script prints the plan and stops.

.PARAMETER DryRun
    Never write; print the plan (implied when -Yes is absent).

.PARAMETER Force
    If the tree is already patched: revert from the latest manifest, then re-apply.

.EXAMPLE
    powershell -ExecutionPolicy Bypass -File .\apply-desktop-patch.ps1
    powershell -ExecutionPolicy Bypass -File .\apply-desktop-patch.ps1 -Yes
#>
[CmdletBinding()]
param(
    [string] $AppRoot = '',
    [string] $NodeExe = '',
    [string] $BackupRoot = '',
    [string] $StateDir = '',
    [switch] $Yes,
    [switch] $DryRun,
    [switch] $Force,
    [switch] $SkipNodeCheck
)

$ErrorActionPreference = 'Stop'

$scriptDir = if ($PSScriptRoot) { $PSScriptRoot } else { Split-Path -Parent $MyInvocation.MyCommand.Path }
$ProjectRoot = Split-Path -Parent $scriptDir
. (Join-Path $ProjectRoot 'scripts\dsh-env.ps1')
$AppRoot = Resolve-DshAppRoot $AppRoot
if ([string]::IsNullOrWhiteSpace($NodeExe)) { $NodeExe = Resolve-DshNodeExe '' }
if ([string]::IsNullOrWhiteSpace($BackupRoot)) { $BackupRoot = Join-Path $ProjectRoot '.backup' }
if ([string]::IsNullOrWhiteSpace($StateDir)) { $StateDir = Join-Path $scriptDir '.state' }

$insertionsPath = Join-Path $scriptDir 'patch\insertions.json'
$htmlSource = Join-Path $scriptDir 'startup-splash.html'
$utf8NoBom = New-Object System.Text.UTF8Encoding($false)

function Write-Step([string] $message) { Write-Host "  $message" }
function Write-Head([string] $message) { Write-Host "`n$message" -ForegroundColor Cyan }

function Get-Sha256([string] $path) {
    if (-not (Test-Path -LiteralPath $path)) { return $null }
    return (Get-FileHash -LiteralPath $path -Algorithm SHA256).Hash.ToLowerInvariant()
}

function Read-TextFile([string] $path) {
    $text = [System.IO.File]::ReadAllText($path)
    if ($text.Contains("`r")) { throw "refusing to patch $path : it uses CRLF line endings (expected LF)" }
    return $text
}

function Split-Lines([string] $text) {
    if ($text.Length -eq 0) { return @() }
    $lines = $text.Split("`n")
    $list = New-Object System.Collections.Generic.List[string]
    for ($i = 0; $i -lt $lines.Length; $i++) { $list.Add($lines[$i]) }
    return , $list.ToArray()
}

function Join-Lines([string[]] $lines) { return ($lines -join "`n") }

function Find-AnchorMatch {
    param([string[]] $Lines, [string[]] $Anchor)
    if ($Anchor.Count -eq 0) { throw 'empty anchor' }
    $hits = New-Object System.Collections.Generic.List[int]
    for ($start = 0; $start + $Anchor.Count -le $Lines.Count; $start++) {
        $matched = $true
        for ($k = 0; $k -lt $Anchor.Count; $k++) {
            if (-not [string]::Equals($Lines[$start + $k], $Anchor[$k], [System.StringComparison]::Ordinal)) {
                $matched = $false
                break
            }
        }
        if ($matched) { $hits.Add($start) }
    }
    return , $hits.ToArray()
}

function New-InsertedLines {
    param([string[]] $Lines, $Insertion)
    $anchor = @($Insertion.anchor)
    $payload = @($Insertion.payload)
    $begin = [string] $Insertion.markers.begin
    $end = [string] $Insertion.markers.end
    $hits = Find-AnchorMatch -Lines $Lines -Anchor $anchor
    if ($hits.Count -ne 1) {
        throw ("insertion '{0}': anchor matched {1} times (expected exactly 1) in {2}" -f $Insertion.id, $hits.Count, $Insertion.file)
    }
    $start = $hits[0]
    $out = New-Object System.Collections.Generic.List[string]
    if ($Insertion.mode -eq 'replace') {
        for ($i = 0; $i -lt $start; $i++) { $out.Add($Lines[$i]) }
        $out.Add($begin)
        foreach ($line in $payload) { $out.Add([string] $line) }
        $out.Add($end)
        $resume = $start + $anchor.Count
    } else {
        $afterLine = if ($null -ne $Insertion.afterLine) { [int] $Insertion.afterLine } else { $anchor.Count - 1 }
        $at = $start + $afterLine
        for ($i = 0; $i -le $at; $i++) { $out.Add($Lines[$i]) }
        $out.Add($begin)
        foreach ($line in $payload) { $out.Add([string] $line) }
        $out.Add($end)
        $resume = $at + 1
    }
    for ($i = $resume; $i -lt $Lines.Count; $i++) { $out.Add($Lines[$i]) }
    return , $out.ToArray()
}

function Show-InsertionDiff {
    param([string] $FileLabel, [string[]] $Lines, $Insertion)
    $anchor = @($Insertion.anchor)
    $payload = @($Insertion.payload)
    $begin = [string] $Insertion.markers.begin
    $end = [string] $Insertion.markers.end
    $hits = Find-AnchorMatch -Lines $Lines -Anchor $anchor
    if ($hits.Count -ne 1) { throw ("insertion '{0}': anchor matched {1} times (expected exactly 1)" -f $Insertion.id, $hits.Count) }
    $start = $hits[0]
    $context = 3
    $afterLine = if ($null -ne $Insertion.afterLine) { [int] $Insertion.afterLine } else { $anchor.Count - 1 }

    Write-Host ("`n--- a/{0}" -f $FileLabel) -ForegroundColor DarkGray
    Write-Host ("+++ b/{0}" -f $FileLabel) -ForegroundColor DarkGray
    Write-Host ("@@ insertion '{0}' at source line {1} @@" -f $Insertion.id, ($start + 1)) -ForegroundColor DarkGray

    $contextBeforeEnd = if ($Insertion.mode -eq 'replace') { $start - 1 } else { $start + $afterLine }
    $from = [Math]::Max(0, $start - $context)
    for ($i = $from; $i -le $contextBeforeEnd; $i++) { Write-Host (" {0}" -f $Lines[$i]) -ForegroundColor DarkGray }
    if ($Insertion.mode -eq 'replace') {
        for ($i = $start; $i -lt ($start + $anchor.Count); $i++) { Write-Host ("-{0}" -f $Lines[$i]) -ForegroundColor Red }
    }
    Write-Host ("+{0}" -f $begin) -ForegroundColor Green
    foreach ($line in $payload) { Write-Host ("+{0}" -f ([string] $line)) -ForegroundColor Green }
    Write-Host ("+{0}" -f $end) -ForegroundColor Green
    $resume = if ($Insertion.mode -eq 'replace') { $start + $anchor.Count } else { $start + $afterLine + 1 }
    $to = [Math]::Min($Lines.Count - 1, $resume + $context - 1)
    for ($i = $resume; $i -le $to; $i++) { Write-Host (" {0}" -f $Lines[$i]) -ForegroundColor DarkGray }
}

# ---------------------------------------------------------------------------
# 0. Inputs
# ---------------------------------------------------------------------------

Write-Head 'dsh-boot-splash - apply desktop patch'
foreach ($required in @($insertionsPath, $htmlSource)) {
    if (-not (Test-Path -LiteralPath $required)) { throw "missing required file: $required" }
}
if (-not (Test-Path -LiteralPath $AppRoot)) { throw "app root not found: $AppRoot" }
$appPackagePath = Join-Path $AppRoot 'package.json'
if (-not (Test-Path -LiteralPath $appPackagePath)) { throw "app package.json not found: $appPackagePath" }

$manifest = [System.IO.File]::ReadAllText($insertionsPath) | ConvertFrom-Json
$appPackage = [System.IO.File]::ReadAllText($appPackagePath) | ConvertFrom-Json
$appVersion = [string] $appPackage.version

Write-Step ("app root   : {0}" -f $AppRoot)
Write-Step ("app version: {0} (patch generated for {1})" -f $appVersion, [string] $manifest.appVersion)
Write-Step ("manifest   : {0}" -f $insertionsPath)
Write-Step ("backup root: {0}" -f $BackupRoot)
Write-Step ("state dir  : {0}" -f $StateDir)

if ($appVersion -ne [string] $manifest.appVersion) {
    Write-Host ("`nWARNING: installed version {0} differs from the version this patch was generated for ({1})." -f $appVersion, [string] $manifest.appVersion) -ForegroundColor Yellow
    Write-Host 'Anchors and hashes may have moved. Re-run desktop/patch/gen-insertions.mjs against this install before patching.' -ForegroundColor Yellow
    if (-not $Force) { throw 'refusing to patch a different app version; pass -Force to try anyway' }
}

$htmlTarget = Join-Path $AppRoot ([string] $manifest.html.to)

# ---------------------------------------------------------------------------
# 1. Already patched?
# ---------------------------------------------------------------------------

$alreadyPatched = $true
foreach ($insertion in @($manifest.insertions)) {
    $targetPath = Join-Path $AppRoot ([string] $insertion.file)
    if (-not (Test-Path -LiteralPath $targetPath)) { throw "target missing: $targetPath" }
    $text = Read-TextFile $targetPath
    if (-not $text.Contains([string] $insertion.markers.begin) -or -not $text.Contains([string] $insertion.markers.end)) {
        $alreadyPatched = $false
    }
}

if ($alreadyPatched) {
    if (-not $Force) {
        Write-Host "`nAlready patched (all marker pairs present)." -ForegroundColor Yellow
        Write-Host 'Run revert-desktop-patch.ps1 to remove it, or re-run with -Force to revert then re-apply.' -ForegroundColor Yellow
        exit 1
    }
    $revert = Join-Path $scriptDir 'revert-desktop-patch.ps1'
    if (-not (Test-Path -LiteralPath $revert)) { throw "-Force requires $revert" }
    Write-Host "`n-Force: reverting the existing patch first" -ForegroundColor Yellow
    & powershell.exe -NoProfile -NonInteractive -ExecutionPolicy Bypass -File $revert -AppRoot $AppRoot -BackupRoot $BackupRoot -StateDir $StateDir -Quiet
    if ($LASTEXITCODE -ne 0) { throw 'revert failed; not applying' }
}

# ---------------------------------------------------------------------------
# 2. Plan: hash the sources, then build the patched text for every file
# ---------------------------------------------------------------------------

Write-Head 'Plan'

$blocks = @{}          # relative file -> list of insertions (manifest order)
$fileOrder = New-Object System.Collections.Generic.List[string]
$plannedFiles = @()
foreach ($insertion in @($manifest.insertions)) {
    $rel = [string] $insertion.file
    if (-not $blocks.ContainsKey($rel)) { $blocks[$rel] = New-Object System.Collections.Generic.List[object]; $fileOrder.Add($rel) }
    $blocks[$rel].Add($insertion)
}

foreach ($rel in $fileOrder) {
    $targetPath = Join-Path $AppRoot $rel
    if (-not (Test-Path -LiteralPath $targetPath)) { throw "target missing: $targetPath" }
    $beforeHash = Get-Sha256 $targetPath
    $expected = $manifest.sourceFiles.$rel
    if ($null -ne $expected -and $expected.sha256) {
        if ($beforeHash -ne ([string] $expected.sha256).ToLowerInvariant()) {
            Write-Host ("WARNING: {0} does not match the hash the patch was generated from." -f $rel) -ForegroundColor Yellow
            Write-Host ("         expected {0}" -f [string] $expected.sha256) -ForegroundColor Yellow
            Write-Host ("         actual   {0}" -f $beforeHash) -ForegroundColor Yellow
            Write-Host '         The app has probably been updated. Regenerate the insertions first.' -ForegroundColor Yellow
            if (-not $Force) { throw "refusing to patch a changed $rel; pass -Force to try the anchors anyway" }
        }
    }
    $text = Read-TextFile $targetPath
    $lines = Split-Lines $text
    foreach ($insertion in $blocks[$rel]) {
        Write-Step ("{0}: insertion '{1}' ({2})" -f $rel, [string] $insertion.id, [string] $insertion.mode)
        Show-InsertionDiff -FileLabel $rel -Lines $lines -Insertion $insertion
        $lines = New-InsertedLines -Lines $lines -Insertion $insertion
    }
    $plannedFiles += , ([pscustomobject]@{
        relative     = $rel
        target       = $targetPath
        beforeHash   = $beforeHash
        beforeLines  = (Split-Lines $text).Count
        afterText    = (Join-Lines $lines)
        afterHash    = $null
        action       = 'modify'
    })
}

$htmlPlan = $null
if (Test-Path -LiteralPath $htmlTarget) {
    $htmlBefore = Get-Sha256 $htmlTarget
    $htmlPlan = [pscustomobject]@{ action = 'modify'; beforeHash = $htmlBefore }
} else {
    $htmlPlan = [pscustomobject]@{ action = 'add'; beforeHash = $null }
}

Write-Head 'Asset'
Write-Step ("{0} -> {1} ({2})" -f 'desktop/startup-splash.html', $htmlTarget, $htmlPlan.action)

# ---------------------------------------------------------------------------
# 3. Gate: print-only unless -Yes
# ---------------------------------------------------------------------------

if (-not $Yes -or $DryRun) {
    Write-Host "`nDRY RUN - nothing written. Re-run with -Yes to apply." -ForegroundColor Yellow
    exit 0
}

# ---------------------------------------------------------------------------
# 4. Back up, write, check, roll back on failure
# ---------------------------------------------------------------------------

$timestamp = Get-Date -Format 'yyyyMMdd-HHmmss'
$backupDir = Join-Path $BackupRoot $timestamp
$null = New-Item -ItemType Directory -Force -Path $backupDir
$null = New-Item -ItemType Directory -Force -Path $StateDir

$records = New-Object System.Collections.Generic.List[object]
$written = New-Object System.Collections.Generic.List[string]

try {
    Write-Head 'Writing'

    foreach ($plan in $plannedFiles) {
        $backupPath = Join-Path $backupDir $plan.relative
        $backupParent = Split-Path -Parent $backupPath
        if (-not (Test-Path -LiteralPath $backupParent)) { $null = New-Item -ItemType Directory -Force -Path $backupParent }
        Copy-Item -LiteralPath $plan.target -Destination $backupPath -Force
        if ((Get-Sha256 $backupPath) -ne $plan.beforeHash) { throw "backup verification failed for $($plan.relative)" }
        [System.IO.File]::WriteAllText($plan.target, $plan.afterText, $utf8NoBom)
        $written.Add($plan.target)
        $afterHash = Get-Sha256 $plan.target
        Write-Step ("{0}: {1} lines -> {2} lines, sha256 {3}" -f $plan.relative, $plan.beforeLines, (Split-Lines $plan.afterText).Count, $afterHash.Substring(0, 12))
        $records.Add([pscustomobject]@{
            action       = 'modify'
            relative     = $plan.relative
            target       = $plan.target
            backup       = $backupPath
            sha256Before = $plan.beforeHash
            sha256After  = $afterHash
            bytesBefore  = (Get-Item -LiteralPath $backupPath).Length
            bytesAfter   = (Get-Item -LiteralPath $plan.target).Length
        })
    }

    if ($htmlPlan.action -eq 'modify') {
        $relativeHtml = [string] $manifest.html.to
        $backupPath = Join-Path $backupDir $relativeHtml
        $backupParent = Split-Path -Parent $backupPath
        if (-not (Test-Path -LiteralPath $backupParent)) { $null = New-Item -ItemType Directory -Force -Path $backupParent }
        Copy-Item -LiteralPath $htmlTarget -Destination $backupPath -Force
    } else {
        $backupPath = $null
    }
    $htmlParent = Split-Path -Parent $htmlTarget
    if (-not (Test-Path -LiteralPath $htmlParent)) { $null = New-Item -ItemType Directory -Force -Path $htmlParent }
    Copy-Item -LiteralPath $htmlSource -Destination $htmlTarget -Force
    $written.Add($htmlTarget)
    Write-Step ("{0}: {1} bytes, sha256 {2}" -f $manifest.html.to, (Get-Item -LiteralPath $htmlTarget).Length, (Get-Sha256 $htmlTarget).Substring(0, 12))
    $records.Add([pscustomobject]@{
        action       = $htmlPlan.action
        relative     = [string] $manifest.html.to
        target       = $htmlTarget
        backup       = $backupPath
        sha256Before = $htmlPlan.beforeHash
        sha256After  = (Get-Sha256 $htmlTarget)
        bytesBefore  = 0
        bytesAfter   = (Get-Item -LiteralPath $htmlTarget).Length
    })

    # ---- syntax gate -------------------------------------------------------
    if (-not $SkipNodeCheck) {
        if (-not (Test-Path -LiteralPath $NodeExe)) { throw "node not found: $NodeExe (pass -NodeExe or -SkipNodeCheck)" }
        Write-Head 'Syntax check'
        foreach ($record in $records) {
            if ($record.relative -notlike '*.js') { continue }
            $output = & $NodeExe --check $record.target 2>&1
            if ($LASTEXITCODE -ne 0) {
                Write-Host ($output | Out-String) -ForegroundColor Red
                throw ("node --check failed for {0}" -f $record.relative)
            }
            Write-Step ("{0}: node --check ok" -f $record.relative)
        }
    } else {
        Write-Host "`nSkipping node --check (-SkipNodeCheck)" -ForegroundColor Yellow
    }

    $record = [pscustomobject]@{
        schemaVersion     = 1
        appliedAt         = (Get-Date).ToString('o')
        appRoot           = $AppRoot
        appVersion        = $appVersion
        insertionsPath    = $insertionsPath
        insertionsSha256  = (Get-Sha256 $insertionsPath)
        htmlSource        = $htmlSource
        nodeExe           = $NodeExe
        files             = $records.ToArray()
    }
    $manifestJson = $record | ConvertTo-Json -Depth 8
    $manifestPath = Join-Path $StateDir ("{0}.json" -f $timestamp)
    [System.IO.File]::WriteAllText($manifestPath, $manifestJson, $utf8NoBom)
    [System.IO.File]::WriteAllText((Join-Path $backupDir 'manifest.json'), $manifestJson, $utf8NoBom)
    $latestPath = Join-Path $StateDir 'latest.json'
    [System.IO.File]::WriteAllText($latestPath, $manifestJson, $utf8NoBom)

    Write-Head 'Applied'
    Write-Step ("manifest: {0}" -f $manifestPath)
    Write-Step ("backup  : {0}" -f $backupDir)
    Write-Step 'Restart DSH Desktop to see the startup splash.'
    exit 0
}
catch {
    Write-Host ("`nFAILED: {0}" -f $_.Exception.Message) -ForegroundColor Red
    Write-Host 'Rolling back every file written by this run...' -ForegroundColor Yellow
    foreach ($record in $records) {
        try {
            if ($record.action -eq 'add') {
                if (Test-Path -LiteralPath $record.target) { Remove-Item -LiteralPath $record.target -Force }
            } else {
                if ($record.backup -and (Test-Path -LiteralPath $record.backup)) {
                    Copy-Item -LiteralPath $record.backup -Destination $record.target -Force
                }
            }
        } catch {
            Write-Host ("  rollback failed for {0}: {1}" -f $record.relative, $_.Exception.Message) -ForegroundColor Red
        }
    }
    foreach ($target in $written) {
        if (-not (Test-Path -LiteralPath $target)) { Write-Host ("  removed {0}" -f $target) -ForegroundColor Yellow }
    }
    exit 1
}

