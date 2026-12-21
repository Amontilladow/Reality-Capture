# CAD Agent: troubleshooting

## Engineer statuses

| Status | Meaning | What to do |
|---|---|---|
| Waiting for CAD Workstation | Queued; no approved workstation is free (offline, busy, outside hours) | Nothing. It runs when one is free. An administrator can check CAD workstations. |
| Converting to DWG | Core Console is saving the DXF as an AutoCAD 2018 DWG | Wait. |
| Running Official ADM QC | The official QC tool is running on the DWG | Wait. |
| Uploading Results | The workstation is sending the files | Wait. |
| QC Completed | The official report shows zero errors | Download the package. |
| Requires Engineering Review | The official report shows errors, or its layout could not be read | Read the rows and the original `.err`; fix and re-run GIS preparation. |
| QC Failed | The run could not complete after 3 attempts | See the message; an administrator can retry it. |

## Failure reasons (job history and agent log)

| Reason | Typical cause | Fix |
|---|---|---|
| AGENT_NOT_READY | AutoCAD Core Console not found, QC tool missing, or the QC tool's SHA-256 is not the approved one | Run `M4OS.CadAgent.exe health`; restore the approved FAS. Does not use up an attempt. |
| INPUT_DOWNLOAD_FAILED / INPUT_HASH_MISMATCH | Network or storage problem | Retried automatically. |
| DWG_NOT_CREATED | Core Console ran but saved nothing | Read `console-convert.log`. Try `convertStrategy: DxfIn` in agent.json. |
| DWG_WRONG_FORMAT | Saved in another format than AC1032 | Check the AutoCAD version (2018 or later). |
| AUTOCAD_CRASHED | Core Console exited with an error code | Retried automatically; if repeated, repair AutoCAD. |
| QC_REPORT_MISSING | The official tool wrote no `.err` | Read `console-qc.log`: "Unknown command" = wrong `qcCommand`; prompts = set `qcExtraInput`; dialog/ActiveX errors = Core Console limitation, try `qcEngine: HiddenFullAutoCad` (pilot first). Never substitute another check. |
| TIMEOUT | The run exceeded 30 minutes | Large drawing or a prompt waiting for input; check the console log. |
| LEASE_EXPIRED (history) | The workstation stopped responding (switched off, network lost, crash) | Automatic: the job goes back to the queue. |
| AGENT_RESTARTED | Agent or Windows restarted mid-job | Automatic requeue; does not use up an attempt. |

## Workstation states (admin page)

| State | Meaning |
|---|---|
| Online | Heartbeat in the last 90 s, ready for jobs |
| Running a job | Holding one job |
| Online, not taking jobs | Outside hours, low memory, high CPU or paused locally (reason shown) |
| Needs attention | AutoCAD not found, QC tool missing or not approved |
| Offline | No heartbeat for 90 s (signed out, switched off, no network) |
| Revoked / Disabled | Set by an administrator |

## Logs

- Agent: `%LOCALAPPDATA%\M4OS\CadAgent\logs\agent-YYYYMMDD.log`.
- Per job (also uploaded with the results): `console-convert.log`, `console-qc.log`, `agent-job.log`, `metadata.json`.
- Server: API log lines from `CadJobsService` (sweeps) and `GisPrepProcessor` (hand-off).
