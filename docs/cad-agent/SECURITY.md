# CAD Agent: security, privacy and licensing boundaries

## Credentials

1. Enrollment code: 80-bit, single-use, 24 h, created by a company administrator or a member of the technical and BIM team (Technical Manager, Technical Coordinator, BIM Coordinator, BIM Lead, BIM Manager). Only its SHA-256 is stored;
   it is consumed in the same SQL statement that checks it, so it cannot be used twice. Rate-limited (10/min).
2. Device token: 256-bit (`cad_` + base64url), issued once at enrollment, stored on the workstation with
   Windows DPAPI for the signed-in user (`CurrentUser` scope plus entropy). The server keeps only its SHA-256.
3. Revocation: the next request from a revoked or disabled device is refused (`CAD_AGENT_REVOKED`); the agent
   stops and deletes its token; a job it held goes back to the queue.
4. Least privilege: the device token works only on `/api/v1/cad-agent/v1/*` (separate guard, no user session,
   no access to any other module). Each write needs the job's current lease token as well.
5. Files: inputs and outputs move through Cloudflare R2 with presigned URLs valid 15 minutes, issued per job and
   attempt. The server accepts results only after re-reading them from R2 (location, size, SHA-256, DWG header).

## Privacy (the CAD agent is not a monitoring tool)

The agent reports only: workstation name, OS version, agent version, AutoCAD product/version and Core Console
path, QC tool SHA-256, availability with a coarse reason code, CPU load, free memory, a few health booleans, and
job status. It does not capture screenshots, monitor activity, record application usage or window titles,
collect keyboard or mouse activity, or track productivity. Idle detection is computed on the workstation as a
yes/no for scheduling and is never stored. "Skip while my AutoCAD is open" is a local option reported only as a
generic pause. A unit test fails if a field is added to the heartbeat model, and the server drops any health
value that is not a short code, number or boolean. No code from the Workforce Intelligence agent is used.

## Licensing and the official QC tool

- Runs only on approved company workstations under the employee's own named commercial licence, inside the
  employee's own session (no Windows service, no other user, no remote access to the workstation).
- No education licences, shared or borrowed Autodesk accounts, or unapproved credentials. No third-party
  processing of project drawings: files go only between M4OS (Render, Cloudflare R2) and the workstation.
- The official `DRM_CPDQC_V2.3.fas` is loaded unchanged from a local folder. It is never decompiled, modified,
  uploaded or redistributed; only its SHA-256 leaves the workstation.
- Autodesk approval: the approval Moe reported must be checked against this implementation (scope, number of
  workstations, background processing, automation) before deployment beyond the pilot workstation. Its text has
  not yet been provided to the build; see TECHNICAL-REPORT.md.

## Threat notes

| Threat | Control |
|---|---|
| Stolen enrollment code | single-use, 24 h, administrator sees every enrolled workstation and can revoke it |
| Stolen device token | DPAPI per user; revocation; token useless outside the CAD agent API; per-job lease token also required |
| Forged results | server re-hashes files from R2, checks the DWG header, parses the `.err` itself |
| Job sent to another company's workstation | RLS plus `company_id` match inside `cad_claim_job` (tested) |
| Malicious update | only when an administrator sets version, https URL and SHA-256; agent verifies the SHA-256 |
| Path traversal in file names | file names sanitised on the agent and validated on the server |
