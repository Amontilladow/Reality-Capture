import { randomUUID } from 'crypto';
import type { TransactionSql } from 'postgres';
import type { DocSource, SiteDrawingWorkflowStatus } from '@engineeringos/types';
import { parseDisciplineFromDrawingNumber, disciplineTabFor, DISCIPLINE_TAB_LABELS } from '@engineeringos/types';
import type { DocumentCategory, ContractorPartyType } from '@engineeringos/types';
import { DRAWING_NUMBER_WS_PATTERN, lockDrawingNumber, type DocumentIdentityScope } from './drawing-number';
import { compareRevisionOrder } from './extraction/revision-order';
import { resolveOrgMapping } from './extraction/org-mapping-lookup';
import { assessIdentityMatch, titlesCompatible } from './extraction/identity-match';
import type { ExtractedDrawingFields } from '@engineeringos/types';
import { recordDrawingChange, snapshotDrawing } from './drawing-change-events';

// ══════════════════════════════════════════════════════════════════════════
// THE drawing identity and revision resolver.
//
// Business invariant: a drawing is identified by  project + normalised
// Drawing Number  and by nothing else. The platform it came from (Aconex,
// BIM 360, Iconix, Procore, SharePoint...), the upload method (manual, ZIP,
// sync), a source file id or a filename are PROVENANCE: they are recorded on
// the revision they delivered, they never decide whether a drawing record
// exists.
//
// Every path that creates a drawing or adds a revision (manual register,
// Add Revision, ZIP/bulk import, connector sync, future integrations) calls
// resolveIncomingRevision() inside its own tenant transaction. Nothing else
// is allowed to INSERT INTO site_drawings / site_drawing_revisions for an
// incoming file. (Rename, split and resolve-review change identity
// deliberately and use claimDrawingNumber() instead; see drawing-number.ts.)
//
// What it decides, in order, under a per-(project, number) advisory lock:
//   1. no drawing with this number   -> create the drawing + first revision
//   2. this exact source file is already tracked here
//        same revision label         -> refresh it in place          (unchanged)
//        new label (new file version)-> supersede + promote          (revision_added)
//   3. byte-identical file already stored on the drawing            (unchanged)
//   4. revision label already on the drawing
//        no content difference found -> nothing to do                (unchanged)
//        different content           -> conflict record, both files kept, nothing promoted (conflict)
//   5. new revision label, compared with the CURRENT revision
//        newer + identity confirmed  -> becomes current, old one superseded
//        older (identity confirmed)  -> kept as history, current untouched
//        ambiguous/unverified/title mismatch -> kept, flagged        (conflict)
//
// Nothing is ever deleted or overwritten: an original file is never replaced.
// A same-revision-different-content file is preserved in its own conflict
// record (site_drawing_revision_conflicts) with full provenance for both
// files; no revision number is invented and neither file is promoted until an
// authorised person resolves it. (Before migration 115 exists the previous
// behaviour, a flagged "<label>-vN" row, is used as a transitional fallback.)
// ══════════════════════════════════════════════════════════════════════════

export const UNVERIFIED_REVISION_NUMBER = 'UNVERIFIED';

export type IdentityEvidence =
  | { verdict: 'confirmed' }
  | { verdict: 'title_conflict'; existingTitle: string; incomingTitle: string }
  | { verdict: 'uncertain'; reason: string };

export type ResolutionOutcome = 'created' | 'revision_added' | 'unchanged' | 'historical_added' | 'conflict';

export interface IncomingRevision {
  companyId: string;
  projectId: string;
  origin: 'manual' | 'import' | 'sync';

  drawingNumber: string;
  drawingTitle: string | null;
  discipline?: string | null;
  buildingOrZone?: string | null;
  floorOrLevel?: string | null;
  originator?: string | null;
  responsibleSubcontractor?: string | null;

  // Projects Documents Hub (migration 131). Omitted = SITE_DRAWING, the behaviour every existing path relies on.
  // For every other category the contractor (and its party type) is part of the document's identity, and the
  // discipline is the tab label the uploader chose (validated by the caller and by the database).
  documentCategory?: DocumentCategory;
  contractorId?: string | null;
  submissionType?: ContractorPartyType | null;

