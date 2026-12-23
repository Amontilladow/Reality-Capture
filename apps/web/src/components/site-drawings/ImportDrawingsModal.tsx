import { useCallback, useState } from 'react';
import { siteDrawingKeys } from '../../lib/query-keys';
import { useDropzone, type FileRejection } from 'react-dropzone';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Modal } from '../ui/Modal';
import { Listbox } from '../ui/Listbox';
import { apiErrorMessage } from '../../lib/api/client';
import {
  uploadImportBatch, DOCUMENT_CATEGORIES, DOCUMENT_CATEGORY_RULES, DISCIPLINE_TAB_LABELS,
  type DocSource, type SiteDrawingImportBatch, type DocumentCategory, type DisciplineTab, type ContractorPartyType,
} from '../../lib/api/site-drawings.api';
import { DocumentScopeFields } from './DocumentScopeFields';
import { listPackageCategories, setPackageDetails } from '../../lib/api/site-drawing-packages.api';
import { sourceProviderLabel } from './siteDrawingDisplay';

// Where a bulk-imported package actually came from (brief section 2:
// "identify its source, such as Aconex, Procore or another source"). This
// app has no live API access to Aconex/Procore -- initial ingestion is
// always a file an authorized user already downloaded and is uploading
// here -- so the source is a tag the uploader picks, never inferred.
// 'manual_link' is excluded: that source means "no file at all, just an
// external URL," which doesn't apply to an uploaded package.
const IMPORT_SOURCE_OPTIONS: DocSource[] = ['aconex', 'procore', 'sharepoint', 'bim360', 'internal'];

// A second package from the same real-world source only links up as new
// revisions of the first package's drawings (DrawingsImportProcessor keys
// each drawing on project + source + drawing number) if this selector
// matches across both uploads. Remembering the last choice per project
// avoids the easy-to-miss trap of this defaulting back to 'aconex' on
// every reopen -- including right after a successful import, exactly when
// someone is about to upload the next package from that same source.
function lastUsedSourceKey(projectId: string): string {
  return `site-drawings:last-import-source:${projectId}`;
}

function readLastUsedSource(projectId: string): DocSource {
  try {
    const stored = localStorage.getItem(lastUsedSourceKey(projectId));
    return stored && (IMPORT_SOURCE_OPTIONS as string[]).includes(stored) ? (stored as DocSource) : 'aconex';
  } catch {
    return 'aconex';
  }
}

function writeLastUsedSource(projectId: string, source: DocSource): void {
  try {
    localStorage.setItem(lastUsedSourceKey(projectId), source);
  } catch {
    // Best-effort convenience only; a blocked/full store just means the
    // next modal open falls back to 'aconex' again, nothing breaks.
  }
}

