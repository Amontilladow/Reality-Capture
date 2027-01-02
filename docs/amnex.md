# AMNEX by M4OS

Construction health, safety and environment, inside M4OS. Opened from the AMNEX emblem on Projects (`/projects/amnex`), then per project (`/projects/:projectId/amnex`). API: `apps/api/src/modules/amnex`; web: `apps/web/src/pages/amnex`; shared rules: `packages/types/src/amnex.types.ts`; tables: `amnex_*` (migrations 154, 155).

It uses M4OS's own projects, users, memberships, locations, contractors, file storage, notifications and Documents Hub. There is no second registry.

## Release 1

| Area | What it does |
|---|---|
| Command centre | Counts, TRIR, LTIFR, days since last lost-time injury, leading and lagging indicators, action ageing, monthly trend; filters by period, contractor, building, floor, location and work area |
| Hazards and observations | Likelihood × severity, controls, residual risk, approval, close and reopen |
| Risk assessments and JSA/JHA | Steps, hazards, controls, approval, revision history, copy as new |
| Inspections | 14 standard checklists and a builder, pass / fail / N/A, signature by name, actions raised from failed checks, review |
| Incidents | Actual and potential severity, persons and witnesses (restricted), first aid, lost and restricted days, authority notification, investigation with Five Whys, approval, closure |
| Corrective actions | One register for every source, owner and due date, independent verification, overdue reminders, escalation after 7 days |

## Calculations
- TRIR = recordable incidents × 200,000 ÷ man-hours. LTIFR = lost-time injuries × 1,000,000 ÷ man-hours.
- A rate is shown as N/A, with the reason, when man-hours are missing for any month in the period, or when the view is filtered by place (hours are not recorded by place).
- Days since last LTI counts from the latest recorded lost-time injury or fatality, whatever the period. With none recorded it says "None"; it does not count from project start.

## Access (enforced in the API)

| Who | View | Report | Record | Investigate | Approve, verify, close, set up | Names of persons and witnesses |
|---|---|---|---|---|---|---|
| HSE Manager, Sr. HSE Engineer | Yes | Yes | Yes | Yes | Yes | Yes |
| HSE Engineer, HSE Officer | Yes | Yes | Yes | Yes | Only if project lead or records grant | Yes |
| Project lead, or `manage_project_records` grant | Yes | Yes | Yes | Yes | Yes | Own reports only |
| Construction team, site engineer | Yes | Yes | Yes | No | No | Own reports only |
| Other project members of the main contractor | Yes | Yes | No | No | No | Own reports only |
| Executive view-only titles | Yes | Yes | No | No | No | Own reports only |
| Super admin | Yes | Yes | Yes | Yes | Yes | Yes |
| Client, consultant, subcontractor | No | No | No | No | No | No |

Approval and verification need a second person. Every query runs under row-level security for the company and is scoped to the project. Status changes and edits are written to `amnex_events`.

## API
All under `/api/v1`, signed in, main contractor only.

| Route | Methods |
|---|---|
| `amnex/projects-summary` | GET |
| `projects/:projectId/amnex/options`, `/dashboard` | GET |
| `.../matrix` | PUT |
| `.../man-hours` | GET, PUT |
| `.../hazards`, `/:id` | GET, POST, PUT |
| `.../hazards/:id/{submit,approve,return,close,reopen}` | POST |
| `.../assessments`, `/:id` | GET, POST, PUT |
| `.../assessments/:id/{submit,approve,return}` | POST |
| `.../templates`, `/:id`, `/standard`, `/:id/publish` | GET, POST, PUT |
| `.../inspections`, `/:id` | GET, POST, PUT |
| `.../inspections/:id/{submit,approve,return}` | POST |
| `.../incidents`, `/:id` | GET, POST, PUT |
| `.../incidents/:id/{investigate,submit,approve,return,close,reopen}` | POST |
| `.../actions`, `/:id` | GET, POST, PUT |
| `.../actions/:id/{progress,complete,verify,reject,reopen}` | POST |
| `.../records/:entity/:id/{history,files}` | GET |
| `.../files/upload-url`, `.../files`, `.../files/:fileId` | POST, DELETE |

## Schema
`amnex_settings` (risk matrix), `amnex_man_hours`, `amnex_hazards`, `amnex_assessments`, `amnex_assessment_revisions`, `amnex_templates`, `amnex_inspections`, `amnex_incidents`, `amnex_actions`, `amnex_files`, `amnex_events`. All have row-level security. Migration 154 adds four HSE company titles; 155 creates the tables. Both are additive.

## Staging
**Merging to `main` deploys on Render and runs migrations.** Do not merge before staging is validated and production is approved.

1. Point a staging database and API at this branch (see `docs/staging`). Back up the database first.
2. `pnpm install --frozen-lockfile && pnpm --filter @engineeringos/types build`
3. `pnpm --filter api db:migrate` (applies 154 and 155).
4. Build and start the API and web app as usual. Files need the storage settings already used by M4OS.
5. Give one test user an HSE title, then walk through: emblem → project → report a hazard → approve with a second user → run an inspection with one failed check → complete and verify its action → report and investigate an incident → enter man-hours → check the rates.
6. Check with a client and a subcontractor account that AMNEX is not offered and its API refuses.

Rollback: redeploy the previous build. The new tables and titles can stay; no existing table or row is changed.

## Known limitations
- Main contractor only. Subcontractor and contractor HSE manager access is not built.
- No offline submission. A draft is kept on the device and sent when the person presses send.
- No permits to work, training, PPE, equipment, environment, compliance register or AI. The screens say "not yet" instead of showing zero.
- The checklist builder has no photo, calculated or repeating fields. Photos attach to the record.
- A signature is a typed name tied to the signed-in user and time, not a drawn or certified signature.
- No PDF or regulator forms (OSHA 300/300A or UAE authority forms). AMNEX makes no compliance claim.
- Tested with synthetic data on a local PostgreSQL. Not yet validated in staging or on real phones.

## Roadmap
1. **Release 2:** permits to work (expired, suspended or unapproved never shown as active), training and competency, contractor access, toolbox talks, offline reporting.
2. **Release 3:** PPE and equipment, environment, compliance register reviewed by a competent person, printed reports.
3. **Release 4:** AI drafting and trend assistance, always marked as a suggestion; it never approves, closes or certifies.

## Reference projects studied
Reviewed for features and workflows only. **No code, text or data from any of them is in AMNEX.**

| Project | Licence | What it informed or suggests |
|---|---|---|
| braedonsaunders/beaconhs | AGPL-3.0 | Copy an assessment; restricted days and authority notification. Later: PPE on assessments, signatures by role |
| pasupathy-manikam-jr/hse | MIT | Days since last LTI. Later: offline observations, permits with isolation and gas tests, review an assessment after a linked incident |
| Euchie23/HSEQ_Risk_Intel | MIT | Potential severity. Later: control effectiveness |
| safetibase/safetibase | AGPL-3.0 | Later: hazards placed on drawings or model, design-stage risk with client review |
| coreaxiskkdutt/ehsbase | MIT | Later: permit auto-expiry, controlled document levels |
| tanercetinkaya-hse/uae-hse-compliance-analysis-tool | MIT | Topic list for the Release 3 register. Its legal references are not validated and are not reused |
| SmartQHSE/hse-calculators, teekaysharma/VisualRiskAssessor | Not available (404 on 2027-01-02) | Nothing |

AGPL code served over a network would require offering M4OS's source under the same licence, so it is not used.
