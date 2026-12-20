# M4OS Automated AutoCAD Agent: technical report

Date: 20 December 2026. Branch `feat/cad-agent`, pull request #349. Built on the feasibility report of
20 December 2026 (Option A: AutoCAD Core Console on employee workstations, user-session agent, PostgreSQL
lease queue over HTTPS pull, Cloudflare R2 for files). No architectural change was made.

## 1. Status by deliverable

### 1.1 Implemented and tested

1. Database (migration 129): four tables, RLS, three queue functions. 13 tests against real PostgreSQL 16
   (`test-evidence/queue-sql-tests-postgres16-2026-12-20.txt`): oldest-first claim per company, one active job
   per workstation (function and unique index), idle preference, tenant separation, revoked agent refused,
   lease-checked transitions, expired-lease recovery with backoff, three attempts then FAILED with history kept,
   timeout recovery, idempotent creation per GIS output, GIS delete keeps CAD history, concurrent claims get
   different jobs without blocking (SKIP LOCKED), row-level security under a restricted role.
2. API module: device-token guard, single-use enrollment, heartbeat with sanitised health, claim, progress and
   lease renewal, upload URLs per job and attempt, verified completion (location, size, SHA-256, DWG header
   AC1032, server-side `.err` parsing, package with MANIFEST.json, original `.err` byte for byte), failure
   handling (retry, backoff, attempts not consumed for workstation problems), revocation with requeue,
   admin queue/retry/cancel, 30 s sweeper. Jest specs run in CI on every push.
3. Official `.err` parser: reads the real Trial 01 report exactly (104 errors, 15 rows, header, drawing name);
   never reports zero for an unreadable file; flags totals that do not add up.
4. GIS hand-off: creates CAD jobs after a run that is Ready for review or Prepared with warnings, only when
   `CAD_AGENT_ENABLED=true`; never fails a finished GIS job (Jest).
5. Windows agent (.NET 8): 45 xUnit tests with a fake AutoCAD and a fake M4OS
   (`test-evidence/agent-tests-2026-12-20.txt`), also run on `windows-latest` in CI: happy path (statuses,
   six uploads, `.err` byte-identical, DWG header, reopen marker), input hash mismatch, no DWG, wrong format,
   AutoCAD crash, missing `.err` (never substituted), timeout, workstation not ready or unapproved QC tool, lease
   lost between steps, lease lost during a long run (process stopped), shutdown mid-job, crash recovery on
   restart, revocation stops the agent and deletes its token, unenrolled agent does not poll, heartbeat privacy
   guard, scheduling policy (hours, overnight windows, days, memory, CPU, idle, local pause), API client (token
   only to M4OS, never to R2; signed content type; retries; final 4xx), update refused on SHA-256 mismatch.
6. Windows build: the agent publishes as a self-contained single-file `win-x64` executable and the Inno Setup
   installer is compiled in CI (artifact `m4os-cad-agent-installer`).

### 1.2 Implemented but not tested (needs the approved workstation)

1. Running real `accoreconsole.exe`: DXF open, SAVEAS 2018, `/isolate`, UTF-16 console capture.
2. Loading `DRM_CPDQC_V2.3.fas` in Core Console and running its command; the `.err` location (`C:\temp`).
3. Hidden full AutoCAD fallback for the QC step.
4. DPAPI token storage, registry AutoCAD discovery, Windows CPU/memory/idle probes, start at sign-in,
   single-instance lock, silent install and uninstall, controlled update installation.
5. End-to-end with production M4OS (enroll, heartbeat, claim, upload to R2, results in the GIS page).
6. Web screens: the GIS page CAD step and the CAD workstations page pass the build, type check and lint in CI;
   they have not been clicked through on a phone or desktop browser.
7. PowerShell pilot scripts (`apps/cad-agent/poc`): written for Windows PowerShell 5.1/7, not run here.

### 1.3 Not implemented

