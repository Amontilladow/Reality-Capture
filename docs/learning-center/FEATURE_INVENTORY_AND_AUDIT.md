# Learning Center: Feature Inventory, Tutorial Audit and Video

Status date: 2026-12-02. Branch: `claude/learning-center-update`. Not merged, not deployed.
Source of truth: the application code and a running local build (same commit) with a synthetic tenant. Production (m4os.com) was not touched.

## 1. Result summary

1. Existing tutorials audited: 132 (13 categories, plus role guides for 232 company roles).
2. Existing tutorials edited: 7 articles in 5 files (getting-started, user-management, dashboard-projects, drawings-documents, faq): corrected log-out and sidebar wording, the "Project team" path, and notes that Documents, Transmittals and QA Inspections are not in the sidebar.
3. New tutorials written and checked against the running app: 20 (Site Drawing Hub 8, QA/QC 3, Reality Capture and BIM 5, Engineering Tools/GIS 2, My Workspace 2). New total: 152 articles, 18 categories.
4. Obsolete tutorials removed: 0.
5. Existing tutorials not walked step by step: the remainder. For those, every quoted UI label was machine-checked against source (117 articles; real mismatches verified by hand and fixed). They are classed "label-checked, not yet verified end to end". This is an explicit coverage gap, not a pass.
6. Video: 5:11, 1920x1080, H.264/AAC, English narration (offline Piper voice), English subtitles (soft track, SRT and WebVTT), 6 chapters.

## 2. Feature inventory (current app)

Project: Overview; Site drawings (Site Drawing Hub); Floor plans; Issues; QA/QC (NCR, SOR, WIR, MIR); RFIs; Snagging.
Reporting: Progress report; Reports; Risk; Calendar.
Reality capture: BIM models (IFC upload, 3D viewer); BuildLens captures; BuildLens timeline.
Engineering tools: GIS preparation (DXF checks, DRM/ADM profiles).
Other: AI assistant; My tasks; My saved items; Messages; Workforce; Settings (AI provider, Email; admin: Company settings, SharePoint); Help and training.
Hidden from navigation but routable: Submittals, Transmittals, QA Inspections, Documents. Subcontractors see only RFIs and "NCRs & SORs".

## 3. Feature to tutorial map

| Feature | Tutorials | Status |
|---|---|---|
| Site drawings | 8 in category "Site Drawing Hub" | New, verified in app |
| QA/QC records | 3 in "QA/QC" | New, verified in app |
| BIM models and viewer | 2 | New, verified in app |
| BuildLens captures, timeline | 2 | New, limited to what the pages state (no captures seeded) |
| GIS preparation | 2 | New, verified; statuses other than "Blocked" not observed |
| My tasks, calendar, saved items | 2 | New |
| Overview, navigation, getting started | existing | Edited |
| Issues, RFIs, Snagging, Floor plans, Reports, Risk | existing | Label-checked only |
| SharePoint, Workforce, Messages | existing | Label-checked only; recommend a follow-up pass |

## 4. Learning Center (route `/projects/help`)

Featured walkthrough with player; learning path with progress; recently viewed; topic cards with level, reading time and video flag; search over title, keywords, summary, category and body; detail pages with screenshots, practical example, completion toggle and Previous/Next; `?chapter=` deep-links seek the video. Progress is stored per user in browser storage. The page sits behind the existing authenticated route.

## 5. Video

Files in `apps/web/public/learning/`: `reality-capture-walkthrough.mp4` (20.5 MB), `.en.srt`, `.en.vtt`, poster JPG. Rebuild with `tools/learning-video` (see its README). Chapters: Introduction 0:04, Dashboard and navigation 0:28, Site drawings 1:11, Issues/RFIs/QA-QC 2:43, Models/GIS/reports 3:19, Getting help 4:31.
Sign-in happens behind the title card, so credentials never appear on screen. All data is synthetic.

## 5a. Task videos (added 2026-12-03)

| Video | Length | Embedded in |
|---|---|---|
| How to register a drawing | 1:19 | Registering a single drawing |
| How to import a drawing package | 1:21 | Importing a drawing package; Reviewing flagged imports |
| How to raise and close an NCR | 1:57 | Raising a QA/QC record; Responding, confirming and closing |
| How to run a GIS check | 1:15 | Running a GIS check |

Files are in `apps/web/public/learning/tasks/` (MP4, WebVTT, SRT, poster). They appear on each tutorial page, as a "Video" badge on cards, and in a "Task videos" section on the Learning Center home.
Accuracy notes: (1) Auto-read of drawing title blocks needs the AI provider, which was not available in the recording environment, so the video shows manual entry and says auto-fill may apply. (2) The app blocks a user from confirming their own NCR response; the test environment has one account, so the video shows that refusal and explains the rule instead of showing a closed NCR. The QA/QC tutorial now documents the rule. (3) The GIS sample file is a deliberately defective synthetic DXF, so its job ends "Blocked".
(4) In the import video the Review Queue shows "Nothing could be extracted", because title-block reading needs the AI provider that was unavailable in the recording environment; the narration only says drawings the system is unsure about wait in the queue.

