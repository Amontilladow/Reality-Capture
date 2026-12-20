<#
.SYNOPSIS
  IT helper: install the M4OS CAD Agent for the signed-in user and enroll this workstation.
.DESCRIPTION
  Run as the employee who uses the workstation (not as administrator): the agent runs in that user's session,
  and the device token is encrypted with that user's Windows DPAPI key.
.EXAMPLE
  .\Install-CadAgent.ps1 -Setup .\M4OS-CadAgent-Setup-0.1.0.exe -Code K7Q2-9MXA-4TRB-H3ZP -QcTool "C:\M4OS\QC\DRM_CPDQC_V2.3.fas"
#>
param(
  [Parameter(Mandatory = $true)][string]$Setup,
  [Parameter(Mandatory = $true)][string]$Code,
  [string]$Server = 'https://api.m4os.com/api/v1',
  [string]$QcTool = 'C:\M4OS\QC\DRM_CPDQC_V2.3.fas'
)
$ErrorActionPreference = 'Stop'
if (-not (Test-Path $QcTool)) { throw "The official QC tool was not found at $QcTool. Copy the approved file there first." }
$p = Start-Process -FilePath $Setup -ArgumentList "/VERYSILENT /SUPPRESSMSGBOXES /NORESTART /CODE=$Code /SERVER=$Server `"/QCTOOL=$QcTool`"" -Wait -PassThru
if ($p.ExitCode -ne 0) { throw "Setup failed with exit code $($p.ExitCode)" }
$exe = Join-Path $env:LOCALAPPDATA 'Programs\M4OS CAD Agent\M4OS.CadAgent.exe'
& $exe health
"Installed. The agent starts at every sign-in. Logs: $env:LOCALAPPDATA\M4OS\CadAgent\logs"
