# M4OS BI: executive KPI specification (staging pilot, Phase 3)

Status: specification for the four staging dashboards. Synthetic data only. Supersedes nothing in `BI_KPI_DEFINITIONS.md` (Phase 2), which remains valid; this file adds the executive set, the saved-metric names and the timestamp rules.

## 1. Principles

1. Consultant approval and M4 engineering release are separate measures and are never merged. A drawing is **M4 released** only when its current revision has `m4_release_status = 'RELEASED'` **and** an active (not invalidated) row exists in `drawing_release_records`. Approval alone never produces a release.
2. A KPI that cannot be calculated from the data is not shown (no estimates). The project manager field is absent from the schema, so no project-manager KPI exists.
3. Every KPI is a saved metric on its Superset dataset (one definition, reused by every chart) and has an independent validation query written against the base tables, run by `infrastructure/staging/independent-kpis.js`.
4. Counts of RFIs and issues are always taken per `item_type`; "open items" is only a sum of the two and is labelled as such.

## 2. KPI table

Sources are the `bi` views. "Metric" is the saved Superset metric name. Validation queries are in section 4; the staging result of each is in the Phase 3 report.

| # | KPI | Definition | Source view | Calculation (metric expression) | Staging value |
|---|-----|-----------|-------------|---------------------------------|---------------|
| 1 | Active projects | Projects whose status is `active` | `bi.projects` | `active_projects` = COUNT(*) FILTER (WHERE is_active) | 3 |
| 2 | Total current drawings | Register drawings whose current revision is not superseded and not withdrawn | `bi.drawing_register_status` | `current_drawings` = COUNT(*) FILTER (WHERE is_current) | 30 |
| 3 | Consultant-approved drawings | Current drawings whose consultant status is APPROVED, APPROVED_WITH_COMMENTS or APPROVED_FOR_CONSTRUCTION | same | `consultant_approved` = COUNT(*) FILTER (WHERE is_current AND consultant_approved) | 15 |
| 4 | Approved, awaiting M4 release | Consultant-approved current drawings that are not M4 released | same | `approved_awaiting_release` = COUNT(*) FILTER (WHERE is_current AND consultant_approved AND engineering_release <> 'RELEASED') | 12 |
| 5 | M4-released drawings | Current drawings with `RELEASED` status and an active release record | same | `m4_released` = COUNT(*) FILTER (WHERE is_current AND engineering_release = 'RELEASED') | 3 |
| 6 | Rejected or revise/resubmit | Current drawings whose consultant group is REJECTED or REVISE_RESUBMIT | same | `rejected_or_resubmit` | 6 |
| 7 | Under consultant review | Current drawings whose consultant status is UNDER_REVIEW | same | `under_consultant_review` | 6 |
| 8 | Open RFIs | RFIs with status open, submitted, under_review or awaiting_clarification (the application's own list; drafts are not open) | `bi.open_rfis_issues` | `open_rfis` = COUNT(*) FILTER (WHERE item_type='RFI') | 8 |
| 9 | Overdue RFIs | Open RFIs with a due date before the query time | same | `overdue_rfis` | 4 |
| 10 | Open issues | Issues whose status is not resolved, closed or void | same | `open_issues` | 21 |
| 11 | Overdue issues | Open issues past their deadline; a date-only deadline counts to the end of its UTC day | same | `overdue_issues` | 10 |
| 12 | Critical issues | Open issues with priority `critical` | same | `critical_issues` | 4 |
| 13 | Import success rate and failure rate | Over **finished** batches (COMPLETED, PARTIAL, FAILED): share COMPLETED, and share FAILED. Batches still pending or processing are excluded from the rate and shown separately | `bi.import_activity` | `success_rate_pct`, `failure_rate_pct` (rounded to 0.1) | 66.7 % and 16.7 % |

Supporting measures used on the dashboards: all register drawings (36), superseded or withdrawn (6), unknown status (3), overdue items (14), critical or high items (15), unassigned items, import batches (14), files processed (245), average processing seconds (180).

Engineering backlog is shown as a breakdown by project (open RFIs, open issues, overdue items). It is deliberately not collapsed into one number, because the three parts are different units of work.

## 3. Timestamps (refresh rules)

| Timestamp | Meaning | Where it comes from |
|-----------|---------|---------------------|
| Query execution timestamp | The moment the SQL ran in PostgreSQL | `query_executed_at` (`bi.data_freshness`) and `reported_at` on every other view, both `now()` |
| Cached dashboard timestamp | The query time of the result being shown. A cached result carries the `query_executed_at` of the run that filled the cache, so an old result displays its own old time. Superset also labels a cached chart "Cached" | Same column; cache lifetime is 5 minutes (`CACHE_SECONDS`) |
| Last successful reporting refresh | The newest successful query behind a dashboard. With no scheduled refresh job in this phase, it equals the query time shown in the "Data as of" panel. Source activity times (`latest_drawing_change`, `latest_rfi_change`, `latest_issue_change`, `latest_import_batch`) are shown beside it so staleness of the **data** is visible separately from staleness of the **query** | `bi.data_freshness` |

Every dashboard has a "Data as of (query time)" panel and a note stating the cache lifetime. No dashboard auto-refreshes; refresh is manual (the refresh icon forces a new query).

## 4. Validation queries

Run as the database owner under the application bypass flag, against base tables only (not the `bi` views). Full text: `infrastructure/staging/independent-kpis.js`. Pattern (pilot company `P`):

- Current drawings: `site_drawings d LEFT JOIN site_drawing_revisions rv ON rv.id = d.current_revision_id`, current = NOT (d.current_is_superseded OR rv.is_superseded) AND coalesce(rv.workflow_status, d.current_workflow_status) NOT IN ('SUPERSEDED','WITHDRAWN').
- Approved: current AND status IN the three approved values. Released: current AND `rv.m4_release_status = 'RELEASED'` AND EXISTS (`drawing_release_records` r WHERE r.revision_id = d.current_revision_id AND r.invalidated_at IS NULL). Awaiting = approved AND NOT released.
- Open RFIs / overdue: `rfis` with the four open statuses; overdue = `due_date < now()`.
- Open issues / overdue / critical: `issues` with status NOT IN (resolved, closed, void); overdue uses end-of-day for date-only deadlines; critical = priority 'critical'.
- Imports: `site_drawing_import_batches`; rates over status IN (COMPLETED, PARTIAL, FAILED).
- Active projects: `projects` with status 'active'.

Acceptance rule: a dashboard figure passes only when it equals the independent value exactly.
