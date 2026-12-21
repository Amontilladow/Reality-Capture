<# Removes the agent, its start-at-sign-in entry, unsent activity, logs and the device token for this user.
   Revoke the PC in M4OS (Workforce > Devices) as well, so its token can never be used again. #>
$ErrorActionPreference = 'Continue'
Get-Process -Name 'M4OS.WorkforceAgent' -ErrorAction SilentlyContinue |
  Where-Object { $_.SessionId -eq (Get-Process -Id $PID).SessionId } |
  Stop-Process -Force -ErrorAction SilentlyContinue
$un = Get-ChildItem (Join-Path $env:LOCALAPPDATA 'Programs\M4OS Workforce Agent') -Filter 'unins*.exe' -ErrorAction SilentlyContinue | Select-Object -First 1
if ($un) { Start-Process $un.FullName -ArgumentList '/VERYSILENT /SUPPRESSMSGBOXES' -Wait }
Remove-ItemProperty -Path 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Run' -Name 'M4OS Workforce Agent' -ErrorAction SilentlyContinue
Remove-Item -Recurse -Force (Join-Path $env:LOCALAPPDATA 'M4OS\WorkforceAgent') -ErrorAction SilentlyContinue
'M4OS Workforce Agent removed for this user.'
