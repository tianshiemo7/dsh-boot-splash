#requires -Version 5.1
<#
.SYNOPSIS
    Read-only verification of the dsh-boot-splash desktop patch.

.DESCRIPTION
    Asserts, without writing anything:
      1. the installed app version and the version the patch was generated for;
      2. every marker pair (`/* dsh-boot-splash:begin <id> */` ... end) occurs exactly
         once per patched file - no duplicated insertions, no orphan markers;
      3. each insertion's expected code really landed (anchor lines that the patch
         replaces/inserts around are still present in the expected shape);
      4. `node --check` passes for every patched .js file;
      5. lib/native-ui/startup-splash.html exists and exposes __DSHS_WINDOW__;
      6. the Host reporter's JSONL sidecar is described by the patched code
         (startup-progress.jsonl) and the main-side tailer matches it.

    Exit code 0 = verified, 1 = a check failed. Pass -Json for machine-readable
    output.

.PARAMETER AppRoot
    resources/app of the installed app. Default: resolved from $env:DSH_DESKTOP_APP or the

.PARAMETER NodeExe
    Node used for the syntax check. Default: the bundled runtime node.

.PARAMETER Json
    Emit a single JSON object instead of the human report.

.EXAMPLE
    powershell -ExecutionPolicy Bypass -File .\verify-patch.ps1
#>
[CmdletBinding()]
param(
    [string] $AppRoot = '',
    [string] $NodeExe = '',
    [switch] $SkipNodeCheck,
    [switch] $Json
)

$ErrorActionPreference = 'Stop'

$scriptDir = if ($PSScriptRoot) { $PSScriptRoot } else { Split-Path -Parent $MyInvocation.MyCommand.Path }
$ProjectRoot = Split-Path -Parent $scriptDir
. (Join-Path $ProjectRoot 'scripts\dsh-env.ps1')
$AppRoot = Resolve-DshAppRoot $AppRoot
if ([string]::IsNullOrWhiteSpace($NodeExe)) { $NodeExe = Resolve-DshNodeExe '' }
$insertionsPath = Join-Path $scriptDir 'patch\insertions.json'

function Get-Sha256([string] $path) {
    if (-not (Test-Path -LiteralPath $path)) { return $null }
    return (Get-FileHash -LiteralPath $path -Algorithm SHA256).Hash.ToLowerInvariant()
}

$checks = New-Object System.Collections.Generic.List[object]
function Add-Check {
    param([string] $name, [bool] $ok, [string] $detail)
    $checks.Add([pscustomobject]@{ name = $name; ok = $ok; detail = $detail })
    if (-not $Json) {
        if ($ok) { Write-Host ("  [ok]   {0}{1}" -f $name, $(if ($detail) { " - $detail" } else { '' })) -ForegroundColor Green }
        else { Write-Host ("  [FAIL] {0}{1}" -f $name, $(if ($detail) { " - $detail" } else { '' })) -ForegroundColor Red }
    }
}

if (-not $Json) { Write-Host "`ndsh-boot-splash - verify desktop patch" -ForegroundColor Cyan }
if (-not (Test-Path -LiteralPath $insertionsPath)) { throw "missing $insertionsPath" }
if (-not (Test-Path -LiteralPath $AppRoot)) { throw "app root not found: $AppRoot" }

$manifest = [System.IO.File]::ReadAllText($insertionsPath) | ConvertFrom-Json
$appPackagePath = Join-Path $AppRoot 'package.json'
if (-not (Test-Path -LiteralPath $appPackagePath)) { throw "app package.json not found: $appPackagePath" }
$appPackage = [System.IO.File]::ReadAllText($appPackagePath) | ConvertFrom-Json
$appVersion = [string] $appPackage.version

Add-Check -name 'app version reported' -ok $true -detail ("installed {0}, patch generated for {1}" -f $appVersion, [string] $manifest.appVersion)
if ($appVersion -ne [string] $manifest.appVersion) {
    Add-Check -name 'app version matches patch' -ok $false -detail 'regenerate insertions.json for this install'
} else {
    Add-Check -name 'app version matches patch' -ok $true -detail $appVersion
}