  // null / blank = the source did not say; NEVER invented (stored as UNVERIFIED and flagged).
  revisionNumber: string | null;
  // True when `revisionNumber` is only a hint (for example read from the file name because the drawing itself
  // showed none). It is stored as given so a reviewer sees it, but it never makes the file the current revision
  // of a drawing that already exists: that goes to review, exactly like a revision that could not be determined.
  revisionUnconfirmed?: boolean;
  workflowStatus: SiteDrawingWorkflowStatus;
  sourceStatusRaw?: string | null;
  issueDate?: string | null;
  sourceModifiedAt?: string | null;
  sourceWebUrl?: string | null;
  fileSizeBytes?: number | null;
  contentHash?: string | null;
  storageKey?: string | null;

  // Provenance only.
  sourceProvider: DocSource;
  sourceFileId?: string | null;
  sourceRevisionId?: string | null;
  uploadedBy?: string | null;
  importBatchId?: string | null;

  extractionStatus: 'CONFIRMED' | 'NEEDS_REVIEW' | 'MANUAL';
  extractedFieldsRaw?: unknown;
  reviewNote?: string | null;
  // Evidence that the file really is this drawing. `extracted` (undefined = the path has no
  // extraction: manual / connector metadata, treated as confirmed; null = extraction found
  // nothing) is assessed against the existing drawing's title once the drawing is found.
  identity?: IdentityEvidence;
  extracted?: ExtractedDrawingFields | null;
  // Connector metadata path: the source reports a title; a different title under the same number is a possible collision.
  compareTitle?: boolean;
  // Notification context: groups the events of one bulk operation; names a non-human actor.
  batchId?: string | null;
  actorLabel?: string | null;
}

export interface ResolutionResult {
  outcome: ResolutionOutcome;
  drawingId: string;
  // The revision row this call created or refreshed (null for a pure no-op).
  revisionId: string | null;
  currentRevisionId: string | null;
  currentRevisionNumber: string | null;
  // The label actually stored (differs from the incoming one on a conflict).
  storedRevisionNumber: string | null;
  supersededRevisionId: string | null;
  // True when the uploaded file (storageKey) was NOT kept by any revision:
  // the caller owns deleting that orphaned object.
  uploadedFileUnused: boolean;
  reason: string;
  // Set when the outcome is 'conflict' and the incoming file was kept in a conflict record.
  conflictId?: string | null;
}

const clean = (v: string | null | undefined): string | null => (v && v.trim() !== '' ? v.trim() : null);

export function identityScopeOf(inc: Pick<IncomingRevision, 'documentCategory' | 'contractorId'>): DocumentIdentityScope {
  const documentCategory = inc.documentCategory ?? 'SITE_DRAWING';
  return { documentCategory, contractorId: documentCategory === 'SITE_DRAWING' ? null : (inc.contractorId ?? null) };
}
const labelOf = (v: string | null | undefined): string => (clean(v) ?? UNVERIFIED_REVISION_NUMBER).slice(0, 50);
const sameLabel = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

interface DrawingRow {
  id: string; drawingTitle: string; discipline: string | null; buildingOrZone: string | null; floorOrLevel: string | null;
  originator: string | null; responsibleSubcontractor: string | null; currentRevisionId: string | null; sourceWebUrl: string | null;
}
interface RevRow {
  id: string; drawingId: string; revisionNumber: string; contentHash: string | null; fileSizeBytes: string | number | null;
  isSuperseded: boolean; workflowStatus: string; sourceProvider: string | null; sourceFileId: string | null; sourceStatusRaw: string | null;
}

// Public entry point: resolves the incoming revision, then records what ACTUALLY changed on the drawing
// (new drawing, different current revision, different status) in the notification outbox, inside the
// caller's transaction. An unchanged result records nothing.
export async function resolveIncomingRevision(sql: TransactionSql, inc: IncomingRevision): Promise<ResolutionResult> {
  const scope = identityScopeOf(inc);
  if (scope.documentCategory !== 'SITE_DRAWING' && !scope.contractorId) {
    // Never reached through the service (it validates first); the database refuses it too. Missing contractor
    // information must never let one contractor's document merge with, or supersede, another's.
    throw new Error(`A ${scope.documentCategory} document needs its contractor; nothing was stored.`);
  }
  await lockDrawingNumber(sql, inc.projectId, inc.drawingNumber, scope);
  const [existing] = await sql<{ id: string }[]>`
    SELECT id FROM site_drawings
    WHERE project_id = ${inc.projectId} AND document_category = ${scope.documentCategory} AND contractor_id IS NOT DISTINCT FROM ${scope.contractorId}::uuid
      AND lower(btrim(regexp_replace(drawing_number, ${DRAWING_NUMBER_WS_PATTERN}, ' ', 'g')))
        = lower(btrim(regexp_replace(${inc.drawingNumber}::text, ${DRAWING_NUMBER_WS_PATTERN}, ' ', 'g')))
    ORDER BY created_at, id LIMIT 1
  `;
  const before = existing ? await snapshotDrawing(sql, existing.id) : null;
  const result = await resolveCore(sql, inc);
  const after = await snapshotDrawing(sql, result.drawingId);
  await recordDrawingChange(sql, before, after, {
    companyId: inc.companyId, actorUserId: inc.uploadedBy ?? null, batchId: inc.batchId ?? inc.importBatchId ?? null,
    actorLabel: inc.actorLabel ?? (inc.uploadedBy ? null : inc.origin === 'sync' ? `${inc.sourceProvider} sync` : inc.origin === 'import' ? 'bulk import' : null),
  });
  return result;
}