## 6. QA executed

1. Web unit tests: 39 files, 224 tests, all passed (includes 19 Learning Center tests).
2. TypeScript: 0 errors. ESLint on changed files: clean. `vite build`: succeeded.
3. Runtime check at 1920x1080, 820x1180 and 390x844: landing, video metadata (duration 300.96 s, one subtitle track, no autoplay), no horizontal overflow, zero console errors, zero HTTP 4xx/5xx.
4. Search, open article, mark complete, Next navigation: passed (desktop). Play, captions showing, chapter seek: passed.
5. A design-rule test (8px spacing grid) failed on first run; fixed.
Not executed: automated end-to-end suite in CI, screen-reader audit, cross-browser (Chromium only), production check.

## 7. Known limitations

1. The video asset is public static content (served like other app assets), not access-controlled.
2. The BIM viewer fetches its worker from unpkg at runtime; the recording used a local shim because the sandbox blocks unpkg.
3. Video recorded from a local build of the same commit, not m4os.com.
4. Revision-history highlight is missing in the video (the history is shown and narrated).
5. BuildLens pages show empty states in the video (no captures were seeded).
6. Narration is synthetic (offline Piper voice); replace with a human recording if preferred.
7. Version 2 (2026-12-03) adds on-screen step captions and richer demo data (9 issues, 4 RFIs). The GIS job's package download highlight and the revision-history highlight are missing in the recording.

## 5b. Verification pass: Issues, Snagging and RFI (2026-12-03)

Method: each flow was walked against a local build of main with synthetic data, and the RFI actions were cross-checked in `RfiDetailPage.tsx` and `rfis.service.ts`.

Corrected:
1. Issues: Title, Deadline and Discipline are required (articles said Deadline and Discipline were optional). Button is "New issue", not "+ New issue". Evidence is added with "Attach a capture". Status is advanced with the "Move to" button through Open, Under review, Assigned, In progress, Waiting for information, Resolved, Closed. Edit, email, forward, reminder and PDF/Excel export live under "More actions".
2. Snagging: button is "New snag item"; submit label is "Create snag item"; building, level and room are cascading pickers.
3. RFI: button is "New RFI" and submit is "Create RFI"; Subject, Question and Discipline are required; new RFIs start as Open (no draft step; the Submit button only appears for legacy drafts); closing needs the "Closing as…" party; review uses "Submit for review", "Approve & close", "Reject" and "Send back".

Not verified or still open:
1. Snag fixed/verify and issue close: walked in 5e.
2. SharePoint and Workforce: articles added (see 5c).
3. The RFI Subcontractor register and external access: articles added (see 5d).

## 5c. SharePoint and Workforce tutorials (2026-12-03)

Added: "Connecting SharePoint to the Site Drawing Hub", "Using Workforce: your activity, schedule and time off", and "Workforce admin settings". Also corrected the Documents and FAQ statements that said no SharePoint integration exists (it exists for the Site Drawing Hub only).

Verified: the rendered Workforce tabs (My activity, My schedule, Team admin) and the SharePoint integration page copy, labels and buttons, in a local build.

Not verified: a real SharePoint connection, sync and conflict handling (needs a Microsoft tenant), Google Calendar connect, device-agent activity data, and screenshots. The articles describe these from on-screen text and code only. Reviewers with a tenant should confirm the SharePoint steps.

## 5d. Subcontractor RFI register and external access (2026-12-03)

Added "The two RFI registers: Main contractor and Subcontractor" and "Sharing an RFI with someone outside the platform". Verified in a local build: the landing cards, the Subcontractor register and its New RFI button, generating a Respond link for a Lead Design Consultant, the Active/expiry row with Revoke, and opening the generated link as a signed-out recipient (shows the RFI, question and a response box). The Review and Comment-only link variants and the revoked/expired messages were read from code only. Expiry default (14 days) comes from the API service.

## 5e. Close flows walked (2026-12-03)

Snag: created, "Mark as fixed" (status Fixed, logged in Activity), then "Verify" as the same user. The app refused: "You cannot verify a snag item you marked as fixed yourself -- a different person must sign off." The old article claimed the platform did not stop this; corrected. A successful verification by a second user was not exercised (the demo company has one user).

Issue: moved through Open, Under review, Assigned, In progress, Waiting for information and Resolved with the main "Move to" button. Closing is an item in the "Status" menu, shown as "Closed (needs evidence)" until evidence is attached. Evidence is added from existing captures ("Attach a capture"), and the demo project has no captures, so the final close was not completed. Articles corrected to match.
