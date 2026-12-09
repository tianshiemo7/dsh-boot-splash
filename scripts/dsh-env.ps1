#requires -Version 5.1
<#
.SYNOPSIS
  Shared environment resolution for the dsh-boot-splash scripts.

.DESCRIPTION
  Locates the installed DSH Desktop application root and a usable node.exe.
  Every script accepts an explicit argument first, then an environment
  variable, then probes the common install locations, so nothing here depends
  on one machine's layout.

  Environment overrides:
    DSH_DESKTOP_APP  absolute path of <install>\resources\app
    DSH_DESKTOP_EXE  absolute path of the DSH Desktop executable
    DSH_NODE         absolute path of node.exe
#>

function Resolve-DshAppRoot {
    param([string] $Explicit = '')

    if (-not [string]::IsNullOrWhiteSpace($Explicit)) {
        $manifest = Join-Path $Explicit 'package.json'
        if (-not (Test-Path -LiteralPath $manifest)) {
            throw "not a DSH Desktop app root (missing package.json): $Explicit"
        }
        return (Resolve-Path -LiteralPath $Explicit).Path
    }

    $candidates = New-Object System.Collections.Generic.List[string]
    if (-not [string]::IsNullOrWhiteSpace($env:DSH_DESKTOP_APP)) { $candidates.Add($env:DSH_DESKTOP_APP) }
    foreach ($base in @($env:ProgramFiles, ${env:ProgramFiles(x86)})) {
        if (-not [string]::IsNullOrWhiteSpace($base)) {
            $candidates.Add((Join-Path $base 'DSH Desktop\resources\app'))
        }
    }
    if (-not [string]::IsNullOrWhiteSpace($env:LOCALAPPDATA)) {
        $candidates.Add((Join-Path $env:LOCALAPPDATA 'Programs\DSH Desktop\resources\app'))
    }
    # Conventional manual install location used by the DSH Desktop installer.
    $candidates.Add('D:\DSH\DSH Desktop\resources\app')

    foreach ($candidate in $candidates) {
        if ([string]::IsNullOrWhiteSpace($candidate)) { continue }
        if (Test-Path -LiteralPath (Join-Path $candidate 'package.json')) {
            return (Resolve-Path -LiteralPath $candidate).Path
        }
    }
    throw 'cannot locate the installed DSH Desktop app; pass -AppRoot or set DSH_DESKTOP_APP'
}

function Resolve-DshDesktopExe {
    param([string] $Explicit = '', [string] $AppRoot = '')

    if (-not [string]::IsNullOrWhiteSpace($Explicit)) { return $Explicit }
    if (-not [string]::IsNullOrWhiteSpace($env:DSH_DESKTOP_EXE)) { return $env:DSH_DESKTOP_EXE }
    if (-not [string]::IsNullOrWhiteSpace($AppRoot)) {
        # <install>\resources\app -> <install>\DSH Desktop.exe
        $install = Split-Path -Parent (Split-Path -Parent $AppRoot)
        $candidate = Join-Path $install 'DSH Desktop.exe'
        if (Test-Path -LiteralPath $candidate) { return $candidate }
    }
    throw 'cannot locate DSH Desktop.exe; pass -AppExe or set DSH_DESKTOP_EXE'
}

function Resolve-DshNodeExe {
    param([string] $Explicit = '')

    if (-not [string]::IsNullOrWhiteSpace($Explicit)) { return $Explicit }
    if (-not [string]::IsNullOrWhiteSpace($env:DSH_NODE)) { return $env:DSH_NODE }

    $userProfile = [Environment]::GetFolderPath('UserProfile')
    if (-not [string]::IsNullOrWhiteSpace($userProfile)) {
        $pattern = Join-Path $userProfile '.dsh\dsh-runtimes\*\dependencies\node\bin\node.exe'
        $found = @(Get-ChildItem -Path $pattern -File -ErrorAction SilentlyContinue | Select-Object -First 1)
        if ($found.Count -gt 0) { return $found[0].FullName }
    }

    $command = Get-Command node -ErrorAction SilentlyContinue
    if ($null -ne $command) { return $command.Source }

    throw 'cannot locate node.exe; pass -NodeExe or set DSH_NODE'
}