async function resolveCore(sql: TransactionSql, inc: IncomingRevision): Promise<ResolutionResult> {
  const scope = identityScopeOf(inc);
  await lockDrawingNumber(sql, inc.projectId, inc.drawingNumber, scope);
  const label = labelOf(inc.revisionNumber);

  // ── Identity: Site Drawings = project + normalised number, nothing else; every other category =
  //    project + category + contractor + normalised number (migration 131). Discipline is never part of it. ──
  const [drawing] = await sql<DrawingRow[]>`
    SELECT id, drawing_title, discipline, building_or_zone, floor_or_level, originator, responsible_subcontractor,
           current_revision_id, source_web_url
    FROM site_drawings
    WHERE project_id = ${inc.projectId} AND document_category = ${scope.documentCategory} AND contractor_id IS NOT DISTINCT FROM ${scope.contractorId}::uuid
      AND lower(btrim(regexp_replace(drawing_number, ${DRAWING_NUMBER_WS_PATTERN}, ' ', 'g')))
        = lower(btrim(regexp_replace(${inc.drawingNumber}::text, ${DRAWING_NUMBER_WS_PATTERN}, ' ', 'g')))
    ORDER BY created_at, id
    LIMIT 1
  `;

  if (!drawing) return createDrawing(sql, inc, label);

  const identity: IdentityEvidence = inc.identity
    ?? (inc.extracted !== undefined
      ? assessIdentityMatch(inc.extracted, drawing.drawingTitle)
      : inc.compareTitle && clean(inc.drawingTitle) && !titlesCompatible(drawing.drawingTitle, inc.drawingTitle as string)
        ? { verdict: 'title_conflict' as const, existingTitle: drawing.drawingTitle, incomingTitle: inc.drawingTitle as string }
        : { verdict: 'confirmed' as const });
  const revisions = await sql<RevRow[]>`
    SELECT id, drawing_id, revision_number, content_hash, file_size_bytes, is_superseded, workflow_status, source_provider, source_file_id, source_status_raw
    FROM site_drawing_revisions WHERE drawing_id = ${drawing.id}
  `;
  const current = revisions.find((r) => r.id === drawing.currentRevisionId) ?? null;
  const result = (outcome: ResolutionOutcome, extra: Partial<ResolutionResult> & { reason: string }): ResolutionResult => ({
    outcome, drawingId: drawing.id, revisionId: null, currentRevisionId: drawing.currentRevisionId, currentRevisionNumber: current?.revisionNumber ?? null,
    storedRevisionNumber: null, supersededRevisionId: null, uploadedFileUnused: false, ...extra,
  });

  // ── 2. Is this exact source file already tracked in this project? ───────
  if (inc.sourceFileId) {
    const [tracked] = await sql<RevRow[]>`
      SELECT id, drawing_id, revision_number, content_hash, file_size_bytes, is_superseded, workflow_status, source_provider, source_file_id, source_status_raw
      FROM site_drawing_revisions
      WHERE project_id = ${inc.projectId} AND source_provider = ${inc.sourceProvider} AND source_file_id = ${inc.sourceFileId}
    `;
    if (tracked) {
      if (tracked.drawingId !== drawing.id) {
        // The source now reports a different number for a file we already hold under another drawing.
        // Identity is never moved silently: leave everything as it is and say so.
        return result('unchanged', { uploadedFileUnused: !!inc.storageKey, reason: `Source file ${inc.sourceFileId} is already tracked on another drawing in this project; the source's number changed. Nothing was moved.` });
      }
      const sameRev = sameLabel(tracked.revisionNumber, label) || label === UNVERIFIED_REVISION_NUMBER;
      if (sameRev || tracked.id !== drawing.currentRevisionId) {
        await refreshTracked(sql, inc, tracked, drawing, tracked.id === drawing.currentRevisionId && sameRev);
        return result('unchanged', { revisionId: tracked.id, uploadedFileUnused: !!inc.storageKey, reason: 'Same source file and revision: refreshed in place, nothing new created.' });
      }
      // The tracked file now reports a label that another stored revision already carries: two files claim one
      // revision. Never invent a label; preserve it as a conflict for a reviewer.
      const labelOwner = revisions.find((r) => sameLabel(r.revisionNumber, label));
      if (labelOwner) {
        const why = `The tracked source file ${inc.sourceFileId} now reports revision "${label}", which already exists on this drawing as a different stored revision. `
          + `Both are preserved; nothing was promoted and no revision number was invented.`;
        const conflictId = await recordConflict(sql, inc, drawing.id, labelOwner.id, label, why);
        return result('conflict', { conflictId, storedRevisionNumber: null, reason: why });
      }
      // New version of the file that currently drives the drawing: it hands over its source tag and is superseded.
      await sql`UPDATE site_drawing_revisions SET is_superseded = true, source_provider = NULL, source_file_id = NULL, updated_at = now() WHERE id = ${tracked.id}`;
      const stored = label; // a label already owned by another stored revision was routed to the conflict queue above
      const revisionId = await insertRevision(sql, inc, drawing.id, stored, { supersedes: tracked.id, extractionStatus: inc.extractionStatus, reviewNote: inc.reviewNote ?? null, isSuperseded: false });
      await promote(sql, drawing.id, revisionId, inc.workflowStatus);
      await fillMetadata(sql, inc, drawing, true);
      return result('revision_added', { revisionId, currentRevisionId: revisionId, currentRevisionNumber: stored, storedRevisionNumber: stored, supersededRevisionId: tracked.id, reason: `New version of the tracked source file became the current revision (${stored}).` });
    }
  }

  // ── 3. Byte-identical content already stored on this drawing ────────────
  if (inc.contentHash) {
    const dup = revisions.find((r) => r.contentHash === inc.contentHash);
    if (dup) {
      await fillMetadata(sql, inc, drawing, false);
      return result('unchanged', { revisionId: dup.id, uploadedFileUnused: !!inc.storageKey, reason: `Identical file already stored as revision ${dup.revisionNumber}; no duplicate revision created.` });
    }
  }

  // ── 4. Revision label already used on this drawing ──────────────────────
  const clash = revisions.find((r) => sameLabel(r.revisionNumber, label));
  if (clash) {
    const incomingSize = inc.fileSizeBytes ?? null;
    const clashSize = clash.fileSizeBytes === null ? null : Number(clash.fileSizeBytes);
    const hashesDiffer = !!inc.contentHash && !!clash.contentHash; // equal hashes were handled in step 3
    const sizesDiffer = incomingSize !== null && clashSize !== null && incomingSize !== clashSize;
    const unverified = label === UNVERIFIED_REVISION_NUMBER;
    // Without a hash on both sides (connector syncs carry none) only a size difference proves different content.
    if (!hashesDiffer && !sizesDiffer && !(unverified && inc.contentHash)) {
      await fillMetadata(sql, inc, drawing, false);
      return result('unchanged', { revisionId: clash.id, uploadedFileUnused: !!inc.storageKey, reason: `Revision ${clash.revisionNumber} already exists with no detectable content difference; nothing created.` });
    }
    const why = `A different file arrived for revision "${label}", which already exists on this drawing (${clash.contentHash && inc.contentHash ? 'content hash differs' : 'file size differs'}). `
      + `Both files are preserved and neither is current-by-default: an authorised reviewer must decide. No revision number was invented.`;
    const conflictId = await recordConflict(sql, inc, drawing.id, clash.id, label, why);
    return result('conflict', { conflictId, storedRevisionNumber: null, reason: why });
  }

  // ── 5. A new revision label: where does it sit relative to the current one? ──
  const chronology = current ? compareRevisionOrder(current.revisionNumber, label) : 'incoming_newer';
  const identityOk = identity.verdict === 'confirmed';
  const reviewText = identity.verdict === 'title_conflict'
    ? `Drawing ${inc.drawingNumber} already exists with title "${identity.existingTitle}"; this file's title ("${identity.incomingTitle}") does not match. Possible number collision between two different drawings: verify before it replaces the current revision.`
    : identity.verdict === 'uncertain'
      ? `${identity.reason} Verify this really is a new revision of drawing ${inc.drawingNumber}.`
      : label === UNVERIFIED_REVISION_NUMBER
        ? 'The revision of this file could not be determined. It is stored for review and was not made current.'
        : inc.revisionUnconfirmed
          ? `Revision "${label}" was only taken from the file name, so this file was not made current. Check the title block, then confirm it as a new revision.`
        : chronology !== 'incoming_newer'
          ? `Revision "${label}" could not be confirmed as newer than the current revision "${current?.revisionNumber ?? 'none'}"; verify the revision order.`
          : null;

  // Safeguard 3 (Projects Documents Hub): a document of a non-drawing category whose incoming discipline tab
  // differs from the document's own, or that already has an unresolved discipline conflict, never supersedes
  // anything automatically. The file is kept for review, where a person decides: a genuine new revision of this
  // document (confirm), or a separate document (split, with its own number).
  if (scope.documentCategory !== 'SITE_DRAWING') {
    const review = await disciplineReview(sql, inc, drawing);
    if (review) {
      const revisionId = await insertRevision(sql, inc, drawing.id, label, {
        supersedes: null, extractionStatus: 'CONFLICT', reviewNote: review.note, isSuperseded: false, proposedDiscipline: review.proposedDiscipline,
      });
      return result('conflict', { revisionId, storedRevisionNumber: label, reason: review.note });
    }
  }

  if (chronology === 'incoming_newer' && identityOk && label !== UNVERIFIED_REVISION_NUMBER && !inc.revisionUnconfirmed) {
    const revisionId = await insertRevision(sql, inc, drawing.id, label, { supersedes: current?.id ?? null, extractionStatus: inc.extractionStatus, reviewNote: inc.reviewNote ?? null, isSuperseded: false });
    if (current) await sql`UPDATE site_drawing_revisions SET is_superseded = true, updated_at = now() WHERE id = ${current.id}`;
    await promote(sql, drawing.id, revisionId, inc.workflowStatus);
    await fillMetadata(sql, inc, drawing, false);
    return result('revision_added', { revisionId, currentRevisionId: revisionId, currentRevisionNumber: label, storedRevisionNumber: label, supersededRevisionId: current?.id ?? null, reason: `Revision ${label} added to the existing drawing and made current${current ? `; ${current.revisionNumber} superseded` : ''}.` });
  }

  if (chronology === 'incoming_older' && identityOk) {
    // History is preserved; the current revision is never downgraded.
    const revisionId = await insertRevision(sql, inc, drawing.id, label, { supersedes: null, extractionStatus: inc.extractionStatus, reviewNote: `Older than the current revision ${current?.revisionNumber}; stored as superseded history.`, isSuperseded: true });
    return result('historical_added', { revisionId, storedRevisionNumber: label, reason: `Revision ${label} is older than the current ${current?.revisionNumber}: kept as superseded history, current revision unchanged.` });
  }

  const revisionId = await insertRevision(sql, inc, drawing.id, label, { supersedes: null, extractionStatus: 'CONFLICT', reviewNote: reviewText ?? 'Needs review.', isSuperseded: false });
  return result('conflict', { revisionId, storedRevisionNumber: label, reason: reviewText ?? 'Needs review.' });
}

