# Feature Verification Matrix v2: Reality Capture by M4OS

Status: DRAFT FOR OWNER APPROVAL. Updated 2 December 2026 after the owner's decisions.

## 1. Rules applied

1. Repository evidence is not proof of production readiness.
2. Live means verified end-to-end in the deployed product. Beta means functional but under testing or with limitations. Roadmap means not yet available to users. Do not publish means internal, experimental, unvalidated or unsuitable for public marketing.
3. No feature may be marked Live without production test evidence naming the exact workflows verified.
4. Owner priorities: (a) drawing revision control is not marketed as a complete workflow until verified; (b) GIS Prep stays internal/beta until its ADM workflow is validated; (c) workforce tracking never appears in public marketing.

## 2. Honest current state

NO feature currently qualifies as Live under rule 2. I have no production access (no signed-in browser session, no production credentials, and I did not run any test against production), so no production test evidence exists in this document. The only evidence is:

1. Repository code, migrations and unit tests, plus the repo's own status documents dated 28 to 30 September 2026.
2. Owner-reported live testing recorded earlier in the project (5 November 2026): project phase, pin move, pin delete (archive), the Building/Level/Room floor-plan picker, Captures page filters, and the BIM viewer connected to pins and issues. This is informal and unrecorded, so it is listed as "owner-reported" and does not meet the evidence standard in section 4.

Therefore every row below is "Unverified" with a candidate class. Rows move to Live only when section 4 evidence is attached.

## 3. Matrix

Current class = what may be said publicly today. Candidate = class expected once verified.

### 3.1 Claims on the public pages in this branch

| # | Claim as worded in the branch | Current class | Candidate | Evidence today | Required before public Live label |
|---|---|---|---|---|---|
| A1 | 360° photos, photos and video registered to building, level and location | Unverified | Live | Code: modules/captures, Viewer360, mobile app. Owner-reported: Captures filters and picker working | Workflow W1 |
| A2 | BuildLens plays back how a location changed over time | Unverified | Live or Beta | Code: modules/timeline, BuildLensTimelinePage | Workflow W2 |
| A3 | Issues pinned to a drawing with owner and deadline | Unverified | Live | Code: modules/issues. Owner-reported: pin move/delete | Workflow W3 |
| A4 | Snags fixed, then verified on site | Unverified | Live | Code: modules/snagging | Workflow W4 |
| A5 | RFIs raised against a drawing, then answered (wording softened in this branch from "drawing updates tracked", see 3.3) | Unverified | Live | Code: modules/rfis, migration 028 | Workflow W5 |
| A6 | NCR: issued, responded to, confirmed by a different role | Unverified | Live or Beta | Code: modules/qaqc | Workflow W6 including the negative test |
| A7 | Risk Engine scores exposure; a person can assess or override | Unverified | Beta | Code: modules/risk; the home gauge is labelled illustrative | Workflow W7 |
| A8 | Progress reports from project data | Unverified | Live | Code: modules/progress-reports | Workflow W8 |
| A9 | Pinned to building, level and room | Unverified | Live | Owner-reported picker test | Workflow W3 |
| A10 | Linked to BIM elements | Unverified | Beta | Owner-reported viewer-to-pin test. Repo notes an upstream rendering limitation for flat conduit and pipe geometry and that the viewer was not independently re-verified | Workflow W9 |
| A14 | Accounts need a company signup code | Unverified | Live | Code: SelfSignup | Workflow W10 |
| A15 | Not photogrammetry or 3D scanning software | Scope statement | n/a | No such code in the repo | Owner confirms the statement |
| A16 | For contractors and engineering teams | Positioning | n/a | None | Owner confirms |
| A12/A13 | Brand-panel phrases "Tracked against what was actually built", "Analyze / Automate / Single source of truth" | Unverified | Rewrite or remove | No specific feature | Owner decides. Recommendation: remove "Analyze" and "Automate" until backed by a verified feature |

### 3.2 Modules not claimed publicly

