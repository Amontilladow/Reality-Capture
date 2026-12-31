import type { HelpArticle } from './types';

// QA/QC module (Project > QA/QC). Verified against QaqcLandingPage,
// QaqcListPage, QaqcFormModal, QaqcDetailPage, lib/qaqc-constants.ts,
// packages/types/src/qaqc-roles.ts and qaqc.controller.ts at commit 76602ba.
// NCR/SOR are raised by the QA/QC team and answered by construction; WIR/MIR
// are raised by construction and answered by QA/QC.

export const qaqcArticles: HelpArticle[] = [
  {
    slug: 'understanding-qaqc-records',
    category: 'qaqc',
    title: 'Understanding NCR, SOR, WIR and MIR records',
    summary: 'The four quality records, who raises each, who answers it, and how it is closed.',
    difficulty: 'beginner',
    keywords: ['ncr', 'sor', 'wir', 'mir', 'non-conformance', 'site observation', 'inspection request', 'material inspection', 'qaqc'],
    whatItDoes:
      'QA/QC holds four record types: NCR (Non-Conformance Report), SOR (Site Observation Report), WIR (Work Inspection Request) and MIR (Material Inspection Request). Each is a restricted-issuer quality record that is tracked from raising to close-out.',
    whenToUse:
      'NCR: record a non-conformance. SOR: record a site observation. WIR: request an inspection of completed work before it is covered or proceeds. MIR: request inspection and acceptance of a material before it is used.',
    whoCanUse:
      'NCR and SOR are raised by the QA/QC team and answered by the construction team (and subcontractors). WIR and MIR are raised by the construction team (a WIR by the Construction Manager and Project Engineers, not the Project Manager or Project Director; the Engineering Manager may also raise an NCR) and answered by the QA/QC team and supervision inspectors. QA/QC confirms every record type. Company admins and super admins can always act.',
    requiredPermissions: 'Role based, not project-permission based. Deleting a record is limited to company admins and super admins.',
    steps: [
      'Open the project, expand "Quality" and select "QA/QC". The landing page shows one card per record type with open, total and closed counts.',
      'Select a card to open that record type\'s list. Filter by Status, Priority (Any priority) and Discipline.',
      'Statuses are Open, Pending confirmation, Closed and Reopened.',
    ],
    commonMistakes: ['Trying to raise an NCR from a construction role. NCR and SOR are raised by the QA/QC team; construction raises WIR and MIR.'],
    troubleshootingSteps: [
      { problem: 'There is no "New NCR" (or SOR, WIR, MIR) button on a record type.', likelyCause: 'Your role does not raise that record type.', fix: 'Ask the correct role to raise it, or ask your administrator to check your company role.' },
    ],
    relatedSlugs: ['raising-a-qaqc-record', 'responding-to-and-closing-a-qaqc-record'],
  },
  {
    slug: 'raising-a-qaqc-record',
    category: 'qaqc',
    title: 'Raising an NCR, SOR, WIR or MIR',
    summary: 'Fill in the form, attach photos and documents, and assign it.',
    difficulty: 'intermediate',
    keywords: ['raise ncr', 'new ncr', 'new wir', 'new mir', 'new sor', 'create qaqc record'],
    whatItDoes: 'Creates a new quality record with a subject, description, discipline and optional priority, due date, assignee, photos and documents.',
    requiredPermissions: 'You must hold an issuing role for that record type (see "Understanding NCR, SOR, WIR and MIR records").',
    steps: [
      'Open Project > QA/QC and select the record type card.',
      'Select the "New" button at the top right of the list, named after the record type, for example "New NCR". If you do not see it, your role does not raise that record type.',
      'Enter the Subject and Description. Both are required.',
      'Choose the Discipline (required). If you choose Other, "Please specify" becomes required.',
      'Optionally set Priority (Critical, High, Medium, Low), Due date and Assignee.',
      'Add Photos and Documents (choose a Document type for documents).',
      'Select "Create NCR" (the label uses the record type). The record is created with status Open.',
    ],
    commonMistakes: ['Leaving the description vague. State the location, the element and the requirement it fails.'],
    practicalExample:
      'The QA/QC inspector finds honeycombing on a column at Level 1. She raises an NCR with the subject "Honeycombing on column C4, Level 1", the discipline "Structural", priority High, attaches two photos and assigns it to the construction manager.',
    relatedSlugs: ['understanding-qaqc-records', 'responding-to-and-closing-a-qaqc-record'],
  },
  {
    slug: 'responding-to-and-closing-a-qaqc-record',
    category: 'qaqc',
    title: 'Responding, confirming and closing a QA/QC record',
    summary: 'The two-step close: a response, then QA/QC confirmation or rejection.',
    difficulty: 'intermediate',
    keywords: ['respond', 'confirm', 'reject', 'reopen', 'pending confirmation', 'close ncr', 'download pdf'],
    whatItDoes:
      'Closing is a two-step process. Step 1: the responding party writes a response and the record becomes "Pending confirmation". Step 2: QA/QC confirms the response ("Confirm & close") or rejects it with a reason, which sets the record to "Reopened" for a new response.',
    requiredPermissions: 'Responding: the responder role for that record type. Confirming or rejecting: the QA/QC team (and, for WIR/MIR, supervision inspectors), or an admin, but never the same person who submitted the response.',
    steps: [
      'Open the record from the list.',
      'The responder writes the response in the Response box and selects "Submit response". The record shows "Responded by … awaiting QAQC confirmation".',
      'QA/QC reads the response in the "QAQC confirmation" section.',
      'To accept, select "Confirm & close NCR" (the label uses the record type). The record shows "Confirmed closed by … on …".',
      'To refuse, select "Reject", write the "Reason for rejecting (required)" and select "Send back (reopen)". The record becomes "Reopened" and the responder writes a new response.',
      'Select "Download PDF" to save a formatted copy of the record.',
    ],
    commonMistakes: [
      'Rejecting without a clear reason. The reason is required and is what the responder will act on.',
      'Trying to confirm a response you wrote yourself. The person who responded can never confirm their own response; a different person must sign off.',
    ],
    troubleshootingSteps: [
      { problem: 'You see "You cannot confirm your own response -- a different person must sign off."', likelyCause: 'You submitted the response on this record, and the person who responds cannot also confirm it.', fix: 'Ask another QA/QC team member, or an admin who did not respond, to confirm or reject the record.' },
    ],
    relatedSlugs: ['raising-a-qaqc-record'],
  },
];