$relFiles = @{}
foreach ($insertion in @($manifest.insertions)) {
    $rel = [string] $insertion.file
    if (-not $relFiles.ContainsKey($rel)) { $relFiles[$rel] = $true }
}

foreach ($rel in $relFiles.Keys) {
    $targetPath = Join-Path $AppRoot $rel
    if (-not (Test-Path -LiteralPath $targetPath)) {
        Add-Check -name ("file present: {0}" -f $rel) -ok $false -detail 'missing'
        continue
    }
    Add-Check -name ("file present: {0}" -f $rel) -ok $true -detail ((Get-Item -LiteralPath $targetPath).Length.ToString() + ' bytes')
    $text = [System.IO.File]::ReadAllText($targetPath)

    foreach ($insertion in @($manifest.insertions)) {
        if ([string] $insertion.file -ne $rel) { continue }
        $id = [string] $insertion.id
        $begin = [string] $insertion.markers.begin
        $end = [string] $insertion.markers.end
        $beginCount = ([regex]::Matches($text, [regex]::Escape($begin))).Count
        $endCount = ([regex]::Matches($text, [regex]::Escape($end))).Count
        Add-Check -name ("marker pair '{0}' exactly once" -f $id) -ok ($beginCount -eq 1 -and $endCount -eq 1) -detail ("begin={0} end={1}" -f $beginCount, $endCount)
    }
}

# Code the patch promises to add / keep - each must occur exactly once.
$expectations = @(
    @{ rel = 'lib/main.js'; needle = 'import { nativeTheme as __dshsNativeTheme } from "electron";'; why = 'nativeTheme import (theme + background)' },
    @{ rel = 'lib/main.js'; needle = 'function openDshSplash('; why = 'splash factory' },
    @{ rel = 'lib/main.js'; needle = '__dshsSplash = __dshsSetSplash(openDshSplash({ locale, userDataDir: desktopUserDataDir }));'; why = 'splash created at host-boot' },
    @{ rel = 'lib/main.js'; needle = '__dshsSplashAttachMount(__dshsWindowMount);'; why = 'mount hand-off wired' },
    @{ rel = 'lib/main.js'; needle = 'const [, rendererVerdict] = await Promise.all([__dshsWindowMount, rendererBoot]);'; why = 'original mount await preserved' },
    @{ rel = 'lib/main.js'; needle = '__dshsSplashClose();'; why = 'failure path closes the splash' },
    @{ rel = 'lib/main.js'; needle = 'function __dshsTailProgress('; why = 'JSONL tailer present' },
    @{ rel = 'lib/main.js'; needle = 'join(userDataDir, "startup-progress.jsonl")'; why = 'tailer path matches the Host sidecar' },
    @{ rel = 'lib/host-process-entry.js'; needle = 'async function __dshsHostProgress('; why = 'Host reporter present' },
    @{ rel = 'lib/host-process-entry.js'; needle = '__dshsHostReporter = await __dshsHostProgress(hostCtx, options);'; why = 'reporter started in prepare callback' },
    @{ rel = 'lib/host-process-entry.js'; needle = '__dshsHostReporter.ready();'; why = 'ready stage emitted after markReady' },
    @{ rel = 'lib/host-process-entry.js'; needle = 'file = path.join(userDataDir, "startup-progress.jsonl")'; why = 'Host writes the sidecar file' },
    @{ rel = 'lib/host-process-entry.js'; needle = '"plugins"'; why = 'plugin stage emitted' }
)
foreach ($expectation in $expectations) {
    $rel = [string] $expectation.rel
    $targetPath = Join-Path $AppRoot $rel
    $text = if (Test-Path -LiteralPath $targetPath) { [System.IO.File]::ReadAllText($targetPath) } else { '' }
    $count = if ($text) { ([regex]::Matches($text, [regex]::Escape([string] $expectation.needle))).Count } else { 0 }
    Add-Check -name ("code present: {0}" -f [string] $expectation.why) -ok ($count -eq 1) -detail ("matches={0}" -f $count)
}

