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
| 6 | Rejected or revise/resubmit (chart series, not a tile) | Current drawings whose consultant group is REJECTED or REVISE_RESUBMIT | same | `rejected_or_resubmit` | 6 |
| 7 | Under consultant review (chart series, not a tile) | Current drawings whose consultant status is UNDER_REVIEW | same | `under_consultant_review` | 6 |
| 8 | Open RFIs | RFIs with status open, submitted, under_review or awaiting_clarification (the application's own list; drafts are not open) | `bi.open_rfis_issues` | `open_rfis` = COUNT(*) FILTER (WHERE item_type='RFI') | 8 |
| 9 | Overdue RFIs | Open RFIs with a due date before the query time | same | `overdue_rfis` | 4 |
| 10 | Open issues | Issues whose status is not resolved, closed or void | same | `open_issues` | 21 |
| 11 | Overdue issues | Open issues past their deadline; a date-only deadline counts to the end of its UTC day | same | `overdue_issues` | 10 |
| 12 | Critical issues | Open issues with priority `critical` | same | `critical_issues` | 4 |
| 13 | Import success rate and failure rate | Over **finished** batches (COMPLETED, PARTIAL, FAILED): share COMPLETED, and share FAILED. Batches still pending or processing are excluded from the rate and shown separately | `bi.import_activity` | `success_rate_pct`, `failure_rate_pct` (rounded to 0.1) | 66.7 % and 16.7 % |

Supporting measures: see section 5, which replaces the loose list that stood here in the first issue of this file.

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

## 5. Count reconciliation (corrected 26 Dec 2026)

The Phase 3 report said 22 tiles were reconciled but listed 23 values. Checked against `provision.py` (the dashboard definitions) and `independent-kpis.js`:

1. **Tiles (big-number charts): 22 distinct, 26 placements.** Four tiles are deliberately shown on two dashboards (Current drawings, Approved awaiting M4 release, Open RFIs, Open issues). Placements per dashboard: 01 = 10, 02 = 4, 03 = 4, 04 = 8.
2. **The 23rd value was "Open items" (29).** It is a saved metric used as the measure of two charts on dashboard 03, not a tile. It was in the independent list but is not one of the 22.
3. **Saved metrics: 30 in total** = 22 tile metrics + 5 chart-only supporting metrics (`open_items`, `rejected_or_resubmit`, `under_consultant_review`, `unknown_status`, `unassigned_items`) + 3 saved but unused (`imports_in_progress`, `all_projects`, `rows`).
4. **Omitted validation (found, now fixed in the script):** the first issue of this file gave staging values for rejected (6), under review (6) and unknown (3) without an independent query, and `unassigned_items` had none. `independent-kpis.js` now computes all four from the base tables. Values: 6, 6, 3 and 18, matching the scratch copy of the same synthetic data and the dashboard 03 table (unassigned 8 + 8 + 2). Those four are not yet re-run on the staging database itself; that needs the staging job, which needs the branch pushed (not authorised).
5. **No duplicated or wrongly counted tile.** Table 1 of section 2 numbers KPIs, not tiles: KPI 13 is two tiles (success and failure rate), KPIs 6 and 7 are chart series, and the tiles "All register drawings", "Superseded or withdrawn", "Overdue items", "Critical or high items", "Import batches", "Files processed", "Successful", "Partial", "Failed" and "Average processing seconds" are supporting tiles that have no KPI number. No dashboard metric was changed.

### 5.1 Tile register (22 tiles)

| Tile | Dashboards | Metric | Documented in | Independent value (staging, 25 Dec) |
|---|---|---|---|---|
| Active projects | 01 | `active_projects` | KPI 1 | 3 |
| Current drawings | 01, 02 | `current_drawings` | KPI 2 | 30 |
| Consultant approved | 01 | `consultant_approved` | KPI 3 | 15 |
| Approved, awaiting M4 release | 01, 02 | `approved_awaiting_release` | KPI 4 | 12 |
| M4 released | 01 | `m4_released` | KPI 5 | 3 |
| Open RFIs | 01, 03 | `open_rfis` | KPI 8 | 8 |
| Overdue RFIs | 01 | `overdue_rfis` | KPI 9 | 4 |
| Open issues | 01, 03 | `open_issues` | KPI 10 | 21 |
| Overdue issues | 01 | `overdue_issues` | KPI 11 | 10 |
| Critical issues | 01 | `critical_issues` | KPI 12 | 4 |
| All register drawings | 02 | `all_drawings` | supporting | 36 |
| Superseded or withdrawn | 02 | `superseded_or_withdrawn` | supporting | 6 |
| Overdue items | 03 | `overdue_items` | supporting (overdue RFIs + overdue issues) | 14 |
| Critical or high items | 03 | `critical_or_high_items` | supporting | 15 |
| Import batches | 04 | `import_batches` | supporting | 14 |
| Files processed | 04 | `files_processed` | supporting | 245 |
| Successful | 04 | `imports_success` | supporting | 8 |
| Partial | 04 | `imports_partial` | supporting | 2 |
| Failed | 04 | `imports_failed` | supporting | 2 |
| Success rate % | 04 | `success_rate_pct` | KPI 13 | 66.7 |
| Failure rate % | 04 | `failure_rate_pct` | KPI 13 | 16.7 |
| Average processing seconds | 04 | `avg_processing_seconds` | supporting | 180 |

### 5.2 Time-dependent values
Overdue RFIs, overdue issues and overdue items change as the clock passes deadlines. A reconciliation is valid only when the independent query and the dashboard are read within the same few minutes (the cache lifetime is 5 minutes). The scratch copy, built earlier, shows 11 and 15 for overdue issues and items for this reason.
