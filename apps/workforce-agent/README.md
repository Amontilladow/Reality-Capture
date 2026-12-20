# M4OS Workforce Agent (Windows)

A per-user Windows background agent that records which application is in the foreground, active/idle time and,
only when the company turns them on, periodic screenshots, and sends them to M4OS with a device token
(`Bearer wfa_...`). API contract: [`docs/workforce-agent-api.md`](../../docs/workforce-agent-api.md). Only the
company's super admin sees the data in M4OS. What employees are told: [`installer/PRIVACY.txt`](installer/PRIVACY.txt).

## What it does
- Samples every `sampleSeconds` (default 10): foreground process (e.g. `acad.exe`), idle time (idle after 5 minutes
  without input), window title only when `windowTitleEnabled`. Consecutive samples with the same app and state form
  a segment; a locked PC is an IDLE segment for the app `locked`. Segments are queued in
  `%LOCALAPPDATA%\M4OS\WorkforceAgent\queue.jsonl` (max 20,000) and sent every `flushSeconds` (max 500 per call),
  removed only after a 2xx.
- Heartbeat every 5 minutes; the answer replaces the capture settings.
- Screenshots when `screenshotEnabled`: every `screenshotIntervalMinutes` plus 0-20% jitter, skipped while locked or
  idle, all monitors, longest side 1920 px, JPEG quality 70, PUT to the presigned URL, never written to disk.
- A revoked or unknown token stops capture, deletes the token and exits with code 3. Other errors back off
  (max 15 minutes). No keystroke logging, input hooks, camera or microphone.

## Build and test (Windows, .NET 8 SDK)
```
cd apps/workforce-agent
dotnet test -c Release
dotnet publish src/M4OS.WorkforceAgent/M4OS.WorkforceAgent.csproj -c Release -r win-x64 --self-contained true -p:PublishSingleFile=true -p:IncludeNativeLibrariesForSelfExtract=true -o publish
iscc /DAppVersion=0.1.0 /DPublishDir=..\publish installer\M4OS.WorkforceAgent.iss
```
CI (`.github/workflows/workforce-agent.yml`) does the same on `windows-latest` and publishes the installer as the
`workforce-agent-latest` pre-release:
https://github.com/Amontilladow/Reality-Capture/releases/download/workforce-agent-latest/M4OS-WorkforceAgent-Setup.exe

## Enroll
Run the installer as the employee who uses the PC (no administrator rights) and enter the enrollment code from
M4OS > Workforce > Devices. IT can install silently:
```
.\installer\Install-WorkforceAgent.ps1 -Setup .\M4OS-WorkforceAgent-Setup.exe -Code K7Q2-9MXA-4TRB-H3ZP
```
Or by hand: `M4OS.WorkforceAgent.exe enroll --code CODE [--server https://api.m4os.com]`, then
`M4OS.WorkforceAgent.exe status`.

## Uninstall
Windows Settings > Apps > M4OS Workforce Agent > Uninstall, or `installer\Uninstall-WorkforceAgent.ps1`. Both remove
the token, queue and logs for that user. Revoke the PC in M4OS > Workforce > Devices as well;
`M4OS.WorkforceAgent.exe unenroll` deletes the local token without uninstalling.