// Bulk ingestion (brief Phase 2): upload a ZIP or RAR of many drawings, or
// a single PDF, and hand it to the existing background import pipeline
// (SiteDrawingImportService/Processor) -- this was already fully built and
// had no UI calling it at all before this component.
//
// Projects Documents Hub: the same import fills any category. It opens on the category and discipline the user is
// looking at. Outside Site Drawings every document in the package is filed under the one contractor and discipline
// chosen here (the server checks them, and stores them on the batch so a retry imports into the same place).
export function ImportDrawingsModal({
  open, onClose, projectId, onCreated, documentCategory = 'SITE_DRAWING', disciplineTab = null,
}: {
  open: boolean; onClose: () => void; projectId: string; onCreated: (batch: SiteDrawingImportBatch) => void;
  documentCategory?: DocumentCategory; disciplineTab?: DisciplineTab | null;
}) {
  const queryClient = useQueryClient();
  const [category, setCategory] = useState<DocumentCategory>(documentCategory);
  const rule = DOCUMENT_CATEGORY_RULES[category];
  const isDrawing = category === 'SITE_DRAWING';
  const tabFor = (c: DocumentCategory, t: DisciplineTab | null) =>
    (t && t !== 'OTHER' && DOCUMENT_CATEGORY_RULES[c].disciplines.includes(t) ? t : null);
  const [docTab, setDocTab] = useState<DisciplineTab | null>(tabFor(documentCategory, disciplineTab));
  const [submissionType, setSubmissionType] = useState<ContractorPartyType | ''>('');
  const [contractorId, setContractorId] = useState('');
  const partyType: ContractorPartyType | null = rule.fixedPartyType ?? (submissionType || null);
  const scopeReady = isDrawing || Boolean(docTab && contractorId && partyType);
  function changeCategory(next: DocumentCategory) {
    setCategory(next); setDocTab((t) => tabFor(next, t)); setContractorId(''); setSubmissionType('');
  }
  const [file, setFile] = useState<File | null>(null);
  const [sourceSystem, setSourceSystem] = useState<DocSource>(() => readLastUsedSource(projectId));
  // Phase 5: visible progress for a potentially-long upload (up to
  // 500 MB), so "Uploading…" with no further feedback isn't the only
  // sign of life on a slow connection -- and isn't indistinguishable from
  // a genuine stall (which the 15-minute upload timeout now also guards
  // against; see site-drawings.api.ts's own comment).
  const [uploadFraction, setUploadFraction] = useState(0);
  // Optional label for the package this upload becomes. Offered only once names/categories are available.
  const [packageName, setPackageName] = useState('');
  const [packageCategoryId, setPackageCategoryId] = useState('');
  const categories = useQuery({ queryKey: siteDrawingKeys.packageCategories(projectId), queryFn: () => listPackageCategories(projectId), enabled: open });
  const labelAvailable = (categories.data?.length ?? 0) > 0;
  // A file of an unsupported type (e.g. a .7z, a password-protected
  // archive) used to be dropped on the floor with zero feedback:
  // react-dropzone's own accept filter rejects it internally, so onDrop's
  // "accepted" list is simply empty -- the drop zone just silently stayed
  // on its placeholder text, forever, with no way to tell "this file isn't
  // supported" apart from "nothing happened for some other reason."
  // Confirmed by hand as the actual root cause of a real support case
  // before .rar support existed: the archive looked identical to a frozen
  // upload button from the user's side.
  const [rejectedFileName, setRejectedFileName] = useState<string | null>(null);

  const onDrop = useCallback((accepted: File[], rejections: FileRejection[]) => {
    const f = accepted[0];
    if (f) {
      setFile(f);
      setRejectedFileName(null);
      return;
    }
    const rejected = rejections[0];
    if (rejected) setRejectedFileName(rejected.file.name);
  }, []);

  const { getRootProps, getInputProps, isDragActive } = useDropzone({
    onDrop, maxFiles: 1,
    accept: {
      'application/zip': ['.zip'],
      'application/pdf': ['.pdf'],
      'application/x-rar-compressed': ['.rar'],
      'application/vnd.rar': ['.rar'],
    },
  });

  const mutation = useMutation({
    mutationFn: () => {
      setUploadFraction(0);
      return uploadImportBatch(projectId, file!, sourceSystem, setUploadFraction, isDrawing ? {} : {
        documentCategory: category, contractorId, discipline: docTab ? DISCIPLINE_TAB_LABELS[docTab] : undefined,
        ...(rule.fixedPartyType ? {} : { submissionType: submissionType as ContractorPartyType }),
      });
    },
    onSuccess: (batch) => {
      queryClient.invalidateQueries({ queryKey: siteDrawingKeys.importBatches(projectId) });
      // The import is already queued and must never be affected by this optional label, so a failure here is
      // ignored: the package keeps its upload name and can be named later from the package view.
      if (isDrawing && labelAvailable && (packageName.trim() || packageCategoryId)) {
        void setPackageDetails(projectId, batch.id, { name: packageName.trim() || null, categoryId: packageCategoryId || null })
          .then(() => queryClient.invalidateQueries({ queryKey: siteDrawingKeys.packages(projectId) }))
          .catch(() => undefined);
      }
      setPackageName(''); setPackageCategoryId('');
      writeLastUsedSource(projectId, sourceSystem);
      setFile(null); // keep sourceSystem as-is: the next package is very likely from the same source
      setUploadFraction(0);
      onClose();
      onCreated(batch);
    },
  });

  return (
    <Modal open={open} onClose={onClose} eyebrow="Projects Documents Hub" title={isDrawing ? 'Import drawing package' : `Import a package to ${rule.label}`} wide>
      <div className="space-y-4">
        <p className="text-xs text-ink-500">
          {isDrawing
            ? <>Upload a ZIP or RAR package (hundreds of drawings at once) downloaded from Aconex, Procore, or another
              source, or a single PDF. Each drawing is matched against the existing register; new drawings, new
              revisions, duplicates, and conflicts are all identified automatically.</>
            : <>Upload a ZIP or RAR package, or a single PDF. Every document in it is filed under the contractor and
              discipline chosen below, and matched against that contractor&apos;s documents in {rule.label} by number:
              new documents, new revisions and duplicates are identified automatically.</>}
          {' '}Nothing is auto-approved — every imported revision starts unreviewed.
        </p>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div>
            <label className="field-label" htmlFor="import-category">Document category</label>
            <Listbox id="import-category" className="field-input" value={category} onChange={(e) => changeCategory(e.target.value as DocumentCategory)}>
              {DOCUMENT_CATEGORIES.map((c) => <option key={c} value={c}>{DOCUMENT_CATEGORY_RULES[c].label}</option>)}
            </Listbox>
          </div>
          <DocumentScopeFields
            key={category} idPrefix="import" projectId={projectId} enabled={open} category={category}
            docTab={docTab} onDocTab={setDocTab}
            submissionType={submissionType} onSubmissionType={(p) => { setSubmissionType(p); setContractorId(''); }}
            contractorId={contractorId} onContractor={setContractorId}
          />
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
              <p className="text-sm text-ink-300">Drag a ZIP, RAR, or PDF here, or click to browse</p>
              <p className="text-xs text-ink-500 mt-2">ZIP, RAR, or PDF, up to 500 MB</p>
            </>
          )}
        </div>

        {rejectedFileName && (
          <p className="field-error">
            "{rejectedFileName}" isn't a supported file — only .zip, .rar, and .pdf are accepted. If it's a
            password-protected archive or another compressed format (e.g. .7z), extract it and upload the PDF files
            directly, or re-save it as a .zip or .rar.
          </p>
        )}

        <div>
          <label className="field-label" htmlFor="import-source">Source system</label>
          <Listbox id="import-source" className="field-input" value={sourceSystem} onChange={(e) => setSourceSystem(e.target.value as DocSource)}>
            {IMPORT_SOURCE_OPTIONS.map((s) => <option key={s} value={s}>{sourceProviderLabel(s)}</option>)}
          </Listbox>
          <p className="text-xs text-ink-500 mt-2">
            Re-importing a later package of the same drawings? Pick the same source here, or they'll be added as new
            drawings instead of new revisions.
          </p>
        </div>

        {isDrawing && labelAvailable && (
          <div className="grid gap-4 md:grid-cols-2">
            <div>
              <label className="field-label" htmlFor="import-package-name">Package name (optional)</label>
              <input id="import-package-name" className="field-input" maxLength={200} value={packageName} placeholder="Uses the file name" onChange={(e) => setPackageName(e.target.value)} />
            </div>
            <div>
              <label className="field-label" htmlFor="import-package-category">Category (optional)</label>
              <Listbox id="import-package-category" className="field-input" value={packageCategoryId} onChange={(e) => setPackageCategoryId(e.target.value)}>
                <option value="">No category</option>
                {categories.data!.map((c) => <option key={c.id} value={c.id}>{c.groupName} · {c.name}</option>)}
              </Listbox>
            </div>
          </div>
        )}

        {mutation.isPending && (
          <div className="h-1.5 rounded-full bg-base-700 overflow-hidden" role="progressbar" aria-valuenow={Math.round(uploadFraction * 100)} aria-valuemin={0} aria-valuemax={100}>
            <div className="h-full bg-signal transition-[width]" style={{ width: `${Math.round(uploadFraction * 100)}%` }} />
          </div>
        )}

        {mutation.isError && (
          <p className="field-error">
            {apiErrorMessage(mutation.error)} Nothing was imported — click "Start import" again to retry.
          </p>
        )}

        <div className="flex justify-end gap-2">
          <button onClick={onClose} className="btn-ghost">Cancel</button>
          <button onClick={() => mutation.mutate()} disabled={!file || !scopeReady || mutation.isPending} className="btn-primary">
            {mutation.isPending ? `Uploading… ${Math.round(uploadFraction * 100)}%` : 'Start import'}
          </button>
        </div>
      </div>
    </Modal>
  );
}
