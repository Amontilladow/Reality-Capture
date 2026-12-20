<# Removes the agent, its start-at-sign-in entry, job folders and the device token for this user.
   Revoke the workstation in M4OS (CAD Workstations) as well, so its token can never be used again. #>
$ErrorActionPreference = 'Continue'
$un = Get-ChildItem (Join-Path $env:LOCALAPPDATA 'Programs\M4OS CAD Agent') -Filter 'unins*.exe' -ErrorAction SilentlyContinue | Select-Object -First 1
if ($un) { Start-Process $un.FullName -ArgumentList '/VERYSILENT /SUPPRESSMSGBOXES' -Wait }
Remove-Item -Recurse -Force (Join-Path $env:LOCALAPPDATA 'M4OS\CadAgent') -ErrorAction SilentlyContinue
'M4OS CAD Agent removed for this user.'
