# M4OS Automated AutoCAD Agent (CAD Agent)

An engineer uploads an architectural DXF to M4OS GIS preparation. When the run finishes, M4OS queues its
prepared DXF drawings for an approved company workstation, which returns, with nobody opening AutoCAD:

1. the prepared DWG in AutoCAD 2018 format (AC1032);
2. the official ADM/DRM QC result from `DRM_CPDQC_V2.3.fas`;
3. the original `.err` report, byte for byte;
4. the QC errors parsed and shown in M4OS;
5. console logs, timestamps, SHA-256 of every file, execution status;
6. one downloadable package (DWG, `.err`, logs, `metadata.json`, `MANIFEST.json`).

```
GIS preparation completed ──► CAD job created (WAITING) ──► agent claims (lease) ──► CONVERTING
   ──► RUNNING_QC ──► UPLOADING ──► server verifies files ──► COMPLETED (0 errors) | REVIEW_REQUIRED
```

## Components

| Part | Where | What it does |
|---|---|---|
| Queue tables and functions | `apps/api/src/database/pending-migrations/129_cad_agents.sql` | `cad_agents`, `cad_agent_enrollment_codes`, `cad_jobs`, `cad_job_events`; `cad_claim_job` (SKIP LOCKED), `cad_transition` (lease-checked), `cad_sweep_leases` (recovery). RLS on every table. |
| API module | `apps/api/src/modules/cad-agents` | Agent protocol (`/api/v1/cad-agent/v1/*`, device token), admin (`/api/v1/cad-agents/*`), engineer (`/api/v1/projects/:id/gis-prep/jobs/:gisJobId/cad-jobs`), 30 s lease sweeper. |
| GIS hand-off | `apps/api/src/modules/gis-prep/gis-prep.processor.ts` | After a run that is Ready for review or Prepared with warnings, creates CAD jobs. Best-effort; never fails a GIS job. Off unless `CAD_AGENT_ENABLED=true`. |
| Windows agent | `apps/cad-agent` | .NET 8, runs in the signed-in user's session, pulls jobs over HTTPS, drives `accoreconsole.exe`. |
| Installer | `apps/cad-agent/installer` | Per-user Inno Setup installer (no admin), starts at sign-in, optional enrollment in the same step. |
| Pilot kit | `apps/cad-agent/poc` | Milestone 1: Core Console + official QC on one workstation, compared with manual QC. |
| Screens | `apps/web/src/components/gis/CadQcPanel.tsx`, `apps/web/src/pages/CadWorkstationsPage.tsx` | CAD step inside the GIS job; CAD workstations admin page. |

`gis_prep_jobs` and the `gis-prep` Bull queue are unchanged. The Workforce Intelligence agent (`apps/agent`,
`devices` table) shares no code, table or credential with the CAD agent.

## Server configuration

| Variable | Default | Meaning |
|---|---|---|
| `CAD_AGENT_ENABLED` | off | `true` turns on the GIS hand-off, the manual "Create DWG and run official QC" button and the lease sweeper. |
| `CAD_QC_TOOL_SHA256` | none | SHA-256 of the approved `DRM_CPDQC_V2.3.fas` (from pilot Step 0). When set, a workstation whose FAS differs never receives a job. |
| `CAD_AGENT_LATEST_VERSION`, `CAD_AGENT_UPDATE_URL`, `CAD_AGENT_UPDATE_SHA256` | none | Controlled update: offered only when all three are set; the agent installs it only if the SHA-256 matches and it is idle. |

Release steps (each needs the owner's decision):

1. Raise `APPROVED_MIGRATION_CEILING` to 129 in `apps/api/src/database/migration-selection.ts` (127 and 128 are
   held too and would be released with it), move the files from `pending-migrations/` to `migrations/`, deploy.
2. Set `CAD_QC_TOOL_SHA256` and `CAD_AGENT_ENABLED=true` on the API service.
3. Enroll the pilot workstation (see IT-INSTALL.md).

## Agent configuration (`%LOCALAPPDATA%\M4OS\CadAgent\agent.json`)

| Key | Default | Meaning |
|---|---|---|
| `serverUrl` | `https://api.m4os.com/api/v1` | M4OS API |
| `qcToolPath` | `C:\M4OS\QC\DRM_CPDQC_V2.3.fas` | approved official QC tool (never modified) |
| `qcCommand` | `QC` | command the tool defines (confirm in the pilot) |
| `qcExtraInput` | `[]` | command-line answers the tool asks for, if any |
| `qcReportDirectory` | `C:\temp` | where QC v2.3 writes its `.err` |
| `convertStrategy` | `Open` | `Open` = `accoreconsole /i file.dxf`; `DxfIn` fallback |
| `qcEngine` | `CoreConsole` | `HiddenFullAutoCad` = approved fallback (separate hidden `acad.exe`) |
| `isolateProfile` | `true` | Core Console `/isolate`: never touches the employee's AutoCAD profile |
| `keepWorkDirsHours` | `24` | job folder retention |
| `skipWhenAutoCadOpen` | `false` | local-only option; reported as a generic pause |

## Scheduling policy (set per workstation in M4OS)

One job per workstation (enforced by the database), below-normal process priority, a separate Core Console
process with an isolated profile (the employee's AutoCAD session is not touched), minimum free memory
(2 GB), maximum CPU load (85 %), optional working hours and days (overnight windows allowed), idle preference:
a busy workstation only receives jobs that have already waited `preferIdleGraceSeconds` (120 s). Jobs wait
safely in the queue when no workstation is available.

## Documents

- `IT-INSTALL.md`: installing, enrolling, removing.
- `TROUBLESHOOTING.md`: what each status and failure means and what to do.
- `SECURITY.md`: credentials, privacy, licensing boundaries, threat notes.
- `TECHNICAL-REPORT.md`: what is implemented and tested, implemented but not tested, not implemented, blocked.
- `test-evidence/`: logs of the automated test runs.
