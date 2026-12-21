# M4OS Workforce Agent: device API (v1)

The Windows Workforce Agent (`apps/workforce-agent`) is the only thing that captures
workforce activity and screenshots. The M4OS web and mobile apps never capture
anything. A super admin enrolls each PC for one employee; the agent then uses a
device token, never the employee's password or session.

Base URL: `{server}/api/v1/workforce-agent/v1` (server default `https://api.m4os.com`).
Every response body is `{ "data": ..., "error": null }`. Errors are
`{ "data": null, "error": { "code": "...", "message": "..." } }` with the HTTP status.

Authentication: `Authorization: Bearer wfa_<secret>` on every call except `enroll`.
Only the SHA-256 of the secret is kept server-side. 401 codes:
- `WORKFORCE_AGENT_TOKEN_MISSING`, `WORKFORCE_AGENT_TOKEN_INVALID`: not enrolled; stop and ask to be re-enrolled.
- `WORKFORCE_AGENT_REVOKED`: a super admin revoked this PC; stop all capture, delete the local token, exit.

## POST /enroll  (no token; single-use code, rate limited)
Request: `{ "code": "K7Q2-9MXA-4TRB-H3ZP", "hostname": "DRAFT-PC-07", "agentVersion": "0.1.0", "osVersion": "Windows 11 ..." }`
Response data: `{ "token": "wfa_...", "deviceId": "<uuid>", "employeeName": "Rahul K", "config": Config }`
Errors: 400 `ENROLLMENT_CODE_INVALID` (unknown, used or expired).

## POST /heartbeat
Request: `{ "agentVersion": "0.1.0" }`  Response data: `Config`. Call every 5 minutes and obey the returned config.

`Config` = `{ "screenshotEnabled": bool, "screenshotIntervalMinutes": int (5..240), "windowTitleEnabled": bool, "sampleSeconds": int, "flushSeconds": int }`

## POST /activities
Request: `{ "activities": [ { "clientEventId": "uuid", "applicationNameRaw": "acad.exe", "activityType": "ACTIVE" | "IDLE", "windowTitle": "optional, only when windowTitleEnabled", "startedAt": ISO, "endedAt": ISO } ] }` (max 500 per call)
Response data: `{ "inserted": n, "duplicates": n }`. Retrying the same clientEventId is a no-op.

## POST /screenshots/upload-url
Response data: `{ "uploadUrl": "https://...presigned PUT", "storageKey": "..." }`.
403 `SCREENSHOTS_DISABLED` when the company has screenshots off (normal; skip quietly).
Upload: HTTP PUT the JPEG bytes to `uploadUrl` with `Content-Type: image/jpeg` (max 10 MB).

## POST /screenshots
Request: `{ "storageKey": "<from upload-url>", "capturedAt": ISO }`. Response data: the recorded row.
