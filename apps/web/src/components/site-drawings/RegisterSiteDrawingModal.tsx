import { useCallback, useEffect, useState } from 'react';
import { useDropzone, type FileRejection } from 'react-dropzone';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Modal } from '../ui/Modal';
import { Alert } from '../ui/Alert';
import { apiErrorMessage } from '../../lib/api/client';
import {
  uploadSiteDrawingFile, extractSiteDrawingFields, registerSiteDrawing, checkSiteDrawingNumberExists,
  SITE_DRAWING_SELECTABLE_STATUSES, DOCUMENT_CATEGORIES, DOCUMENT_CATEGORY_RULES, DISCIPLINE_TAB_LABELS, disciplineTabFor,
  type SiteDrawingWorkflowStatus, type DocumentCategory, type DisciplineTab, type ContractorPartyType,
} from '../../lib/api/site-drawings.api';
import { listProjectContractors, createProjectContractor } from '../../lib/api/project-contractors.api';
import { WORKFLOW_STATUS_LABELS } from './siteDrawingDisplay';
import { Listbox } from '../ui/Listbox';
import { allowedUploadExtensions, fileExtensionOf } from '@engineeringos/types';
import { acceptedTypesLabel, dropzoneAccept, isPdfName } from '../../lib/document-upload';

// Site Drawing Hub integrity hardening, Phase 3. Upload and extraction are
// two genuinely separate steps with two separate failure modes, and this
// modal used to track only ONE combined state (extractState) for both.
// canSubmit required storageKey to be set (only true once the upload
// itself succeeds) AND extractState !== 'working' -- but the one catch
// block around BOTH steps set extractState to 'error' for either kind of
// failure, with no way to tell them apart afterward. If the UPLOAD failed,
// storageKey stayed null forever, so canSubmit stayed false forever too --
// "Register drawing" went permanently disabled, while the shown message
// ("Auto-fill failed. Fill in the fields below manually.") claimed manual
// entry was still possible. It wasn't: there was nothing uploaded to
// register. This file tracks upload and extraction as two independent,
// named phases instead, so each failure gets its own honest message and
// its own way out.
type UploadPhase = 'idle' | 'uploading' | 'uploaded' | 'upload_failed';
type ExtractPhase = 'idle' | 'working' | 'confident' | 'uncertain' | 'none' | 'error';