// ── helpers ────────────────────────────────────────────────────────────────

// Raised when two different files claim one revision but the conflict review queue (migration 115) is not installed.
// There is NO fallback: inventing a revision label ("Rev01-v2") is prohibited under every circumstance. The caller's
// transaction is rolled back, nothing is stored, and the operator is told exactly what to do.
export class ConflictQueueUnavailableError extends Error {
  readonly code = 'CONFLICT_QUEUE_UNAVAILABLE';
  constructor() {
    super('A different file claims an existing revision, but the revision-conflict review queue is not installed on this database (migration 115 is not applied). '
      + 'The file was NOT stored and no revision number was invented. Apply migration 115, then import the file again.');
  }
}

// Preserves a same-revision/different-content file in the conflict review queue and returns the conflict id.
// A repeat of the very same incoming file while a conflict is open returns the existing record instead of piling up duplicates.
async function recordConflict(sql: TransactionSql, inc: IncomingRevision, drawingId: string, existingRevisionId: string, label: string, why: string): Promise<string> {
  try {
    return await sql.savepoint(async (sp) => {
      if (inc.contentHash) {
        const [open] = await sp<{ id: string }[]>`
          SELECT id FROM site_drawing_revision_conflicts
          WHERE existing_revision_id = ${existingRevisionId} AND incoming_content_hash = ${inc.contentHash} AND status = 'OPEN'
        `;
        if (open) return open.id;
      }
      const [row] = await sp<{ id: string }[]>`
        INSERT INTO site_drawing_revision_conflicts (
          company_id, project_id, drawing_id, existing_revision_id, revision_number, incoming_storage_key, incoming_content_hash,
          incoming_file_size, incoming_source_provider, incoming_source_file_id, incoming_source_revision_id, incoming_source_web_url,
          incoming_workflow_status, incoming_uploaded_by, incoming_import_batch_id, incoming_metadata, reason
        ) VALUES (
          ${inc.companyId}, ${inc.projectId}, ${drawingId}, ${existingRevisionId}, ${label}, ${inc.storageKey ?? null}, ${inc.contentHash ?? null},
          ${inc.fileSizeBytes ?? null}, ${inc.sourceProvider}, ${inc.sourceFileId ?? null}, ${inc.sourceRevisionId ?? null}, ${inc.sourceWebUrl ?? null},
          ${inc.workflowStatus}, ${inc.uploadedBy ?? null}, ${inc.importBatchId ?? null},
          ${sp.json({ drawingTitle: inc.drawingTitle ?? null, discipline: inc.discipline ?? null, issueDate: inc.issueDate ?? null, sourceStatusRaw: inc.sourceStatusRaw ?? null, origin: inc.origin } as never)},
          ${why}
        ) RETURNING id
      `;
      return row.id;
    });
  } catch (err) {
    if ((err as { code?: string })?.code === '42P01') throw new ConflictQueueUnavailableError();
    throw err;
  }
}