1. Several jobs at once on one workstation (deliberately one per workstation for now).
2. Code signing of the agent and installer (needs M4's code-signing certificate).
3. Automatic download of the installer from M4OS (IT takes it from the CI artifact for now).
4. Push notification when a CAD job finishes (the GIS page polls every 5 s while a job is open).

### 1.4 Blocked by external dependencies

1. Milestone 1 QC parity (acceptance criteria 5 to 9): needs a person at the approved workstation with the
   official FAS and the reference drawings. Pilot kit ready: `apps/cad-agent/poc/README.md`,
   `expected-results.csv` (all PENDING). QC parity is NOT reported as passed.
2. Acceptance criteria 1 to 4 and 10 to 15 in production: need one enrolled workstation.
3. `CAD_QC_TOOL_SHA256`: set once the pilot's Step 0 records the approved file's hash.

## 2. Check against the Autodesk terms provided (20 Dec 2026)

The terms Moe provided read as Autodesk App Store publisher criteria. This internal tool is not listed on the
App Store, but each point was checked:

| Term | Status |
|---|---|
| Stability and performance | Separate Core Console process at below-normal priority with an isolated profile (`/isolate`); never attaches to or alters the employee's AutoCAD; one job at a time; memory and CPU floors; timeout kills only its own process. Verified in tests with a fake process; real AutoCAD behaviour is a pilot check. |
| No harmful code | Open source in this repository, no obfuscation, no telemetry beyond job operations; updates only with an administrator-set SHA-256. |
| Intellectual property | The official FAS is loaded unchanged from a local file, never decompiled, copied or uploaded; only its hash leaves the workstation. |
| Documented APIs only | Uses documented interfaces only: `accoreconsole.exe` command-line switches (`/i`, `/s`, `/l`, `/isolate`), script commands (`SAVEAS`, `DXFIN`, `FILEDIA`, `CMDDIA`, `CMDECHO`), AutoLISP `load`/`setvar`/`getvar` (`TRUSTEDPATHS`), and the documented registry key `AcadLocation`. No undocumented calls, no binary patching. |
| Completeness | The agent is production-structured, but the real-AutoCAD steps are untested until the pilot; it should be treated as pilot software until Milestone 1 passes. |
| Install, uninstall, maintenance | Per-user installer, no admin rights, ready to run after install (enrollment in the same step), clean uninstall script, 24 h job-folder retention, 14-day logs, controlled updates. |
| Differentiation | Internal M4 tool; not a marketplace product. |
| Safety, compliance, privacy | Privacy section in SECURITY.md (no screenshots, activity, app usage, window titles, input capture); M4OS privacy notice on the admin page. |
| Licensing and activation | Uses the employee's own commercial AutoCAD licence; adds no licensing of its own; refuses to run without a found Core Console. |
| Documentation | README, IT-INSTALL, TROUBLESHOOTING, SECURITY, pilot README. |
| Autodesk discretion | Noted. |

### Licensing rules provided (20 Dec 2026)

| Rule | Status |
|---|---|
| Publisher licensing and copy protection | Access is controlled by M4OS: single-use enrollment code, DPAPI device token, revocation. No copy protection beyond that is needed for an internal tool. |
| Immediate usability after install | Install and enrollment run in one step; the agent starts immediately and at every sign-in. No activation key. |
| End-user agreement | `apps/cad-agent/installer/EULA.txt`, shown by the installer with required acceptance and installed with the program. Legal approval confirmed by M4 on 20 Dec 2026. |
| Privacy policy | `apps/cad-agent/installer/PRIVACY.txt`, installed with the program, path shown by `health`; summary on the CAD workstations page; full detail in SECURITY.md. |
| Trials, payment, entitlement | Not applicable: internal, unpaid, no trial mode. |
| Licence grant style | EULA grants a personal, non-transferable, non-sublicensable, non-exclusive licence for one approved workstation. |
| No copyleft contamination | Shipped components: .NET 8 runtime (MIT), System.Security.Cryptography.ProtectedData (MIT). Test-only: xUnit (Apache-2.0), Microsoft.NET.Test.Sdk (MIT). Installer built with Inno Setup (its own permissive licence). No GPL or LGPL code. Nothing is linked into AutoCAD; the agent runs AutoCAD's own console as a separate process. |
| Data and permissions | No confidential data beyond the job drawing, no password discovery; the only secret is the agent's own device token. |

Open point: these criteria do not themselves state that background automation under named-user subscriptions
is permitted. The feasibility report's licensing questions (section 7.4) remain the reference if Autodesk asks.

## 3. Release

Merged to main as #349 and deployed on 20 Dec 2026: migration 129 applied in production alone (127 and 128 still
held), `CAD_AGENT_ENABLED=true` set on the API service. Jobs run once the first workstation is enrolled.
