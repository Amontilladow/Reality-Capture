# Feature Verification Matrix: Reality Capture by M4OS

Status: DRAFT FOR OWNER APPROVAL. Date: 2 December 2026.

## How to read this

1. Classification values are PROPOSALS, not approvals. "Live", "Beta" and "Roadmap" only become public labels after the owner approves this table.
2. Evidence is limited to the repository (code, migrations, tests and the repo's own status documents, which are dated 28 to 30 September 2026). I have NOT verified what is running in production, and I cannot see Render, Cloudflare or the database from this session. Every "Live" below therefore needs the owner's confirmation against the production app.
3. Definitions. Live: works in production for real customers today. Beta: works but has known gaps, limited verification, or is limited to selected customers. Roadmap: not built, not production-ready, or internal only. Do not publish: must not appear on any public page.

## A. Claims already on the public site (the previous home page, which this branch preserves)

No new capability is claimed anywhere in this branch beyond this table.

| # | Public claim | Where it appears | Repo evidence | Proposed class | Owner action |
|---|---|---|---|---|---|
| A1 | 360° photos, photos and video registered to building, level and location | Home, Product | modules/captures, CapturesPage, Viewer360, mobile capture app; upload paths exercised live per LAUNCH_READINESS | Live | Confirm |
| A2 | BuildLens plays back how a location changed over time | Home, Product | modules/timeline, BuildLensTimelinePage ("Implemented" in CURRENT_STATUS) | Live | Confirm |
| A3 | Issues pinned to a drawing with an owner and deadline | Home, Product | modules/issues, IssuesPage, pins on FloorPlanViewer; live-tested by owner | Live | Confirm |
| A4 | Snags fixed, then verified on site | Home, Product | modules/snagging, SnaggingPage | Live | Confirm |
| A5 | RFIs answered, with drawing updates tracked | Home, Product | modules/rfis, RFI workflow migration 028 (revision field, external access) | Live, wording to confirm | Confirm that "drawing updates tracked" is accurate |
| A6 | Non-conformance reports: issued, responded to, confirmed by a different role | Home, Product | modules/qaqc (NCR record type), QaqcDetailPage | Live, wording to confirm | Confirm the "different role" rule is enforced |
| A7 | Risk Engine scores exposure from real signals; a person can assess or override | Home, Product | modules/risk with specs; RiskPage; the home gauge is labelled illustrative | Beta | Decide Live or Beta |
| A8 | Progress reports built from what happened on the project | Home, Product | modules/progress-reports, ProgressReportPage, token share link | Live | Confirm |
| A9 | Pinned to building, level and room | Brand panel | Floor plan Building/Level/Room picker, live-tested by owner | Live | Confirm |
| A10 | Linked to BIM elements | Brand panel | BIM viewer connected to pins and issues, re-tested live by owner. CURRENT_STATUS says the BIM viewer was not independently re-verified, and a known upstream limitation affects flat conduit/pipe rendering | Beta | Decide Live or Beta |
| A11 | Issues, RFIs and snags | Brand panel | See A3, A4, A5 | Live | Confirm |
| A12 | "Tracked against what was actually built" | Brand panel | Vague; no single feature maps to it | Rewrite or remove | Decide |
| A13 | "Capture / Analyze / Automate / Single source of truth" | Brand panel | "Analyze" and "Automate" have no specific verified feature behind them; "single source of truth" is a positioning phrase | Rewrite or remove | Decide |
| A14 | Accounts are created with a company signup code | Home, Product | SelfSignup page, signup code flow | Live | Confirm |
| A15 | Not photogrammetry or 3D scanning software; does not reconstruct 3D from photos or process laser scans | Home, Product (new wording in this branch) | No photogrammetry or point-cloud code found in the repo | Statement of scope | Confirm it is true |
| A16 | Audience: contractors and engineering teams (site engineers, BIM and coordination teams, project managers) | Home (new wording) | Product notes and positioning; not a feature | Positioning | Confirm |

## B. Modules that exist in the repo and are NOT claimed publicly

Held back until classified. Nothing in this section is on any public page.

| # | Module | Repo evidence | Proposed class | Notes |
|---|---|---|---|---|
| B1 | Drawings and floor-plan pins | modules/drawings, FloorPlanViewer | Live | Needed before "drawing management" copy |
| B2 | Drawing revision control | Revision columns exist (migrations 001, 015, 028); no verified supersede/latest-revision workflow found | Unverified: do not claim | Core to the SEO target; needs a feature walk-through |
| B3 | Site Drawing Hub | modules/site-drawings, SiteDrawingHubPage | Unverified | Needs a description of what it does |
| B4 | Document management | modules/documents, DocumentsPage, external share links | Live, to confirm | |
| B5 | Transmittals | modules/transmittals | Live, to confirm | |
| B6 | Submittals | modules/submittals | Live, to confirm | |
| B7 | QA/QC inspections (SOR, WIR, MIR) | modules/qa, modules/qaqc | Live or Beta | |
| B8 | BIM model viewing and IFC processing | modules/bim, apps/ifc-service | Beta | See A10 |
| B9 | AI Assistant | apps/ai-service; ANTHROPIC_API_KEY unset in render.yaml per CURRENT_STATUS | Beta or Roadmap | Depends on whether a key is configured in production |
| B10 | SharePoint integration | SharePointIntegrationPage | Unverified | |
| B11 | GIS preparation | apps/adm-gis-prep README: internal M4 Contracting tool, preliminary QC, "PROVISIONAL: NOT ADM-VALIDATED" | Roadmap or internal. Do not publish as a product feature | Public claims would overstate it |
| B12 | Workforce intelligence and time tracking | modules/workforce | Do not publish | Employee-monitoring features need legal and privacy review first |
| B13 | Native mobile capture app | apps/mobile; not store-listed; not device-tested | Roadmap publicly | |
| B14 | Browser extension | apps/browser-extension | Do not publish | |
| B15 | Public API and webhooks | modules/public-api, webhooks | Unverified | |
| B16 | WhatsApp notifications | Scaffolded but inert until Meta verification | Roadmap | |
| B17 | Email notifications | Invitation and reset emails need SMTP configured (Resend work was paused) | Unverified | |
| B18 | ISO 19650 or common data environment claims | No evidence | Do not claim | |
| B19 | Arabic or multi-language interface | No evidence | Do not claim | |

## C. Readiness context the owner should weigh before a public push

1. The repo's LAUNCH_READINESS document (updated September 2026) rates web SaaS "NOT READY" for private beta and public launch, citing a database-role isolation gap, no confirmed backup/restore, and no privacy policy, terms or support process. Marketing that drives public signups should follow the owner's own readiness decision, and a privacy policy and terms page will be needed on the public site.
2. Those documents may be out of date relative to production. Please confirm the current status.

## D. Approval

Owner to mark each row Approved, Changed (with the new class or wording) or Remove, then return it. Only approved rows will be used in Stage 3 content or as public Live, Beta or Roadmap labels.
