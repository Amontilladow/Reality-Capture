# BI KPI definitions

## KPI definitions (consultant approval versus M4 engineering release)

Source columns are the real ones from migrations 072/075/133/137. Two separate business events, never merged:

| Event | Database field | Meaning |
|---|---|---|
| Consultant approval | `site_drawing_revisions.workflow_status` (shown as `consultant_status`) | The consultant's review result. "Approved" = APPROVED, APPROVED_FOR_CONSTRUCTION or APPROVED_WITH_COMMENTS (the same test migration 137 uses in `edar_is_consultant_approved`). |
| M4 engineering release | `site_drawing_revisions.m4_release_status` = RELEASED, confirmed by an active row in `drawing_release_records` (`invalidated_at IS NULL`) | M4's own authorisation. Migration 137 refuses RELEASED without that record, and a consultant status change on a released revision invalidates the release. |

`lifecycle_stage` (one value per drawing, for the dashboard): SUPERSEDED_OR_WITHDRAWN, M4_RELEASED, CONSULTANT_APPROVED_AWAITING_M4_RELEASE, REJECTED_OR_RESUBMIT, UNDER_CONSULTANT_REVIEW, UNKNOWN, in that order of precedence.

| KPI | SQL on the BI view | Staging result |
|---|---|---|
| Current drawings | `count(*) filter (where is_current)` with `document_category='SITE_DRAWING'` | 30 |
| Consultant approved | `... and consultant_approved` | 15 |
| Approved with comments (inside the 15) | `consultant_group = 'CONSULTANT_APPROVED_WITH_COMMENTS'` | see report |
| Released for construction by M4 | `... and engineering_release = 'RELEASED'` | 3 |
| Approved but not yet released | `... and consultant_approved and engineering_release <> 'RELEASED'` | 12 |
| Rejected / revise and resubmit | `consultant_group = 'REJECTED'` / `'REVISE_RESUBMIT'` | 3 / 3 |
| Under consultant review | `consultant_status = 'UNDER_REVIEW'` | 6 |
| Superseded or withdrawn | `not is_current` | 6 |
| Open RFIs / overdue RFIs | `item_type='RFI'` (and `is_overdue`) on `bi.open_rfis_issues`; open = open, submitted, under_review, awaiting_clarification | 8 / 4 |
| Open issues / critical issues | `item_type='ISSUE'`; open = not resolved, closed or void; critical = `priority='critical'` | 21 / 4 (4 computed on the identical rehearsal copy of the data; the staging run itself printed 21 open issues and 11 critical-or-high) |

Not available from the three views: total active projects and project-level bottleneck ranking need the project dimension (a small fourth view, `bi.projects`, is proposed for approval). Never count RFIs and issues together without `item_type`.
