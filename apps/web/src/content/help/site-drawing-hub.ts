import type { HelpArticle } from './types';

// Site Drawing Hub (Project > Site drawings). Every label, button name, status
// and rule below was checked against the running application at commit
// 76602ba (SiteDrawingHubPage.tsx, RegisterSiteDrawingModal.tsx,
// SiteDrawingDetailDrawer.tsx, ImportDrawingsModal.tsx,
// ImportActivityModal.tsx, OrgMappingsModal.tsx, site-drawing-workflow.ts and
// site-drawings.controller.ts). Screenshots are taken from that same build.
// This category is separate from "Floor Plans & Pinpoints": Floor plans is the
// Issue/Snag pin workflow; the Site Drawing Hub is the controlled drawing
// register.

export const siteDrawingHubArticles: HelpArticle[] = [
  {
    slug: 'understanding-the-site-drawing-hub',
    category: 'site-drawing-hub',
    title: 'Understanding the Site Drawing Hub',
    summary: 'The project drawing register: find the latest valid drawing, see its status, and open it.',
    difficulty: 'beginner',
    videoChapter: 'drawings',
    keywords: ['drawing register', 'site drawings', 'hub', 'latest drawing', 'gfc', 'document control'],
    whatItDoes:
      'The Site Drawing Hub is the Site Drawings part of the Projects Documents Hub: the project\'s drawing register. Each drawing has a drawing number, a title, a current revision, the consultant\'s status (Code A, B, C, UR or D) and a separate M4 Engineering release status. The construction team may only use drawings that are released for construction. The Hub also has a tab for each other document type: materials, calculations and method statements.',
    whenToUse:
      'Open it before you issue a drawing to site, before you start work from a drawing, and whenever someone asks "is this the latest revision?".',
    whoCanUse:
      'Every project member can search, filter, open and export the register. Registering, importing and changing status are open to project members; deleting drawings requires the "manage project records" permission.',
    requiredPermissions: 'Viewing: any project member. Deleting a drawing or an import log entry: Technical Coordinator, Project Lead, or manage_project_records. Actions you may not use are not shown.',
    prerequisites: ['You are a member of the project.', 'At least one drawing has been registered or imported (otherwise the register is empty).'],
    screenshots: [
      {
        file: 'sdh-register.jpg',
        alt: 'The Site drawing hub with the Register overview tiles and the drawing table',
        caption: 'The Site Drawings register. The tiles summarise the register; the table lists every drawing.',
      },
    ],
    steps: [
      'Open the project and select "Projects Documents Hub" in the left sidebar. It opens on Site Drawings.',
      'Read the "Register overview" tiles: Total drawings, Consultant approved (Code A or B, released or not), Superseded, Under review, Requiring attention, Newly received (7d) and Revision activity (7d).',
      'Use the search box ("Search drawing number, title…") and the filters Discipline, Building / zone, Floor / level, Subcontractor and Workflow status to narrow the table. Select "Reset filters" to clear them.',
      'Read each row: Drawing No., Title (with building and level underneath), Discipline, Originator, Subcontractor, Rev., Status, Source, Last verified and Offline.',
      'Select a row to open the drawing. See "Opening a drawing and checking its revisions".',
    ],
    howToTrackProgress:
      'A warning triangle next to a status means "Under Review" or "Status Unknown": the drawing is not yet approved, so do not build from it. The "Requiring attention" tile counts these.',
    practicalExample:
      'A site engineer on Marina Heights Tower is about to set out the Level 1 slab. She opens the Projects Documents Hub, searches "slab", and sees MHT-S-102 (Ground Floor, released for construction) and MHT-S-103 (Level 1, Code A but pending engineering review). Because MHT-S-103 is not released yet, she does not set out from it and asks the Technical Manager when it will be.',
    commonMistakes: [
      'Building from a drawing because the consultant gave it Code A or Code B. It must also show "Released for Construction" by M4 Engineering.',
      'Looking in "Floor plans" for the drawing register. Floor plans is for placing Issue and Snag pins; the controlled register is the "Projects Documents Hub".',
      'Assuming a "Final" or "As-Built" document is the current construction drawing. Those classifications are never shown as "Valid for site use" even when approved.',
    ],
    troubleshootingSteps: [
      { problem: 'The table says "No drawings match the current filters."', likelyCause: 'A filter or search term is still active.', fix: 'Select "Reset filters" at the right of the filter bar.' },
      { problem: 'A banner says the source is unreachable and data may be out of date.', likelyCause: 'The drawing source cannot be contacted right now.', fix: 'Treat the data as possibly out of date, check the "Last verified" column, and try again later.' },
    ],
    relatedSlugs: ['registering-a-drawing', 'understanding-drawing-status-and-revisions', 'opening-a-drawing-and-checking-revisions'],
  },
  {
    slug: 'registering-a-drawing',
    category: 'site-drawing-hub',
    title: 'Registering a single drawing',
    summary: 'Upload one PDF drawing, check the auto-filled details and add it to the register.',
    difficulty: 'beginner',
    videoChapter: 'drawings',
    keywords: ['register a drawing', 'upload drawing', 'pdf', 'drawing number', 'revision', 'auto-fill'],
    whatItDoes:
      'Registering adds one drawing and its first revision to the register. After you upload the PDF, the system tries to read the drawing number, title, revision, date and discipline from the title block and fills the form for you.',
    whenToUse: 'Use it for a single new drawing. For many drawings at once, use "Import package" instead.',
    requiredPermissions: 'Engineering and document control staff, the Project Lead, and anyone given the manage_project_records permission on the project. Others do not see this action.',
    prerequisites: ['A drawing as a PDF file (only PDF is accepted in this dialog).', 'The drawing number, title and revision (the form needs all three).'],
    screenshots: [
      {
        file: 'sdh-registerdlg.jpg',
        alt: 'The Register a drawing dialog',
        caption: 'The "Register a drawing" dialog before a PDF has been added.',
      },
    ],
    steps: [
      'Open the Projects Documents Hub, open the "More" menu at the top right and select "Register a drawing".',
      'Drag a PDF into the drop area, or select it to browse. The file uploads straight away.',
      'Wait for the message "Fields auto-filled from the drawing. Check them before registering." If auto-fill fails you will see "Auto-fill failed, but the file uploaded fine. Fill in the fields below manually."',
      'Check Drawing number, Revision and Title. These three are required. If the number is already used in this project, the form tells you and blocks registration, because drawing numbers must be unique.',
      'Complete the optional fields: Discipline, Building / zone, Floor / level, Originator, Responsible subcontractor, Issue date. Leave Originator and Responsible subcontractor blank to use the project\'s organization mapping.',
      'Choose the Workflow status. New drawings start as "Under Review". Do not choose an approved status unless you hold the approval.',
      'Select "Register drawing". The dialog closes and the drawing appears in the table.',
    ],
    infoToEnter: ['Drawing number (required, unique in the project)', 'Revision (required)', 'Title (required)', 'Discipline, Building / zone, Floor / level, Originator, Responsible subcontractor, Issue date, Workflow status (optional)'],
    afterSubmission: 'The drawing appears in the register with its first revision. The register overview tiles update.',
    commonMistakes: [
      'Trusting auto-fill without checking it. Always compare the number, title and revision with the title block.',
      'Uploading a file that is not a PDF. Other file types are rejected in this dialog.',
      'Marking a drawing "Approved for Construction" at registration when it has not been approved by the responsible party.',
    ],
    troubleshootingSteps: [
      { problem: 'The upload shows an error.', fix: 'Use "Try again" in the red message. The same file is retried without browsing for it again.' },
      { problem: '"Register drawing" is greyed out.', likelyCause: 'The upload or auto-fill is still running, a required field is empty, or the drawing number already exists.', fix: 'Wait for the upload to finish, fill the three required fields and use a unique drawing number.' },
    ],
    practicalExample:
      'The structural subcontractor sends MHT-S-101 "Foundation Plan – Tower A", revision C. The document controller drops the PDF into the dialog, confirms the auto-filled number, title and revision against the title block, sets Discipline "Structural", Building "Tower A", Level "Basement 1" and the status "Approved for Construction" received from the engineer, then selects "Register drawing".',
    relatedSlugs: ['understanding-the-site-drawing-hub', 'importing-a-drawing-package', 'understanding-drawing-status-and-revisions'],
  },
  {
    slug: 'importing-a-drawing-package',
    category: 'site-drawing-hub',
    title: 'Importing a drawing package (ZIP, RAR or PDF)',
    summary: 'Upload a whole package from Aconex, Procore or another source and let the system match every drawing.',
    difficulty: 'intermediate',
    videoChapter: 'drawings',
    keywords: ['import', 'bulk upload', 'zip', 'rar', 'package', 'aconex', 'procore', 'import activity'],
    whatItDoes:
      'Import package uploads a ZIP or RAR archive (hundreds of drawings) or a single PDF. Each drawing is matched against the register: new drawings, new revisions, duplicates and conflicts are identified automatically. Nothing is auto-approved: every imported revision starts unreviewed.',
    whenToUse: 'Use it when you receive a transmittal package or an export from another document system.',
    requiredPermissions: 'Engineering and document control staff, the Project Lead, and anyone given the manage_project_records permission on the project. Others do not see the button. Deleting an import log entry: Technical Coordinator, Project Lead, or manage_project_records (it never deletes the drawings that were created).',
    prerequisites: ['A .zip, .rar or .pdf file of up to 500 MB. Other formats such as .7z are rejected: extract them and upload the PDFs, or re-save as .zip.', 'Know which source system the package came from.'],
    steps: [
      'Open the Projects Documents Hub on Site Drawings and select "Import package".',
      'Drop the file into the dialog "Import drawing package", or select it to browse.',
      'Choose the "Source system". When you re-import a later package of the same drawings, pick the same source, otherwise the drawings are added as new drawings instead of new revisions.',
      'Select "Start import". A progress bar shows the upload.',
      'The "Import activity" window opens on the Batches tab. Each batch shows a status: Pending, Processing, Completed, Completed with errors or Failed.',
      'Open the Review tab to resolve any drawing flagged "Needs review" or "Conflict". See "Reviewing flagged imports".',
    ],
    afterSubmission: 'Processing runs in the background. The "Import activity" button shows the number of items waiting for review.',
    commonMistakes: [
      'Choosing a different source system on a re-import, which creates duplicates instead of new revisions.',
      'Assuming imported drawings are approved. Every imported revision starts unreviewed and must have its status set.',
      'Closing the browser during the upload. The error message says "Nothing was imported", so start the import again.',
    ],
    troubleshootingSteps: [
      { problem: 'The file is rejected as unsupported.', fix: 'Only .zip, .rar and .pdf are accepted. Extract password-protected or .7z archives and upload the PDFs, or re-save as .zip.' },
      { problem: 'A batch shows "Failed".', fix: 'Open Import activity > Batches, check the batch, delete the log entry if needed (drawings already created are kept) and start the import again.' },
    ],
    practicalExample:
      'The PMC sends a transmittal ZIP with 120 architectural drawings. The document controller selects "Import package", drops the ZIP, picks the same source system used for the previous package, and selects "Start import". When the batch shows "Completed", she opens the Review tab and clears the drawings flagged "Needs review".',
    relatedSlugs: ['reviewing-flagged-imports', 'registering-a-drawing', 'understanding-drawing-status-and-revisions'],
  },
  {
    slug: 'reviewing-flagged-imports',
    category: 'site-drawing-hub',
    title: 'Reviewing flagged imports',
    summary: 'Correct or confirm drawings whose details could not be read with confidence, and decide revision or new drawing.',
    difficulty: 'intermediate',
    videoChapter: 'drawings',
    keywords: ['review queue', 'needs review', 'conflict', 'confirm as new revision', 'split into a new drawing'],
    whatItDoes:
      'When the extraction cannot read a drawing\'s number, title or revision with confidence, or a drawing conflicts with one already in the register, it is placed in a review queue. You correct the details and confirm them, with a written note.',
    whenToUse: 'After an import, whenever the "Import activity" button shows a number in brackets.',
    requiredPermissions: 'Engineering and document control staff, the Project Lead, and anyone given the manage_project_records permission on the project. Others can see the queue but not resolve it.',
    steps: [
      'Select "Import activity" (the number in brackets is the count of items waiting).',
      'Open the Review tab.',
      'For each item check the Drawing number, Title and Revision against the drawing itself, and correct them where needed.',
      'Where the item matches an existing drawing, decide: "Confirm as new revision" (it is a genuine new revision of the matched drawing) or "Split into a new drawing" (it is a different drawing).',
      'Write the "Review notes (required)", for example "Confirmed against the title block."',
      'Select the confirm button. The item leaves the queue.',
    ],
    commonMistakes: ['Confirming without comparing against the drawing\'s title block.', 'Leaving the review notes empty. They are required and form part of the audit trail.'],
    relatedSlugs: ['importing-a-drawing-package', 'understanding-drawing-status-and-revisions'],
  },
  {
    slug: 'understanding-drawing-status-and-revisions',
    category: 'site-drawing-hub',
    title: 'Drawing statuses, GFC and superseded revisions',
    summary: 'What each status means, which drawings are valid for site use, and what "Superseded", "Current revision" and "Valid for site use" mean.',
    difficulty: 'beginner',
    videoChapter: 'drawings',
    keywords: ['status', 'approved for construction', 'gfc', 'superseded', 'current', 'under review', 'withdrawn', 'status unknown', 'as-built'],
    whatItDoes:
      'Every Site Drawing revision carries two statuses that are never merged: the consultant\'s status, shown as a code, and the M4 Engineering release status. Only a current revision that M4 Engineering has released is cleared for construction. A consultant\'s Code A or Code B does not release a drawing by itself.',
    whenToUse: 'Whenever you need to decide whether a drawing can be issued to site.',
    steps: [
      'Check the M4 Engineering status first. "Released for Construction" is cleared for construction, and the PDF carries the green M4 ENGINEERING RELEASED stamp.',
      'Any other M4 Engineering status (Pending Engineering Review, Under Engineering Review, Under Rectification, Pending Final Verification, On Hold, Review Required) means not released. The construction team can view the drawing with an amber PENDING REVIEW stamp but cannot download it.',
      'Code A: approved by the consultant. Code B: approved by the consultant with comments. Both still need the M4 Engineering release.',
      'Code C: revise and resubmit. Code UR: under review. Code D: rejected. None of these can be released.',
      'Superseded: a later revision has replaced it. You can still view it, but it can no longer be downloaded.',
    ],
    reviewEditApproveClose:
      'Open the drawing and select a status under "Set status:". For many drawings at once, select the checkboxes and use "Set status" at the top of the table; you are asked to confirm.',
    commonMistakes: [
      'Working from the wrong revision. Check that it shows both "Current revision" and "Valid for site use" in the Revision history tab. A site drawing shows "Valid for site use" only once M4 Engineering has released it.',
      'Confusing document classification with status. "Final" and "As-Built" documents can be approved but are never shown as "Current construction".',
    ],
    relatedSlugs: ['opening-a-drawing-and-checking-revisions', 'understanding-the-site-drawing-hub'],
  },
  {
    slug: 'opening-a-drawing-and-checking-revisions',
    category: 'site-drawing-hub',
    title: 'Opening a drawing, adding a revision and reading the history',
    summary: 'Open the PDF, see every revision and who changed what, add a new revision and watch a drawing.',
    difficulty: 'beginner',
    videoChapter: 'drawings',
    keywords: ['revision history', 'add revision', 'open pdf', 'notify me', 'audit trail', 're-extract', 'edit', 'download'],
    whatItDoes:
      'The drawing window shows the current revision and status, a Viewer tab with the PDF, and a "Revision history" tab listing every revision with its status and a "Current revision" or "Superseded" badge.',
    requiredPermissions: 'Actions you may not use are not shown. Opening and "Notify me": any project member. Adding a revision and setting a status: engineering and document control staff, the Project Lead, and anyone given the manage_project_records permission on the project. "Delete drawing": Technical Coordinator, or manage_project_records (or Project Lead). "Edit" (number, title, revision, discipline, originator, zone, level, subcontractor): Construction Team, Technical Coordinator, Technical Manager, Company Admin and Super Admin, or manage_project_records. Discipline is read from the drawing number (the letters after SD, e.g. CW or ST) and the originator is the user who uploaded it. "Download PDFs (ZIP)": tick up to 25 drawings in the list and download the current revision of each as one ZIP (same people as Download PDF). "Download PDF" (current revision only): Technical Coordinator, Technical Manager, Company Admin and Super Admin, any status; the Construction Team, approved copies only (Code A or B, PDF). The downloaded file carries the same status stamp as the viewer, plus the date the revision was uploaded; the original in storage is unchanged.',
    screenshots: [
      {
        file: 'sdh-detail.jpg',
        alt: 'The drawing window for MHT-S-101 showing status buttons and the Viewer tab',
        caption: 'The drawing window: status, actions, Set status buttons, Viewer and Revision history tabs.',
      },
    ],
    steps: [
      'In the register, select the drawing\'s row. The drawing window opens.',
      'Read the header: Drawing No., Revision, Status, Source and Last verified.',
      'Select "Open PDF" on the Viewer tab to view the drawing in the browser.',
      'Select the "Revision history" tab to see every revision, its status and the "Current revision" or "Superseded" badge.',
      'To issue a new revision, select "Add revision". Drop the new revision\'s PDF into the window (required), enter the Revision (required), optionally the Issue date, choose the Workflow status and select "Add revision" again to save. The new revision supersedes the current one.',
      'Select "Notify me" to be told about revisions and status changes for this drawing; select it again to mute.',
      'Use "Edit" to correct the drawing number, title or current revision, and "Re-extract" to re-read the details from the stored PDF.',
    ],
    afterSubmission: 'The previous revision is marked Superseded. It stays visible in the history for the audit trail.',
    commonMistakes: [
      'Using "Edit" to create a new revision. Use "Add revision" so the old revision is kept and superseded correctly.',
      'Trying to download a superseded revision. It can only be viewed. Open the current revision to download.',
    ],
    troubleshootingSteps: [
      { problem: 'The download is blocked with a message that the revision has been superseded.', fix: 'Viewing is always allowed. Open the current revision if you need to download.' },
    ],
    practicalExample:
      'The structural engineer issues MHT-S-101 revision D. The document controller opens MHT-S-101, selects "Add revision", drops the revision D PDF, enters D, the issue date and the status "Under Review", and saves. Revision C shows "Superseded" in the history, and everyone who selected "Notify me" is told.',
    relatedSlugs: ['understanding-drawing-status-and-revisions', 'working-with-drawings-offline'],
  },
  {
    slug: 'working-with-drawings-offline',
    category: 'site-drawing-hub',
    title: 'Downloading a drawing for offline use',
    summary: 'Keep a drawing on your device for areas without signal, and how outdated copies are flagged.',
    difficulty: 'intermediate',
    keywords: ['offline', 'download for offline', 'no signal', 'remove offline copy', 'outdated'],
    whatItDoes:
      'Offline use is opt-in and per user. A drawing you download stays on your device. When you are back online, each stored copy is checked against the register, and a copy whose revision has changed is labelled "Offline copy outdated".',
    prerequisites: ['The revision is eligible for offline download (the window says "Not eligible for offline download." if it is not).'],
    steps: [
      'Open the drawing and find the offline strip under the viewer.',
      'Select "Download for offline". When finished it shows "Available offline" and the register shows an "Offline" badge.',
      'To free space, select "Remove offline copy".',
    ],
    commonMistakes: ['Working from an offline copy that says "Offline copy outdated". Reconnect and open the current revision instead.'],
    relatedSlugs: ['opening-a-drawing-and-checking-revisions'],
  },
  {
    slug: 'filtering-and-exporting-the-register',
    category: 'site-drawing-hub',
    title: 'Filtering, bulk actions and exporting the register to Excel',
    summary: 'Find a set of drawings, set statuses in bulk, and export the filtered register.',
    difficulty: 'intermediate',
    keywords: ['export', 'excel', 'xlsx', 'bulk status', 'bulk delete', 'filter', 'organizations', 'originator'],
    whatItDoes: 'You can export exactly what you filtered, set one status on many drawings, and map drawing-number prefixes to organizations.',
    requiredPermissions: 'Filtering and export: any project member. Bulk status: engineering and document control staff, the Project Lead, and anyone given the manage_project_records permission on the project. "Delete selected": Technical Coordinator, or manage_project_records (or Project Lead).',
    steps: [
      'Set the filters you need, for example Discipline "Structural" and Workflow status "Approved for Construction".',
      'Select "Export to Excel". The file is named from the project code, for example "MHT-DEMO-drawing-register-2026-12-02.xlsx", and contains the filtered rows.',
      'To change many statuses, tick the checkboxes (or the header checkbox for the whole page), choose "Choose a status…" and confirm the prompt.',
      'To map drawing-number prefixes to organizations, select "Organizations", enter a "Drawing number prefix" (for example "S-"), the "Organization" and the "Role", and add it. Registered drawings with a blank Originator or Responsible subcontractor use this mapping.',
    ],
    commonMistakes: [
      'Using "Delete selected" to remove superseded drawings. It deletes the drawings and their entire revision history and cannot be undone. Superseded revisions already stay in the history.',
    ],
    relatedSlugs: ['understanding-the-site-drawing-hub', 'understanding-drawing-status-and-revisions'],
  },
  {
    slug: 'connecting-sharepoint-to-the-site-drawing-hub',
    category: 'site-drawing-hub',
    title: 'Connecting SharePoint to the Site Drawing Hub',
    summary: 'Company admins link a Microsoft SharePoint tenant, then map each project to one document library.',
    difficulty: 'intermediate',
    keywords: ['sharepoint', 'microsoft', 'tenant', 'drive id', 'site id', 'sync', 'library', 'integration', 'entra'],
    whatItDoes: 'The SharePoint integration lets the Site Drawing Hub read drawings from a SharePoint document library. First the company connects its Microsoft tenant, then each project is mapped to one SharePoint site and library. "Sync now" brings the drawings in as registered drawings and revisions. A drawing that is already registered from another source is not overwritten: it is counted as needing review.',
    requiredPermissions: 'Company admin. The page sits under the admin settings group in the sidebar, next to "Company settings". A Microsoft tenant admin must also grant this app access to the specific SharePoint sites in Microsoft Entra, outside the platform.',
    steps: [
      'In the left sidebar, open the admin settings group and select "SharePoint integration".',
      'Under "Connection", enter the Tenant ID (a name such as contoso.onmicrosoft.com or a tenant GUID) and select "Connect". The tenant ID is verified with Microsoft before it is saved. No password or key is entered here.',
      'Under "Project site mapping", choose the project from the "Project" list.',
      'Enter the Site ID and Drive ID, and optionally a Folder path to limit the sync to one folder.',
      'Optional: open "Column name overrides" to name the SharePoint columns that hold the drawing number, title, discipline, building or zone, floor or level, revision number, approval status and issue date. Without overrides the drawing number and title come from the file name and the revision comes from the SharePoint version label.',
      'Select "Save mapping" (the button reads "Update mapping" when the project is already mapped). The drive is checked for reachability first.',
      'Select "Sync now". The result line reports how many drawings were seen, how many are new, how many new revisions were created, and how many need review.',
    ],
    afterSubmission: 'The connection card shows the tenant, an OK or Sync issue badge, and the last successful and last attempted sync times. "Unmap" removes a project mapping. "Disconnect" stops the integration but keeps the mappings.',
    commonMistakes: [
      'Expecting the tenant ID alone to be enough. Until the Microsoft tenant admin has granted the app access to the SharePoint site, saving the mapping or syncing will fail with an error shown under the form.',
      'Expecting a SharePoint file to overwrite a drawing that is already registered. Those are reported as needing review instead.',
      'Using SharePoint for ordinary documents. It feeds the Site Drawing Hub only; the Documents module has no SharePoint sync.',
    ],
    troubleshootingSteps: [
      { problem: 'The Connect button stays disabled.', likelyCause: 'The Tenant ID field is empty.', fix: 'Enter the tenant ID.' },
      { problem: 'The badge shows "Sync issue".', likelyCause: 'The last sync failed, for example because access to the site was removed.', fix: 'Read the error text under the sync times, ask the Microsoft tenant admin to restore access, then select "Sync now" again.' },
    ],
    relatedSlugs: ['understanding-the-site-drawing-hub', 'reviewing-flagged-imports'],
  },
];