// The originator of a drawing is the user who uploaded it (owner decision); null when no user is involved
// (a connector sync). An explicit originator, or one a project's org mapping resolves, is never overwritten here.
async function uploaderName(sql: TransactionSql, userId: string | null | undefined): Promise<string | null> {
  if (!userId) return null;
  const [u] = await sql<{ firstName: string | null; lastName: string | null }[]>`SELECT first_name, last_name FROM users WHERE id = ${userId}`;
  const name = [u?.firstName, u?.lastName].filter(Boolean).join(' ').trim();
  return name || null;
}

// The discipline code printed in the drawing number (...-SD-CW-...) wins; otherwise whatever the source supplied.
// Outside Site Drawings the discipline is the tab the uploader chose (drawing-number codes do not apply).
function disciplineFor(inc: IncomingRevision): string | null | undefined {
  if ((inc.documentCategory ?? 'SITE_DRAWING') !== 'SITE_DRAWING') return inc.discipline;
  return parseDisciplineFromDrawingNumber(inc.drawingNumber) ?? inc.discipline;
}

// Why an incoming file for an existing non-drawing document must go to review instead of being promoted, or null.
async function disciplineReview(sql: TransactionSql, inc: IncomingRevision, drawing: DrawingRow): Promise<{ note: string; proposedDiscipline: string | null } | null> {
  const existingTab = disciplineTabFor(drawing.discipline);
  const incomingTab = clean(inc.discipline) ? disciplineTabFor(inc.discipline) : existingTab;
  if (incomingTab !== existingTab) {
    return {
      proposedDiscipline: clean(inc.discipline),
      note: `Discipline conflict: this document is filed under ${DISCIPLINE_TAB_LABELS[existingTab]}, but this file was uploaded under ${DISCIPLINE_TAB_LABELS[incomingTab]}. `
        + 'It was kept for review and has not superseded anything. Confirm it as a new revision of this document, or split it into a separate document with its own number.',
    };
  }
  const [open] = await sql<{ revisionNumber: string }[]>`
    SELECT revision_number FROM site_drawing_revisions
    WHERE drawing_id = ${drawing.id} AND extraction_status = 'CONFLICT' AND proposed_discipline IS NOT NULL
    ORDER BY created_at LIMIT 1
  `;
  if (open) {
    return {
      proposedDiscipline: null,
      note: `This document has an unresolved discipline conflict (revision ${open.revisionNumber}). `
        + 'To keep the revision history in order, this file was kept for review and has not superseded anything until that conflict is resolved.',
    };
  }
  return null;
}

