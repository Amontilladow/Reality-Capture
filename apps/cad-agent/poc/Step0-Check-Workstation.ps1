<#
.SYNOPSIS
  Step 0 of the M4OS CAD Agent pilot: read-only check of the approved workstation.
.DESCRIPTION
  Lists installed AutoCAD products and their accoreconsole.exe, and records the SHA-256 of the approved
  official QC tool. Changes nothing on the workstation. Paste the output into the pilot record.
.EXAMPLE
  .\Step0-Check-Workstation.ps1 -QcTool "C:\M4OS\QC\DRM_CPDQC_V2.3.fas"
#>
param([Parameter(Mandatory = $true)][string]$QcTool)
$ErrorActionPreference = 'Stop'
"M4OS CAD Agent pilot - Step 0 - $(Get-Date -Format s) - $env:COMPUTERNAME"
"Windows: $((Get-CimInstance Win32_OperatingSystem).Caption) $((Get-CimInstance Win32_OperatingSystem).Version)"
$found = @()
$root = 'HKLM:\SOFTWARE\Autodesk\AutoCAD'
if (Test-Path $root) {
  Get-ChildItem $root | ForEach-Object {
    Get-ChildItem $_.PSPath | Where-Object { $_.PSChildName -like 'ACAD-*' } | ForEach-Object {
      $p = Get-ItemProperty $_.PSPath
      if ($p.AcadLocation) {
        $c = Join-Path $p.AcadLocation 'accoreconsole.exe'
        $found += [pscustomobject]@{ Product = $p.ProductName; Release = $_.PSParentPath.Split('\')[-1]; Console = $c; Exists = (Test-Path $c) }
      }
    }
  }
}
Get-ChildItem "$env:ProgramFiles\Autodesk" -Directory -Filter 'AutoCAD*' -ErrorAction SilentlyContinue | ForEach-Object {
  $c = Join-Path $_.FullName 'accoreconsole.exe'
  if ((Test-Path $c) -and -not ($found.Console -contains $c)) { $found += [pscustomobject]@{ Product = $_.Name; Release = ''; Console = $c; Exists = $true } }
}
"AutoCAD installs:"; $found | Format-Table -AutoSize | Out-String
if (-not ($found | Where-Object Exists)) { Write-Warning 'No accoreconsole.exe found. The pilot cannot run on this workstation.' }
if (Test-Path $QcTool) {
  $h = (Get-FileHash -Algorithm SHA256 $QcTool).Hash.ToLower()
  "Official QC tool: $QcTool"
  "QC tool SHA-256: $h   <- record this; it becomes CAD_QC_TOOL_SHA256 on the M4OS server"
} else { Write-Warning "QC tool not found at $QcTool" }
"QC report folder C:\temp exists: $(Test-Path 'C:\temp')"
