<#
.SYNOPSIS
  IT helper: install the M4OS Workforce Agent for the signed-in user and enroll this PC.
.DESCRIPTION
  Run as the employee who uses the PC (not as administrator): the agent runs in that user's session, and the device
  token is encrypted with that user's Windows DPAPI key. The enrollment code comes from M4OS > Workforce > Devices.
.EXAMPLE
  .\Install-WorkforceAgent.ps1 -Setup .\M4OS-WorkforceAgent-Setup.exe -Code K7Q2-9MXA-4TRB-H3ZP
#>
param(
  [Parameter(Mandatory = $true)][string]$Setup,
  [Parameter(Mandatory = $true)][string]$Code,
  [string]$Server = 'https://api.m4os.com'
)
$ErrorActionPreference = 'Stop'
$p = Start-Process -FilePath $Setup -ArgumentList "/VERYSILENT /SUPPRESSMSGBOXES /NORESTART /CODE=$Code /SERVER=$Server" -Wait -PassThru
if ($p.ExitCode -ne 0) { throw "Setup failed with exit code $($p.ExitCode)" }
$exe = Join-Path $env:LOCALAPPDATA 'Programs\M4OS Workforce Agent\M4OS.WorkforceAgent.exe'
$s = Start-Process -FilePath $exe -ArgumentList 'status' -Wait -NoNewWindow -PassThru
if ($s.ExitCode -ne 0) { throw "The agent is installed but not enrolled. Check $env:LOCALAPPDATA\M4OS\WorkforceAgent\logs and try a new code." }
"Installed and enrolled. The agent starts at every sign-in. Logs: $env:LOCALAPPDATA\M4OS\WorkforceAgent\logs"
