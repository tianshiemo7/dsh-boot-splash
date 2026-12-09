#requires -Version 5.1
<#
.SYNOPSIS
  Launch an isolated DSH Desktop instance and capture startup frames.

.DESCRIPTION
  Creates a throw-away DSH_HOME plus a throw-away Electron user-data directory so a
  second DSH Desktop instance can boot without touching the user's real session,
  profile, or storages. Screenshots the whole virtual screen at a fixed cadence,
  then tears the instance down.

  The profile clone mirrors the *installed* real profile without following the
  plugin junction (node_modules is excluded from the copy; the junction and the
  pnpm metadata are recreated inside the sandbox). Only launcher-owned state that
  would otherwise open interactive dialogs is seeded: profile selection, the
  Desktop Setup Wizard marker and per-profile preferences —all keyed by
  sha256(<absolute profile dir>), hence the clone lives at a different path.

  The test instance's windows are temporarily raised to HWND_TOPMOST before each
  capture. That is a *verification-only* aid: Windows foreground-lock normally
  keeps a background process's new windows behind the user's focused window, so
  without it the screenshots would miss the splash even though it is on screen
  ordering-wise behind. It does not change the shipped behaviour.

.PARAMETER Root
  Sandbox root (default: <repo>\.tmp\dsh-splash-test).

.PARAMETER DurationSec
  How long to keep the instance alive while capturing (default 45).

.PARAMETER FrameIntervalMs
  Screenshot cadence in milliseconds (default 500).

.PARAMETER Keep
  Reuse an existing sandbox instead of rebuilding it.

.PARAMETER NoRaise
  Do not raise the test instance's windows (debugging the raise aid itself).
#>
[CmdletBinding()]
param(
  [string]$Root = '',
  [int]$DurationSec = 45,
  [int]$FrameIntervalMs = 500,
  [switch]$Keep,
  [switch]$NoLaunch,
  [switch]$NoRaise,
  [string[]]$ExtraArgs = @()
)

$ErrorActionPreference = 'Stop'
$projectRoot = Split-Path -Parent $PSScriptRoot
. (Join-Path $projectRoot 'scripts\dsh-env.ps1')
$appRoot = Resolve-DshAppRoot ''
$appExe = Resolve-DshDesktopExe -AppRoot $appRoot
if ([string]::IsNullOrWhiteSpace($Root)) { $Root = Join-Path $projectRoot '.tmp\dsh-splash-test' }
$realHome = Join-Path $env:USERPROFILE '.dsh'
$realUserData = Join-Path $env:APPDATA 'DSH Desktop'
$realProfile = Join-Path $realHome 'profiles\desktop'
$pluginName = 'dsh-boot-splash'

$Root = [System.IO.Path]::GetFullPath($Root)
$dshHome = Join-Path $Root 'home'
$profileDir = Join-Path $dshHome 'profiles\desktop'
$userData = Join-Path $Root 'user-data'
$frames = Join-Path $Root 'frames'

function Get-ProfileHash([string]$path) {
  $sha = [System.Security.Cryptography.SHA256]::Create()
  try {
    $bytes = [System.Text.Encoding]::UTF8.GetBytes($path)
    return ([System.BitConverter]::ToString($sha.ComputeHash($bytes)) -replace '-', '').ToLowerInvariant()
  } finally { $sha.Dispose() }
}