| # | Module | Current class | Notes |
|---|---|---|---|
| B1 | Drawings and floor-plan pins | Unverified | Candidate Live via W3 |
| B2 | Drawing revision control | Do not publish as a workflow | Revision columns exist (migrations 001, 015, 028) but no verified supersede/latest-revision workflow was found. May be described only as "revision" fields on records once verified, never as a complete workflow |
| B3 | Site Drawing Hub | Unverified | Needs a description |
| B4 to B6 | Documents, Transmittals, Submittals | Unverified | Need workflows before any claim |
| B7 | QA/QC inspections (SOR, WIR, MIR) | Unverified | |
| B8 | BIM and IFC processing | Beta candidate | See A10 |
| B9 | AI Assistant | Beta or Roadmap | CURRENT_STATUS states the Anthropic key was unset in render.yaml; confirm production state |
| B10 | SharePoint integration | Unverified | |
| B11 | GIS preparation | Do not publish | Internal tool, provisional, "NOT ADM-VALIDATED" in its own README. Stays internal/beta until the intended ADM workflow is validated |
| B12 | Workforce intelligence, time tracking | Do not publish | Never in public marketing |
| B13 | Native mobile app | Roadmap | Not store-listed, not device-tested |
| B14 | Browser extension | Do not publish | |
| B15 | Public API, webhooks | Unverified | |
| B16 | WhatsApp notifications | Roadmap | Inert until Meta verification |
| B17 | Email notifications | Unverified | Needs SMTP configured |
| B18 | ISO 19650, common data environment | Do not publish | No evidence |
| B19 | Arabic or multi-language interface | Do not publish | No evidence |

### 3.3 Copy changes made in this branch because of these rules

1. The RFI line changed from "Answered, with drawing updates tracked" to "Raised against a drawing, then answered", so the public page no longer implies a revision-tracking workflow.
2. No other public claim was added. Nothing about GIS, workforce, document control, revision control or AI is on any public page.

### 3.4 Pre-deployment gate

Even though the remaining claims were already public on the previous home page, the owner's rule is "do not publish unverified claims". Recommendation: before this branch is deployed, either complete workflows W1 to W10 (or the subset the owner chooses) and attach evidence, or approve in writing that the previously public wording may stay as is until verification completes, or remove the unverified items from the page.

## 4. Production verification protocol

Run in production (or a production-equivalent environment) with a dedicated test company and test project, not customer data. For each workflow record: date and time, tester, environment URL, account role, record IDs, screenshots (or screen recording) of each step, and the result per step. A workflow passes only if every step passes.

W1 Capture. (1) Sign in as a field user. (2) Create or open a project with Building, Level and Room. (3) Upload one 360° photo, one standard photo and one video to a chosen Room. (4) Confirm each shows the correct location on the Captures page and opens (360° viewer for the 360° photo). (5) Filter Captures by Building, Level and Location and confirm results. (6) Reload and confirm persistence. (7) Confirm a user from another company cannot see them.

W2 BuildLens. (1) Create two captures of the same location on different dates. (2) Open the BuildLens timeline for that location. (3) Confirm both appear in date order and play back.

W3 Issues and pins. (1) Open a floor plan. (2) Drop a pin, create an issue with an owner and a deadline. (3) Confirm the owner sees it in My Tasks and receives the configured notification. (4) Move the pin, archive the pin, and confirm the issue behaves as designed. (5) Export the issues list (PDF and XLS). (6) Close the issue.

W4 Snags. (1) Raise a snag on a plan location. (2) Mark it fixed. (3) Verify it as a different user. (4) Confirm status history.

W5 RFIs. (1) Raise an RFI against a drawing. (2) Assign and answer it. (3) Open the external share link while signed out and confirm only that RFI is visible. (4) Generate the PDF. Drawing-revision tracking is verified only if the owner wants that claim, with its own steps recorded.

W6 NCR. (1) Issue an NCR. (2) Respond as the responding role. (3) Confirm as a different role. (4) Negative test: attempt to confirm as the same user who responded and confirm it is refused. (5) Generate the PDF.

W7 Risk Engine. (1) Create the signals the engine uses on a test project. (2) Confirm the score updates. (3) Override the score as a person and confirm the override is recorded. (4) Record any AI quota or key dependency.

W8 Progress report. (1) Generate a report for a test project. (2) Create the share link and open it signed out. (3) Confirm no data from other projects appears.

W9 BIM. (1) Upload a test IFC model. (2) Confirm processing reports SUCCESS, PARTIAL or FAILED accurately. (3) Open the viewer, search an element, raise an issue from it. (4) From that issue, jump to the element. (5) Link a pin to an element and jump from the pin. Record models with known rendering limits.

W10 Signup. (1) Create an account with a valid company signup code. (2) Confirm the pending-approval gate blocks all real access. (3) Approve as an admin and confirm access. (4) Confirm an invalid code is refused.

## 5. Approval

Owner marks each row Approved, Changed or Remove. Only rows with attached section 4 evidence move to Live. Until then none may carry a Live label.