// Projects Documents Hub: the same form registers every category. It opens on the category and discipline the
// user is looking at (both can be changed here). Outside Site Drawings the contractor is required, because it is
// part of the document's identity, and Method Statements also take the submission type.
export function RegisterSiteDrawingModal({ open, onClose, projectId, documentCategory = 'SITE_DRAWING', disciplineTab = null }: {
  open: boolean; onClose: () => void; projectId: string; documentCategory?: DocumentCategory; disciplineTab?: DisciplineTab | null;
}) {
  const queryClient = useQueryClient();
  const [category, setCategory] = useState<DocumentCategory>(documentCategory);
  const rule = DOCUMENT_CATEGORY_RULES[category];
  const isDrawing = category === 'SITE_DRAWING';
  const initialTab = (c: DocumentCategory, t: DisciplineTab | null) =>
    (t && t !== 'OTHER' && DOCUMENT_CATEGORY_RULES[c].disciplines.includes(t) ? t : null);
  const [docTab, setDocTab] = useState<DisciplineTab | null>(initialTab(documentCategory, disciplineTab));
  const [submissionType, setSubmissionType] = useState<ContractorPartyType | ''>('');
  const [contractorId, setContractorId] = useState('');
  const [newContractor, setNewContractor] = useState<string | null>(null);
  const partyType: ContractorPartyType | null = rule.fixedPartyType ?? (submissionType || null);
  const [file, setFile] = useState<File | null>(null);
  const [storageKey, setStorageKey] = useState<string | null>(null);
  const [uploadPhase, setUploadPhase] = useState<UploadPhase>('idle');
  const [extractPhase, setExtractPhase] = useState<ExtractPhase>('idle');
  const [drawingNumber, setDrawingNumber] = useState('');
  const [drawingTitle, setDrawingTitle] = useState('');
  // Site Drawings: free text (the drawing number's code still wins on the server); opens on the chosen tab's name.
  const [discipline, setDiscipline] = useState(documentCategory === 'SITE_DRAWING' && disciplineTab && disciplineTab !== 'OTHER' ? DISCIPLINE_TAB_LABELS[disciplineTab] : '');
  const [buildingOrZone, setBuildingOrZone] = useState('');
  const [floorOrLevel, setFloorOrLevel] = useState('');
  const [originator, setOriginator] = useState('');
  const [responsibleSubcontractor, setResponsibleSubcontractor] = useState('');
  const [revisionNumber, setRevisionNumber] = useState('');
  const [workflowStatus, setWorkflowStatus] = useState<SiteDrawingWorkflowStatus>('UNDER_REVIEW');
  const [issueDate, setIssueDate] = useState('');
  // Same silent-rejection gap as ImportDrawingsModal: a non-PDF file (a
  // .rar, a Word doc, anything) never reached onDrop's "accepted" list,
  // so the drop zone just sat on its placeholder forever with no sign
  // that anything was even tried.
  const [rejectedFileName, setRejectedFileName] = useState<string | null>(null);

  // The upload step, split out from onDrop so a failed upload can be
  // retried against the SAME File object without the user having to
  // re-drag/re-browse for it (dropzone's own UI still shows the filename
  // from the first drop either way, so retrying in place is also what
  // the UI already implies is possible).
  const runUpload = useCallback(async (f: File) => {
    setUploadPhase('uploading');
    setExtractPhase('idle');
    let key: string;
    try {
      const uploaded = await uploadSiteDrawingFile(projectId, f, undefined, category);
      key = uploaded.storageKey;
      setStorageKey(key);
      setUploadPhase('uploaded');
    } catch {
      setUploadPhase('upload_failed');
      return;
    }

    // Upload is done; extraction is a separate, independently-failable
    // step from here on. Nothing in this block can put canSubmit back to
    // false -- it only ever moves extractPhase, never uploadPhase/storageKey.
    // Only a PDF has a title block to read; a Word, Excel or PowerPoint file is filled in by hand.
    if (!isPdfName(f.name)) {
      setExtractPhase('none');
      return;
    }
    setExtractPhase('working');
    try {
      const fields = await extractSiteDrawingFields(projectId, key);
      if (!fields) {
        setExtractPhase('none');
        return;
      }
      if (fields.drawingNumber) setDrawingNumber(fields.drawingNumber);
      if (fields.drawingTitle) setDrawingTitle(fields.drawingTitle);
      if (fields.revisionNumber) setRevisionNumber(fields.revisionNumber);
      if (fields.discipline) {
        setDiscipline(fields.discipline);
        // Outside Site Drawings a read discipline only preselects a tab the category offers.
        const t = disciplineTabFor(fields.discipline);
        setDocTab((cur) => cur ?? initialTab(category, t));
      }
      if (fields.issueDate) setIssueDate(fields.issueDate);
      setExtractPhase(fields.confidence >= 0.7 ? 'confident' : 'uncertain');
    } catch {
      // Extraction failing after a successful upload is never fatal to
      // registration -- the form just falls back to fully manual entry.
      setExtractPhase('error');
    }
  }, [projectId, category]);

  const contractorsQuery = useQuery({
    queryKey: ['project-contractors', projectId, partyType],
    queryFn: () => listProjectContractors(projectId, partyType!),
    enabled: open && !isDrawing && Boolean(partyType),
  });
  const addContractor = useMutation({
    mutationFn: (name: string) => createProjectContractor(projectId, partyType!, name),
    onSuccess: (c) => {
      queryClient.invalidateQueries({ queryKey: ['project-contractors', projectId] });
      setContractorId(c.id);
      setNewContractor(null);
    },
  });

  function changeCategory(next: DocumentCategory) {
    // A file the new category does not accept (a Word file moved to Site Drawings) is dropped, so the form can never
    // submit it; the user picks a PDF instead.
    if (file && !allowedUploadExtensions(next).includes(fileExtensionOf(file.name))) {
      setFile(null);
      setStorageKey(null);
      setUploadPhase('idle');
      setExtractPhase('idle');
      setRejectedFileName(file.name);
    }
    setCategory(next);
    setDocTab((t) => initialTab(next, t));
    setContractorId('');
    setSubmissionType('');
    setNewContractor(null);
  }

  const onDrop = useCallback((accepted: File[], rejections: FileRejection[]) => {
    const f = accepted[0];
    if (!f) {
      const rejected = rejections[0];
      if (rejected) setRejectedFileName(rejected.file.name);
      return;
    }
    setRejectedFileName(null);
    setFile(f);
    setDrawingTitle(f.name.replace(/\.(pdf|docx|xlsx|pptx)$/i, ''));
    void runUpload(f);
  }, [runUpload]);

  const { getRootProps, getInputProps, isDragActive } = useDropzone({ onDrop, accept: dropzoneAccept(category), maxFiles: 1 });

  // A drawing number must be unique in this register -- checked live as
  // the user types (debounced), so a collision is caught and blocked
  // BEFORE they attempt the upload at all, not just surfaced as a 409
  // after the fact.
  const [debouncedDrawingNumber, setDebouncedDrawingNumber] = useState('');
  useEffect(() => {
    const t = setTimeout(() => setDebouncedDrawingNumber(drawingNumber.trim()), 400);
    return () => clearTimeout(t);
  }, [drawingNumber]);
  const duplicateCheck = useQuery({
    queryKey: ['site-drawing-number-exists', projectId, debouncedDrawingNumber, category, contractorId],
    queryFn: () => checkSiteDrawingNumberExists(projectId, debouncedDrawingNumber, undefined, isDrawing ? undefined : { documentCategory: category, contractorId }),
    // Outside Site Drawings a number only means something together with its contractor.
    enabled: Boolean(debouncedDrawingNumber) && (isDrawing || Boolean(contractorId)),
  });
  const isDuplicateNumber = Boolean(duplicateCheck.data?.exists);

  function reset() {
    setFile(null); setStorageKey(null); setUploadPhase('idle'); setExtractPhase('idle');
    setDrawingNumber(''); setDrawingTitle(''); setDiscipline(''); setBuildingOrZone('');
    setFloorOrLevel(''); setOriginator(''); setResponsibleSubcontractor('');
    setRevisionNumber(''); setWorkflowStatus('UNDER_REVIEW'); setIssueDate(''); setRejectedFileName(null); setResolutionNote(null);
    setContractorId(''); setSubmissionType(''); setNewContractor(null);
  }

  const [resolutionNote, setResolutionNote] = useState<string | null>(null);
  const mutation = useMutation({
    mutationFn: () =>
      registerSiteDrawing(projectId, {
        drawingNumber, drawingTitle,
        discipline: isDrawing ? (discipline || undefined) : (docTab ? DISCIPLINE_TAB_LABELS[docTab] : undefined),
        buildingOrZone: buildingOrZone || undefined,
        floorOrLevel: floorOrLevel || undefined,
        // Left undefined (not empty string) when blank, so the backend
        // resolves it from the project's own org mapping (master spec
        // section 4) instead of overwriting a real mapping match with "".
        originator: originator || undefined, responsibleSubcontractor: isDrawing ? (responsibleSubcontractor || undefined) : undefined,
        revisionNumber, workflowStatus, issueDate: issueDate || undefined,
        storageKey: storageKey!,
        ...(isDrawing ? {} : {
          documentCategory: category, contractorId,
          ...(rule.fixedPartyType ? {} : { submissionType: submissionType as ContractorPartyType }),
        }),
      }),
    onSuccess: (result) => {
      queryClient.invalidateQueries({ queryKey: ['site-drawings', projectId] });
      queryClient.invalidateQueries({ queryKey: ['site-drawing-filter-options', projectId] });
      queryClient.invalidateQueries({ queryKey: ['site-drawing-dashboard-stats', projectId] });
      queryClient.invalidateQueries({ queryKey: ['site-drawing-hub-counts', projectId] });
      // Created / new revision: done. Anything else (nothing new, older revision kept as history, needs review)
      // stays on screen so the user reads exactly what happened to their file.
      const o = result.resolution?.outcome;
      if (!o || o === 'created' || o === 'revision_added') { reset(); onClose(); } else setResolutionNote(result.resolution!.message);
    },
  });

  // Upload succeeding is the ONLY precondition tied to the file itself;
  // extraction succeeding never is -- a failed/uncertain/no-match
  // extraction always falls back to manual entry, exactly as before.
  // "working" (either phase) is the only thing that blocks submission
  // beyond the required fields themselves.
  const canSubmit = Boolean(
    file && uploadPhase === 'uploaded' && extractPhase !== 'working' && drawingNumber.trim() && drawingTitle.trim() && revisionNumber.trim()
    && !resolutionNote && (isDrawing || (docTab && contractorId && partyType)),
  );

  // Say why the button is off, so nobody has to guess (a typed but not yet added contractor looked like a dead button).
  const missing: string[] = [];
  if (!file) missing.push('choose a file');
  else if (uploadPhase === 'uploading') missing.push('wait for the upload to finish');
  else if (uploadPhase !== 'uploaded') missing.push('upload the file again');
  if (!isDrawing) {
    if (!docTab) missing.push('pick Civil or MEP');
    if (!partyType) missing.push('choose Main Contractor or Subcontractor');
    else if (!contractorId) missing.push(newContractor !== null ? 'press Add to save the contractor name you typed' : 'choose the contractor');
  }
  if (!drawingNumber.trim()) missing.push(isDrawing ? 'enter the drawing number' : 'enter the document number');
  if (!drawingTitle.trim()) missing.push('enter the title');
  if (!revisionNumber.trim()) missing.push('enter the revision');
  const submitHint = !canSubmit && !mutation.isPending && !resolutionNote && missing.length > 0 ? `To continue: ${missing.join(', ')}.` : '';

  return (
    <Modal open={open} onClose={onClose} eyebrow="Projects Documents Hub" title={isDrawing ? 'Register a drawing' : `Upload to ${rule.label}`} wide>
      <div className="space-y-4">
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div>
            <label className="field-label" htmlFor="sd-category">Category</label>
            <Listbox id="sd-category" className="field-input" value={category} onChange={(e) => changeCategory(e.target.value as DocumentCategory)}>
              {DOCUMENT_CATEGORIES.map((c) => <option key={c} value={c}>{DOCUMENT_CATEGORY_RULES[c].label}</option>)}
            </Listbox>
          </div>
          {!isDrawing && (
            <div>
              <span className="field-label" id="sd-doc-discipline">Discipline</span>
              <div role="radiogroup" aria-labelledby="sd-doc-discipline" className="flex gap-2 flex-wrap">
                {rule.disciplines.map((t) => (
                  <button key={t} type="button" role="radio" aria-checked={docTab === t} onClick={() => setDocTab(t)}
                    className={`rounded-full px-4 py-2 text-xs font-semibold ring-1 ring-inset ${docTab === t ? 'bg-blueprint/15 text-ink-100 ring-blueprint' : 'text-ink-300 ring-base-600 hover:text-ink-100'}`}>
                    {DISCIPLINE_TAB_LABELS[t]}
                  </button>
                ))}
              </div>
            </div>
          )}
          {!isDrawing && !rule.fixedPartyType && (
            <div>
              <span className="field-label" id="sd-submission">Submission type</span>
              <div role="radiogroup" aria-labelledby="sd-submission" className="flex gap-2 flex-wrap">
                {(['main_contractor', 'subcontractor'] as const).map((p) => (
                  <button key={p} type="button" role="radio" aria-checked={submissionType === p}
                    onClick={() => { setSubmissionType(p); setContractorId(''); setNewContractor(null); }}
                    className={`rounded-full px-4 py-2 text-xs font-semibold ring-1 ring-inset ${submissionType === p ? 'bg-blueprint/15 text-ink-100 ring-blueprint' : 'text-ink-300 ring-base-600 hover:text-ink-100'}`}>
                    {p === 'main_contractor' ? 'Main Contractor' : 'Subcontractor'}
                  </button>
                ))}
              </div>
            </div>
          )}
          {!isDrawing && (
            <div>
              <label className="field-label" htmlFor="sd-contractor">{partyType === 'main_contractor' ? 'Main contractor' : partyType === 'subcontractor' ? 'Subcontractor' : 'Contractor'}</label>
              {newContractor === null ? (
                <Listbox id="sd-contractor" className="field-input" value={contractorId} disabled={!partyType}
                  onChange={(e) => { if (e.target.value === '__new__') setNewContractor(''); else setContractorId(e.target.value); }}>
                  <option value="">{partyType ? 'Choose the contractor…' : 'Choose the submission type first'}</option>
                  {(contractorsQuery.data ?? []).map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
                  {partyType && <option value="__new__">+ Add a contractor…</option>}
                </Listbox>
              ) : (
                <div className="flex gap-2">
                  <input id="sd-contractor" className="field-input" autoFocus placeholder="Contractor name" value={newContractor} onChange={(e) => setNewContractor(e.target.value)} />
                  <button type="button" className="btn-secondary !px-4" disabled={!newContractor.trim() || addContractor.isPending} onClick={() => addContractor.mutate(newContractor.trim())}>
                    {addContractor.isPending ? 'Adding…' : 'Add'}
                  </button>
                  <button type="button" className="btn-ghost !px-2" onClick={() => setNewContractor(null)}>Cancel</button>
                </div>
              )}
              {addContractor.isError && <p className="field-error">{apiErrorMessage(addContractor.error)}</p>}
            </div>
          )}
        </div>
        <div
          {...getRootProps()}
          className={`rounded border-2 border-dashed px-6 py-8 text-center cursor-pointer transition-colors ${
            isDragActive ? 'border-blueprint bg-blueprint/5' : 'border-base-600 hover:border-base-500'
          }`}
        >
          <input {...getInputProps()} />
          {file ? <p className="text-sm text-ink-100">{file.name}</p> : (
            <>
              <p className="text-sm text-ink-300">Drag a file here, or click to browse</p>
              <p className="text-xs text-ink-500 mt-2">{acceptedTypesLabel(category)} only, up to 200 MB</p>
            </>
          )}
        </div>

        {rejectedFileName && (
          <Alert tone="danger">
            "{rejectedFileName}" isn't a supported file. Accepted here: {acceptedTypesLabel(category)}.{isDrawing ? ' Use the bulk import for ZIP packages; a .rar or other archive needs extracting first.' : ''}
          </Alert>
        )}

        {uploadPhase === 'uploading' && <p className="text-sm text-ink-300">Uploading…</p>}
        {uploadPhase === 'upload_failed' && (
          <Alert tone="danger">
            The upload failed — this file was never actually uploaded, so there's nothing yet to register.
            {' '}
            <button type="button" className="underline" onClick={() => file && void runUpload(file)}>Try again</button>
            {' or drop a different file.'}
          </Alert>
        )}

        {uploadPhase === 'uploaded' && extractPhase === 'working' && <p className="text-sm text-ink-300">Reading the drawing…</p>}
        {uploadPhase === 'uploaded' && extractPhase === 'confident' && <Alert tone="success">Fields auto-filled from the drawing. Check them before registering.</Alert>}
        {uploadPhase === 'uploaded' && extractPhase === 'uncertain' && <Alert tone="warning">Some fields were auto-filled, but the reading wasn't confident — check them carefully.</Alert>}
        {uploadPhase === 'uploaded' && extractPhase === 'none' && <Alert tone="info">{isPdfName(file?.name) ? "Couldn't read this drawing automatically. The file uploaded fine — fill in the fields below." : 'The file uploaded fine. Word, Excel and PowerPoint files are not read automatically — fill in the fields below.'}</Alert>}
        {uploadPhase === 'uploaded' && extractPhase === 'error' && <Alert tone="info">Auto-fill failed, but the file uploaded fine. Fill in the fields below manually.</Alert>}

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div>
            <label className="field-label" htmlFor="sd-number">{isDrawing ? 'Drawing number' : 'Document number'}</label>
            <input
              id="sd-number" className={`field-input ${isDuplicateNumber ? '!border-danger' : ''}`}
              value={drawingNumber} onChange={(e) => setDrawingNumber(e.target.value)}
            />
            {isDuplicateNumber && (
              <p className="text-xs text-warn mt-2" data-testid="existing-number-note">
                {isDrawing
                  ? <>Drawing number "{drawingNumber.trim()}" is already in this register ("{duplicateCheck.data?.existingTitle}"). This file will be added to
                    that drawing as a revision, not registered as a second drawing.</>
                  : <>This contractor already has document "{drawingNumber.trim()}" in {rule.label} ("{duplicateCheck.data?.existingTitle}"). This file will be
                    added to it as a revision, not registered as a second document.</>}
              </p>
            )}
          </div>
          <div>
            <label className="field-label" htmlFor="sd-revision">Revision</label>
            <input id="sd-revision" className="field-input" value={revisionNumber} onChange={(e) => setRevisionNumber(e.target.value)} placeholder="e.g. C" />
          </div>
          <div className="sm:col-span-2">
            <label className="field-label" htmlFor="sd-title">Title</label>
            <input id="sd-title" className="field-input" value={drawingTitle} onChange={(e) => setDrawingTitle(e.target.value)} />
          </div>
          {isDrawing && (
          <div>
            <label className="field-label" htmlFor="sd-discipline">Discipline</label>
            <input id="sd-discipline" className="field-input" value={discipline} onChange={(e) => setDiscipline(e.target.value)} placeholder="e.g. Structural" />
          </div>
          )}
          <div>
            <label className="field-label" htmlFor="sd-building">Building / zone</label>
            <input id="sd-building" className="field-input" value={buildingOrZone} onChange={(e) => setBuildingOrZone(e.target.value)} />
          </div>
          <div>
            <label className="field-label" htmlFor="sd-floor">Floor / level</label>
            <input id="sd-floor" className="field-input" value={floorOrLevel} onChange={(e) => setFloorOrLevel(e.target.value)} />
          </div>
          {isDrawing && (<>
          <div>
            <label className="field-label" htmlFor="sd-originator">Originator</label>
            <input id="sd-originator" className="field-input" value={originator} onChange={(e) => setOriginator(e.target.value)} placeholder="Leave blank to use the drawing number's mapping" />
          </div>
          <div>
            <label className="field-label" htmlFor="sd-subcontractor">Responsible subcontractor</label>
            <input id="sd-subcontractor" className="field-input" value={responsibleSubcontractor} onChange={(e) => setResponsibleSubcontractor(e.target.value)} placeholder="Leave blank to use the drawing number's mapping" />
          </div>
          </>)}
          <div>
            <label className="field-label" htmlFor="sd-issue-date">Issue date</label>
            <input id="sd-issue-date" type="date" className="field-input" value={issueDate} onChange={(e) => setIssueDate(e.target.value)} />
          </div>
          <div className="sm:col-span-2">
            <label className="field-label" htmlFor="sd-status">Workflow status</label>
            <Listbox id="sd-status" className="field-input" value={workflowStatus} onChange={(e) => setWorkflowStatus(e.target.value as SiteDrawingWorkflowStatus)}>
              {SITE_DRAWING_SELECTABLE_STATUSES.map((s) => <option key={s} value={s}>{WORKFLOW_STATUS_LABELS[s]}</option>)}
            </Listbox>
            <p className="text-xs text-ink-500 mt-2">Set this deliberately. Never inferred from the filename or upload date.</p>
          </div>
        </div>

        {resolutionNote && <Alert tone="info"><span data-testid="resolution-note">{resolutionNote}</span></Alert>}
        {mutation.isError && <p className="field-error">{apiErrorMessage(mutation.error)}</p>}

        {submitHint && <p role="status" data-testid="submit-hint" className="text-xs text-ink-300 text-right">{submitHint}</p>}
        <div className="flex justify-end gap-2">
          <button onClick={onClose} className="btn-ghost">Cancel</button>
          <button onClick={() => mutation.mutate()} disabled={!canSubmit || mutation.isPending} className="btn-primary">
            {mutation.isPending ? 'Registering…' : isDrawing ? 'Register drawing' : 'Upload document'}
          </button>
        </div>
      </div>
    </Modal>
  );
}