function New-Sandbox {
  if (Test-Path $Root) {
    Write-Host "removing previous sandbox $Root"
    Remove-Item -LiteralPath $Root -Recurse -Force
  }
  New-Item -ItemType Directory -Force -Path $dshHome, $userData | Out-Null

  Write-Host "cloning profile -> $profileDir (node_modules excluded)"
  $profileParent = Split-Path -Parent $profileDir
  New-Item -ItemType Directory -Force -Path $profileParent | Out-Null
  & robocopy $realProfile $profileDir /E /XD node_modules /NFL /NDL /NJH /NJS /NP | Out-Null
  if ($LASTEXITCODE -ge 8) { throw "robocopy profile clone failed ($LASTEXITCODE)" }

  # Mirror the installed plugin wiring: junction + the pnpm metadata that makes
  # the Desktop skip its dependency migration on this boot.
  $realModules = Join-Path $realProfile 'node_modules'
  $modules = Join-Path $profileDir 'node_modules'
  if (Test-Path -LiteralPath $realModules) {
    New-Item -ItemType Directory -Force -Path $modules | Out-Null
    foreach ($meta in @('.modules.yaml', '.package-map.json', '.pnpm-workspace-state-v1.json')) {
      $source = Join-Path $realModules $meta
      if (Test-Path -LiteralPath $source) { Copy-Item -LiteralPath $source -Destination (Join-Path $modules $meta) -Force }
    }
    if (Test-Path -LiteralPath (Join-Path $realProfile 'pnpm-lock.yaml')) {
      Copy-Item -LiteralPath (Join-Path $realProfile 'pnpm-lock.yaml') -Destination (Join-Path $profileDir 'pnpm-lock.yaml') -Force
    }
    $realPlugin = Join-Path $realModules $pluginName
    if (Test-Path -LiteralPath $realPlugin) {
      Write-Host "linking sandbox plugin -> $projectRoot"
      New-Item -ItemType Junction -Path (Join-Path $modules $pluginName) -Target $projectRoot | Out-Null
    }
  }

  $hash = Get-ProfileHash $profileDir
  Write-Host "sandbox profile hash: $hash"

  New-Item -ItemType Directory -Force -Path (Join-Path $userData 'profile-selection') | Out-Null
  Set-Content -LiteralPath (Join-Path $userData 'profile-selection\state.json') -Encoding utf8 -Value (@{ version = 2; active = 'desktop' } | ConvertTo-Json -Compress)

  foreach ($entry in @(@{ source = 'profile-setup'; target = 'profile-setup' }, @{ source = 'profile-preferences'; target = 'profile-preferences' })) {
    $sourceDir = Join-Path $realUserData $entry.source
    if (-not (Test-Path -LiteralPath $sourceDir)) { continue }
    $file = Get-ChildItem -LiteralPath $sourceDir -Recurse -File -Filter 'state.json' | Select-Object -First 1
    if ($null -eq $file) { continue }
    $json = Get-Content -LiteralPath $file.FullName -Raw | ConvertFrom-Json
    $json.profileHash = $hash
    $targetDir = Join-Path $userData (Join-Path $entry.target $hash)
    New-Item -ItemType Directory -Force -Path $targetDir | Out-Null
    $json | ConvertTo-Json -Depth 8 | Set-Content -LiteralPath (Join-Path $targetDir 'state.json') -Encoding utf8
    Write-Host "seeded $($entry.target) marker"
  }
}

if (-not ('DshSandboxWin' -as [type])) {
  Add-Type -AssemblyName System.Windows.Forms, System.Drawing
  Add-Type -TypeDefinition @'
using System;
using System.Text;
using System.Collections.Generic;
using System.Runtime.InteropServices;
public static class DshSandboxWin {
  public delegate bool EnumProc(IntPtr hWnd, IntPtr lParam);
  [DllImport("user32.dll")] public static extern bool EnumWindows(EnumProc cb, IntPtr lParam);
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint pid);
  [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr hWnd);
  [DllImport("user32.dll")] public static extern int GetWindowText(IntPtr hWnd, StringBuilder text, int max);
  [DllImport("user32.dll")] public static extern int GetWindowTextLength(IntPtr hWnd);
  [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr hWnd, out RECT rect);
  [DllImport("user32.dll")] public static extern IntPtr GetWindow(IntPtr hWnd, uint cmd);
  [DllImport("user32.dll")] public static extern bool SetWindowPos(IntPtr hWnd, IntPtr after, int x, int y, int cx, int cy, uint flags);
  [DllImport("user32.dll")] public static extern bool SetProcessDPIAware();
  [StructLayout(LayoutKind.Sequential)] public struct RECT { public int Left, Top, Right, Bottom; }
  static readonly IntPtr HWND_TOPMOST = new IntPtr(-1);
  const uint SWP_NOMOVE = 0x0002, SWP_NOSIZE = 0x0001, SWP_NOACTIVATE = 0x0010;
  public static List<string> Raise(uint[] pids) {
    var rows = new List<string>();
    EnumWindows((h, l) => {
      uint pid; GetWindowThreadProcessId(h, out pid);
      if (Array.IndexOf(pids, pid) < 0) return true;
      bool visible = IsWindowVisible(h);
      if (!visible) return true;
      SetWindowPos(h, HWND_TOPMOST, 0, 0, 0, 0, SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE);
      int len = GetWindowTextLength(h);
      var sb = new StringBuilder(len + 2);
      GetWindowText(h, sb, sb.Capacity);
      RECT r; GetWindowRect(h, out r);
      rows.Add(string.Format("pid={0} {1}x{2}@{3},{4} title={5}", pid, r.Right - r.Left, r.Bottom - r.Top, r.Left, r.Top, sb));
      return true;
    }, IntPtr.Zero);
    return rows;
  }
}
'@
  [DshSandboxWin]::SetProcessDPIAware() | Out-Null
}