async function createDrawing(sql: TransactionSql, inc: IncomingRevision, label: string): Promise<ResolutionResult> {
  const scope = identityScopeOf(inc);
  const isDrawing = scope.documentCategory === 'SITE_DRAWING';
  // Org mappings (number pattern -> originator / subcontractor) belong to the drawing register only.
  const needsMapping = isDrawing && (inc.originator === undefined || inc.responsibleSubcontractor === undefined);
  const mapped = needsMapping ? await resolveOrgMapping(sql, inc.projectId, inc.drawingNumber) : { originator: undefined, responsibleSubcontractor: undefined };
  const title = clean(inc.drawingTitle) ?? inc.drawingNumber.trim();
  const uploader = inc.originator === undefined ? await uploaderName(sql, inc.uploadedBy) : null;
  const [drawing] = await sql<{ id: string }[]>`
    INSERT INTO site_drawings (
      company_id, project_id, drawing_number, drawing_title, discipline, building_or_zone, floor_or_level,
      originator, responsible_subcontractor, source_provider, source_file_id, source_web_url, created_by, current_workflow_status,
      document_category, contractor_id, submission_type
    ) VALUES (
      ${inc.companyId}, ${inc.projectId}, ${inc.drawingNumber}, ${title}, ${clean(disciplineFor(inc))}, ${clean(inc.buildingOrZone)}, ${clean(inc.floorOrLevel)},
      ${inc.originator ?? uploader ?? mapped.originator ?? null}, ${inc.responsibleSubcontractor ?? mapped.responsibleSubcontractor ?? null},
      ${inc.sourceProvider}, ${inc.sourceFileId ?? randomUUID()}, ${inc.sourceWebUrl ?? null}, ${inc.uploadedBy ?? null}, ${inc.workflowStatus},
      ${scope.documentCategory}, ${scope.contractorId}, ${isDrawing ? null : (inc.submissionType ?? null)}
    ) RETURNING id
  `;
  const revisionId = await insertRevision(sql, inc, drawing.id, label, { supersedes: null, extractionStatus: inc.extractionStatus, reviewNote: inc.reviewNote ?? null, isSuperseded: false });
  await sql`UPDATE site_drawings SET current_revision_id = ${revisionId} WHERE id = ${drawing.id}`;
  return {
    outcome: 'created', drawingId: drawing.id, revisionId, currentRevisionId: revisionId, currentRevisionNumber: label, storedRevisionNumber: label,
    supersededRevisionId: null, uploadedFileUnused: false, reason: `New ${isDrawing ? 'drawing' : 'document'} created with revision ${label}.`,
  };
}

