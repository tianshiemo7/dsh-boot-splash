#requires -Version 5.1
<#
.SYNOPSIS
  Enumerate the top-level windows of the most recently started DSH Desktop main
  process (and of its child windows), so we can tell whether the startup splash
  window exists, where it is, and whether it is visible.

.USAGE
  powershell -NoProfile -ExecutionPolicy Bypass -File .\verify\probe-windows.ps1 -Seconds 30
#>
[CmdletBinding()]
param(
  [int]$Seconds = 30,
  [int]$EveryMs = 250,
  [string]$LogPath = ''
)

$ErrorActionPreference = 'Stop'
Add-Type -TypeDefinition @'
using System;
using System.Text;
using System.Collections.Generic;
using System.Runtime.InteropServices;
public static class DshWin {
  public delegate bool EnumProc(IntPtr hWnd, IntPtr lParam);
  [DllImport("user32.dll")] public static extern bool EnumWindows(EnumProc cb, IntPtr lParam);
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint pid);
  [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr hWnd);
  [DllImport("user32.dll")] public static extern int GetWindowText(IntPtr hWnd, StringBuilder text, int max);
  [DllImport("user32.dll")] public static extern int GetWindowTextLength(IntPtr hWnd);
  [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr hWnd, out RECT rect);
  [DllImport("user32.dll")] public static extern bool GetClassName(IntPtr hWnd, StringBuilder name, int max);
  [DllImport("user32.dll")] public static extern IntPtr GetWindow(IntPtr hWnd, uint cmd);
  [StructLayout(LayoutKind.Sequential)] public struct RECT { public int Left, Top, Right, Bottom; }
  public static List<string> Dump(uint[] pids) {
    var rows = new List<string>();
    EnumWindows((h, l) => {
      uint pid; GetWindowThreadProcessId(h, out pid);
      if (Array.IndexOf(pids, pid) < 0) return true;
      int len = GetWindowTextLength(h);
      var sb = new StringBuilder(len + 2);
      GetWindowText(h, sb, sb.Capacity);
      var cls = new StringBuilder(256);
      GetClassName(h, cls, cls.Capacity);
      RECT r; GetWindowRect(h, out r);
      rows.Add(string.Format("{0}\tvis={1}\t{2},{3} {4}x{5}\tcls={6}\ttitle={7}",
        h.ToInt64(), IsWindowVisible(h), r.Left, r.Top, r.Right - r.Left, r.Bottom - r.Top, cls, sb));
      return true;
    }, IntPtr.Zero);
    return rows;
  }
}
'@

function Get-TestPids {
  $procs = Get-CimInstance Win32_Process -Filter "Name='DSH Desktop.exe'" |
    Where-Object { $_.CommandLine -notmatch '--type=' }
  return @($procs | ForEach-Object { [uint32]$_.ProcessId })
}

$lines = New-Object System.Collections.Generic.List[string]
for ($i = 0; $i -lt [Math]::Ceiling($Seconds * 1000 / $EveryMs); $i++) {
  $pids = Get-TestPids
  $stamp = (Get-Date).ToString('HH:mm:ss.fff')
  if ($pids.Count -eq 0) {
    $lines.Add("$stamp  no DSH main process")
  } else {
    $rows = [DshWin]::Dump([uint32[]]$pids)
    $lines.Add("$stamp  main pids=$($pids -join ',')  windows=$($rows.Count)")
    foreach ($row in $rows) { $lines.Add("    $row") }
  }
  Start-Sleep -Milliseconds $EveryMs
}

$lines | ForEach-Object { Write-Host $_ }
if ($LogPath -ne '') { $lines | Set-Content -LiteralPath $LogPath -Encoding utf8 }