function Get-ProcessTree([int]$RootPid) {
  $all = Get-CimInstance Win32_Process -Filter "Name='DSH Desktop.exe'"
  $parents = @{}
  foreach ($p in $all) { $parents[[int]$p.ProcessId] = [int]$p.ParentProcessId }
  $set = New-Object 'System.Collections.Generic.HashSet[int]'
  [void]$set.Add($RootPid)
  $changed = $true
  while ($changed) {
    $changed = $false
    foreach ($key in @($parents.Keys)) {
      if ($set.Contains($parents[$key]) -and -not $set.Contains($key)) { [void]$set.Add($key); $changed = $true }
    }
  }
  return [uint32[]]@($set)
}

function Raise-TestWindows([int]$RootPid) {
  try {
    $pids = Get-ProcessTree $RootPid
    if ($pids.Count -eq 0) { return }
    $rows = [DshSandboxWin]::Raise($pids)
    if ($rows.Count -gt 0) { $script:lastWindowRows = $rows }
  } catch { }
}

function Capture-Frame([string]$path) {
  $bounds = [System.Windows.Forms.SystemInformation]::VirtualScreen
  $bitmap = New-Object System.Drawing.Bitmap($bounds.Width, $bounds.Height)
  $graphics = [System.Drawing.Graphics]::FromImage($bitmap)
  try {
    $graphics.CopyFromScreen($bounds.X, $bounds.Y, 0, 0, $bitmap.Size)
    $bitmap.Save($path, [System.Drawing.Imaging.ImageFormat]::Png)
  } finally {
    $graphics.Dispose()
    $bitmap.Dispose()
  }
}

if (-not $Keep) { New-Sandbox } else { Write-Host "reusing sandbox $Root" }
if (Test-Path -LiteralPath $frames) { Remove-Item -LiteralPath $frames -Recurse -Force }
New-Item -ItemType Directory -Force -Path $frames | Out-Null

if ($NoLaunch) {
  Write-Host "sandbox ready (no launch): $Root"
  return
}

$env:DSH_HOME = $dshHome
Write-Host "launching DSH Desktop (DSH_HOME=$dshHome, user-data-dir=$userData)"
$startedAt = Get-Date
$launchArgs = @("--user-data-dir=$userData") + $ExtraArgs
$process = Start-Process -FilePath $appExe -ArgumentList $launchArgs -PassThru
Write-Host "test instance PID $($process.Id)"

try {
  $deadline = (Get-Date).AddSeconds($DurationSec)
  $index = 0
  while ((Get-Date) -lt $deadline) {
    if ($process.HasExited) { Write-Host "instance exited early (code $($process.ExitCode))"; break }
    if (-not $NoRaise) { Raise-TestWindows $process.Id }
    $framePath = Join-Path $frames ('frame-{0:d3}.png' -f $index)
    $elapsed = [Math]::Round(((Get-Date) - $startedAt).TotalMilliseconds)
    try {
      Capture-Frame $framePath
      $windows = if ($script:lastWindowRows) { ($script:lastWindowRows -join ' | ') } else { '' }
      Write-Host ("[{0,6} ms] {1}  {2}" -f $elapsed, (Split-Path -Leaf $framePath), $windows)
    } catch { Write-Warning "screenshot failed: $_" }
    $index++
    Start-Sleep -Milliseconds $FrameIntervalMs
  }
} finally {
  if (-not $process.HasExited) {
    Write-Host "stopping test instance tree PID $($process.Id)"
    & taskkill /PID $process.Id /T /F | Out-Null
  }
  $env:DSH_HOME = $null
}

Write-Host ''
Write-Host '=== lifecycle evidence ==='
$evidence = Join-Path $userData 'lifecycle-events\startup.jsonl'
if (Test-Path $evidence) { Get-Content -LiteralPath $evidence } else { Write-Host '(none)' }
Write-Host ''
Write-Host "frames: $frames"

