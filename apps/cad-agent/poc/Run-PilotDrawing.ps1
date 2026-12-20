<#
.SYNOPSIS
  Steps 1-9 of the M4OS CAD Agent pilot for ONE drawing, with plain AutoCAD Core Console (no agent, no server).
.DESCRIPTION
  1  locate accoreconsole.exe          2  isolated working folder         3  open the DXF
  4  SAVEAS 2018 (AC1032)              5  load the official FAS unchanged 6  run the official QC command
  7  collect the .err it writes        8  keep the console output         9  reopen the DWG (the QC run opens it)
  The drawing is NOT saved after QC, so the QC markers never reach the DWG.
  Output folder: DWG, .err (byte copy), console logs, result.json with SHA-256 of every file.
  Compare the .err with the manual baseline using Compare-QcReports.ps1 (step 10).
.PARAMETER QcCommand
  The command the official tool defines once loaded. Confirm it from the tool's user manual / a manual run.
.PARAMETER ExtraInput
  Answers the QC command asks on the command line, if any, in order.
.EXAMPLE
  .\Run-PilotDrawing.ps1 -Dxf "D:\pilot\KHALIFA CITY-SE45_01-C8-1-F1.dxf" -QcTool "C:\M4OS\QC\DRM_CPDQC_V2.3.fas"
#>
param(
  [Parameter(Mandatory = $true)][string]$Dxf,
  [Parameter(Mandatory = $true)][string]$QcTool,
  [string]$QcCommand = 'QC',
  [string[]]$ExtraInput = @(),
  [string]$Accoreconsole = '',
  [string]$ReportDir = 'C:\temp',
  [string]$OutRoot = (Join-Path (Get-Location) 'pilot-results')
)
$ErrorActionPreference = 'Stop'
$Dxf = (Resolve-Path $Dxf).Path
if (-not $Accoreconsole) {
  $Accoreconsole = Get-ChildItem "$env:ProgramFiles\Autodesk\AutoCAD*\accoreconsole.exe" | Sort-Object FullName -Descending | Select-Object -First 1 -ExpandProperty FullName
}
if (-not (Test-Path $Accoreconsole)) { throw 'accoreconsole.exe not found; pass -Accoreconsole' }
$stem = [IO.Path]::GetFileNameWithoutExtension($Dxf)
$work = Join-Path $OutRoot ("{0}-{1:yyyyMMdd-HHmmss}" -f $stem, (Get-Date))
New-Item -ItemType Directory -Force -Path $work, "$work\out", $ReportDir | Out-Null
$inDxf = Join-Path $work ([IO.Path]::GetFileName($Dxf)); Copy-Item $Dxf $inDxf
$dwg = Join-Path $work "out\$stem.dwg"
$isoDir = Join-Path $work 'acad-profile'
# Raw console bytes (accoreconsole writes UTF-16LE) go straight to the log files.
function Invoke-Console([string]$drawing, [string]$scr, [string]$log) {
  $argLine = "/i `"$drawing`" /s `"$scr`" /l en-US /isolate M4OSPilot `"$isoDir`""
  $p = Start-Process -FilePath $Accoreconsole -ArgumentList $argLine -NoNewWindow -Wait -PassThru -RedirectStandardOutput $log -RedirectStandardError "$log.stderr"
  return $p.ExitCode
}

# Step 3-4: open DXF, save as AutoCAD 2018 drawing
@"
_.CMDECHO 1
_.FILEDIA 0
_.CMDDIA 0
_.SAVEAS
2018
"$dwg"
(princ "\nM4OS_SAVEAS_DONE")
"@ | Set-Content -Encoding ASCII "$work\convert.scr"
$t = Measure-Command { $script:convertExit = Invoke-Console $inDxf "$work\convert.scr" "$work\console-convert.log" }
$header = if (Test-Path $dwg) { [Text.Encoding]::ASCII.GetString([IO.File]::ReadAllBytes($dwg)[0..5]) } else { '' }
"Convert: exit $convertExit, $([int]$t.TotalSeconds)s, DWG header '$header' (expected AC1032)"
if ($header -ne 'AC1032') { Write-Warning 'Step 4 failed: no AC1032 DWG. See console-convert.log.' }

# Step 5-9: reopen DWG, load official QC unchanged, run it
$folder = (Split-Path $QcTool -Parent).Replace('\', '/')
$fas = $QcTool.Replace('\', '/')
$qc = @(
  '(princ (strcat "\nM4OS_REOPEN_OK " (getvar "DWGNAME")))'
  '_.CMDECHO 1', '_.FILEDIA 0', '_.CMDDIA 0'
  "(setvar `"TRUSTEDPATHS`" (strcat (getvar `"TRUSTEDPATHS`") `";$folder`"))"
  "(load `"$fas`")"
  $QcCommand
) + $ExtraInput
$qc | Set-Content -Encoding ASCII "$work\qc.scr"
$qcStart = Get-Date
$qcExit = $null
$t2 = Measure-Command { if (Test-Path $dwg) { $script:qcExit = Invoke-Console $dwg "$work\qc.scr" "$work\console-qc.log" } }
$err = Get-ChildItem $ReportDir, (Split-Path $dwg) -Filter *.err -ErrorAction SilentlyContinue |
  Where-Object { $_.LastWriteTime -ge $qcStart.AddSeconds(-2) } | Sort-Object { $_.BaseName -ne $stem }, LastWriteTime -Descending | Select-Object -First 1
$reopened = (Test-Path "$work\console-qc.log") -and (Select-String -Path "$work\console-qc.log" -Pattern 'M4OS_REOPEN_OK' -Quiet -Encoding Unicode)
if ($err) { Copy-Item $err.FullName "$work\out\$stem.err" }
"QC: exit $qcExit, $([int]$t2.TotalSeconds)s, DWG reopened: $reopened, .err: $(if ($err) { $err.FullName } else { 'NOT WRITTEN' })"
if (-not $err) { Write-Warning 'Step 7 failed: the official tool wrote no .err. Check console-qc.log for dialog / unknown command / error lines. Do not substitute another check.' }

$files = Get-ChildItem $work -Recurse -File | ForEach-Object { [pscustomobject]@{ file = $_.FullName.Substring($work.Length + 1); sha256 = (Get-FileHash -Algorithm SHA256 $_.FullName).Hash.ToLower(); bytes = $_.Length } }
[pscustomobject]@{
  drawing = [IO.Path]::GetFileName($Dxf); computer = $env:COMPUTERNAME; accoreconsole = $Accoreconsole
  qcTool = $QcTool; qcToolSha256 = (Get-FileHash -Algorithm SHA256 $QcTool).Hash.ToLower(); qcCommand = $QcCommand
  convertExit = $convertExit; dwgHeader = $header; qcExit = $qcExit; dwgReopened = $reopened; errFound = [bool]$err
  files = $files; finished = (Get-Date).ToString('s')
} | ConvertTo-Json -Depth 4 | Set-Content "$work\result.json"
"Results: $work"