# The two call-site anchors must survive (the patch must not have eaten them).
$anchorExpectations = @(
    @{ rel = 'lib/main.js'; needle = 'if (process.env.DSH_DESKTOP_ISOLATED_HOST !== "0") {'; why = 'isolated-host arm anchor intact' },
    @{ rel = 'lib/main.js'; needle = 'await startIsolatedDesktopHost({'; why = 'host boot call intact' },
    @{ rel = 'lib/main.js'; needle = 'runtime.stopRendererBootMonitoring();'; why = 'start() catch intact' },
    @{ rel = 'lib/host-process-entry.js'; needle = "`t`tprofileBoot.prepare(hostCtx);"; why = 'prepare callback intact' },
    @{ rel = 'lib/host-process-entry.js'; needle = "`tprofileBoot.markReady();"; why = 'markReady intact' }
)
foreach ($expectation in $anchorExpectations) {
    $rel = [string] $expectation.rel
    $targetPath = Join-Path $AppRoot $rel
    $text = if (Test-Path -LiteralPath $targetPath) { [System.IO.File]::ReadAllText($targetPath) } else { '' }
    $count = if ($text) { ([regex]::Matches($text, [regex]::Escape([string] $expectation.needle))).Count } else { 0 }
    Add-Check -name ("anchor intact: {0}" -f [string] $expectation.why) -ok ($count -eq 1) -detail ("matches={0}" -f $count)
}

# Asset
$htmlTarget = Join-Path $AppRoot ([string] $manifest.html.to)
if (Test-Path -LiteralPath $htmlTarget) {
    $html = [System.IO.File]::ReadAllText($htmlTarget)
    $htmlHash = Get-Sha256 $htmlTarget
    Add-Check -name 'splash asset present' -ok $true -detail ("{0} bytes, sha256 {1}" -f (Get-Item -LiteralPath $htmlTarget).Length, $htmlHash.Substring(0, 12))
    Add-Check -name 'splash asset exposes __DSHS_WINDOW__' -ok $html.Contains('__DSHS_WINDOW__') -detail ([string] $manifest.html.requiresSymbol)
    Add-Check -name 'splash asset reads ?theme & ?startedAt' -ok ($html.Contains('URLSearchParams') -and $html.Contains('startedAt')) -detail 'query hand-off'
    if ([string] $manifest.html.sha256 -and $htmlHash -ne ([string] $manifest.html.sha256).ToLowerInvariant()) {
        Add-Check -name 'splash asset matches the generated asset' -ok $false -detail 'desktop/startup-splash.html changed since the manifest was generated'
    } else {
        Add-Check -name 'splash asset matches the generated asset' -ok $true -detail 'sha256 matches'
    }
} else {
    Add-Check -name 'splash asset present' -ok $false -detail $htmlTarget
}

# Syntax
if (-not $SkipNodeCheck) {
    if (-not (Test-Path -LiteralPath $NodeExe)) {
        Add-Check -name 'node --check' -ok $false -detail ("node not found: {0}" -f $NodeExe)
    } else {
        foreach ($rel in $relFiles.Keys) {
            $targetPath = Join-Path $AppRoot $rel
            if (-not (Test-Path -LiteralPath $targetPath)) { continue }
            $output = & $NodeExe --check $targetPath 2>&1
            $ok = $LASTEXITCODE -eq 0
            $detail = if ($ok) { 'parsed ok' } else { ($output | Out-String).Trim() }
            Add-Check -name ("node --check {0}" -f $rel) -ok $ok -detail $detail
        }
    }
}

# Report
$failed = @($checks | Where-Object { -not $_.ok })
if ($Json) {
    $result = [pscustomobject]@{
        ok           = ($failed.Count -eq 0)
        appRoot      = $AppRoot
        appVersion   = $appVersion
        patchVersion = [string] $manifest.appVersion
        checks       = $checks.ToArray()
    }
    $result | ConvertTo-Json -Depth 8
} else {
    Write-Host ''
    if ($failed.Count -eq 0) {
        Write-Host ("PATCH VERIFIED - {0} checks passed (app {1})." -f $checks.Count, $appVersion) -ForegroundColor Green
    } else {
        Write-Host ("PATCH BROKEN - {0} of {1} checks failed (app {2})." -f $failed.Count, $checks.Count, $appVersion) -ForegroundColor Red
        foreach ($check in $failed) { Write-Host ("  - {0}: {1}" -f $check.name, $check.detail) -ForegroundColor Red }
    }
}
if ($failed.Count -eq 0) { exit 0 } else { exit 1 }