async function insertRevision(
  sql: TransactionSql, inc: IncomingRevision, drawingId: string, label: string,
  o: { supersedes: string | null; extractionStatus: 'CONFIRMED' | 'NEEDS_REVIEW' | 'MANUAL' | 'CONFLICT'; reviewNote: string | null; isSuperseded: boolean; proposedDiscipline?: string | null },
): Promise<string> {
  const issueDate = inc.issueDate && !Number.isNaN(new Date(inc.issueDate).getTime()) ? inc.issueDate : null;
  const syncStatus = inc.origin === 'sync' ? 'SYNCED' : 'NOT_APPLICABLE';
  const [row] = await sql<{ id: string }[]>`
    INSERT INTO site_drawing_revisions (
      company_id, project_id, drawing_id, revision_number, workflow_status, source_status_raw, issue_date, source_modified_at,
      source_web_url, file_size_bytes, content_hash, storage_key, supersedes_revision_id, is_superseded, synchronization_status,
      last_verified_at, uploaded_by, source_provider, source_file_id, source_revision_id, extraction_status, extracted_fields_raw,
      import_batch_id, review_notes, proposed_discipline
    ) VALUES (
      ${inc.companyId}, ${inc.projectId}, ${drawingId}, ${label}, ${inc.workflowStatus}, ${inc.sourceStatusRaw ?? null}, ${issueDate}, ${inc.sourceModifiedAt ?? null},
      ${inc.sourceWebUrl ?? null}, ${inc.fileSizeBytes ?? null}, ${inc.contentHash ?? null}, ${inc.storageKey ?? null}, ${o.supersedes}, ${o.isSuperseded}, ${syncStatus},
      ${inc.origin === 'sync' ? sql`now()` : null}, ${inc.uploadedBy ?? null},
      ${inc.sourceFileId ? inc.sourceProvider : null}, ${inc.sourceFileId ?? null}, ${inc.sourceRevisionId ?? null}, ${o.extractionStatus},
      ${inc.extractedFieldsRaw === undefined || inc.extractedFieldsRaw === null ? null : sql.json(inc.extractedFieldsRaw as never)},
      ${inc.importBatchId ?? null}, ${o.reviewNote}, ${o.proposedDiscipline ?? null}
    ) RETURNING id
  `;
  return row.id;
}

