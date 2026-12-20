# CAD Agent: IT installation guide

## Before you start

1. The workstation is company-owned and approved for this use, with a commercial AutoCAD (2018 or later)
   licensed to the employee who signs in to it. No education licence, no shared or borrowed Autodesk account.
2. The approved official QC tool is copied to `C:\M4OS\QC\DRM_CPDQC_V2.3.fas` (or another local folder).
   Do not edit, rename or redistribute it.
3. A company administrator has created an enrollment code in M4OS: GIS preparation > CAD workstations >
   Create enrollment code. It is single-use and valid for 24 hours.
4. The installer `M4OS-CadAgent-Setup-<version>.exe` comes from the "CAD Agent (Windows)" GitHub Actions run
   (artifact `m4os-cad-agent-installer`). Check its SHA-256 against the run's log.

No administrator rights are needed and no firewall port is opened: the agent only makes outbound HTTPS calls
to `api.m4os.com` and to Cloudflare R2 (`*.r2.cloudflarestorage.com`).

## Install and enroll (as the employee, not as administrator)

The employee should read the end-user agreement (`installer/EULA.txt`) and privacy policy (`installer/PRIVACY.txt`)
first. The interactive installer shows the agreement and requires acceptance; a silent install by IT accepts it on
the employee's behalf, so give them the text beforehand. Both files are installed next to the program, and
`M4OS.CadAgent.exe health` prints their paths.

```powershell
.\Install-CadAgent.ps1 -Setup .\M4OS-CadAgent-Setup-0.1.0.exe -Code K7Q2-9MXA-4TRB-H3ZP -QcTool "C:\M4OS\QC\DRM_CPDQC_V2.3.fas"
```

This installs to `%LOCALAPPDATA%\Programs\M4OS CAD Agent`, adds the start-at-sign-in entry
(`HKCU\Software\Microsoft\Windows\CurrentVersion\Run`, value "M4OS CAD Agent"), enrolls the workstation,
starts the agent and prints the health report. The workstation then appears in M4OS as Online.

Manual alternative: run the setup, then
`M4OS.CadAgent.exe enroll --code <CODE> --qc-tool "C:\M4OS\QC\DRM_CPDQC_V2.3.fas"`.

## Check

```powershell
& "$env:LOCALAPPDATA\Programs\M4OS CAD Agent\M4OS.CadAgent.exe" health
```

Expect `accoreconsole: true`, `qcTool: true`, the selected AutoCAD and the QC tool SHA-256. The same SHA-256
must be set on the server as `CAD_QC_TOOL_SHA256`.

## Pause, resume, update, remove

- Pause taking jobs on this workstation: `M4OS.CadAgent.exe pause`; resume: `M4OS.CadAgent.exe resume`.
- Updates: an administrator publishes a new installer and sets the update variables on the server; the agent
  installs it when idle and only if its SHA-256 matches.
- Remove: revoke the workstation in M4OS first (CAD workstations > ⋯ > Revoke), then run
  `Uninstall-CadAgent.ps1` as the employee. It removes the program, the start-at-sign-in entry, job folders
  and the encrypted device token.

## Files on the workstation

| Path | Content |
|---|---|
| `%LOCALAPPDATA%\Programs\M4OS CAD Agent\` | program, pilot kit |
| `%LOCALAPPDATA%\M4OS\CadAgent\agent.json` | configuration (no secrets) |
| `%LOCALAPPDATA%\M4OS\CadAgent\device.bin` | device token, DPAPI-encrypted for this Windows user |
| `%LOCALAPPDATA%\M4OS\CadAgent\work\` | one folder per job, deleted after 24 hours |
| `%LOCALAPPDATA%\M4OS\CadAgent\logs\` | agent logs, 14 days |
| `C:\temp\*.err` | written by the official QC tool; the agent copies its own run's report and removes it |