async function promote(sql: TransactionSql, drawingId: string, revisionId: string, status: SiteDrawingWorkflowStatus): Promise<void> {
  await sql`
    UPDATE site_drawings SET current_revision_id = ${revisionId}, current_workflow_status = ${status}, current_is_superseded = false, updated_at = now()
    WHERE id = ${drawingId}
  `;
}

// A tracked source file re-seen at its source: its own row is refreshed. A status the source could not map
// (UNKNOWN) never overwrites a status someone already set; an empty value never overwrites a real one.
async function refreshTracked(sql: TransactionSql, inc: IncomingRevision, tracked: RevRow, drawing: DrawingRow, isCurrent: boolean): Promise<void> {
  // The status is taken from the source only when the SOURCE changed its own status text since the last
  // look; an unchanged source value must not undo a decision recorded here in the meantime.
  const sourceChanged = (inc.sourceStatusRaw ?? null) !== (tracked.sourceStatusRaw ?? null);
  const status = inc.workflowStatus === 'UNKNOWN' || !sourceChanged ? tracked.workflowStatus : inc.workflowStatus;
  await sql`
    UPDATE site_drawing_revisions SET
      workflow_status = ${status}, source_status_raw = COALESCE(${inc.sourceStatusRaw ?? null}, source_status_raw),
      source_modified_at = COALESCE(${inc.sourceModifiedAt ?? null}, source_modified_at), source_web_url = COALESCE(${inc.sourceWebUrl ?? null}, source_web_url),
      file_size_bytes = COALESCE(${inc.fileSizeBytes ?? null}, file_size_bytes), synchronization_status = ${inc.origin === 'sync' ? 'SYNCED' : 'NOT_APPLICABLE'},
      last_verified_at = now(), updated_at = now()
    WHERE id = ${tracked.id}
  `;
  if (isCurrent) {
    await sql`UPDATE site_drawings SET current_workflow_status = ${status}, updated_at = now() WHERE id = ${drawing.id}`;
    await fillMetadata(sql, inc, drawing, true);
  }
}

// Fill-only merge: an incoming value fills a field that is empty and never replaces one that has a value.
// `authoritative` (the tracked source's own re-sync) may refresh a non-empty field with a non-empty value.
async function fillMetadata(sql: TransactionSql, inc: IncomingRevision, d: DrawingRow, authoritative: boolean): Promise<void> {
  const pick = (existing: string | null, incoming: string | null | undefined) => {
    const v = clean(incoming);
    if (!v) return existing;
    return authoritative ? v : (existing ?? v);
  };
  const uploader = clean(inc.originator) ? null : await uploaderName(sql, inc.uploadedBy);
  const next = {
    title: authoritative ? (clean(inc.drawingTitle) ?? d.drawingTitle) : d.drawingTitle,
    discipline: pick(d.discipline, disciplineFor(inc)), zone: pick(d.buildingOrZone, inc.buildingOrZone), level: pick(d.floorOrLevel, inc.floorOrLevel),
    originator: pick(d.originator, inc.originator ?? uploader), responsible: pick(d.responsibleSubcontractor, inc.responsibleSubcontractor),
    url: pick(d.sourceWebUrl, inc.sourceWebUrl),
  };
  if (next.title === d.drawingTitle && next.discipline === d.discipline && next.zone === d.buildingOrZone && next.level === d.floorOrLevel
    && next.originator === d.originator && next.responsible === d.responsibleSubcontractor && next.url === d.sourceWebUrl) return;
  await sql`
    UPDATE site_drawings SET drawing_title = ${next.title}, discipline = ${next.discipline}, building_or_zone = ${next.zone}, floor_or_level = ${next.level},
      originator = ${next.originator}, responsible_subcontractor = ${next.responsible}, source_web_url = ${next.url}, updated_at = now()
    WHERE id = ${d.id}
  `;
}
