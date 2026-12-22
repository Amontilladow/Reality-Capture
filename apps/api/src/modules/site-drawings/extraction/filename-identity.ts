import type { ExtractedDrawingFields } from '@engineeringos/types';
import { isPlausibleRevision } from './title-block-extractor';

// A file issued as "P0059-K00555-M4C-RV02-00-SD-ST-000001[00].pdf" names its own drawing number and revision:
// the number, then the revision in square brackets. Someone typed that on purpose, so it is the most reliable
// identity a file carries (22 Dec 2026: the title-block reader once took a number from the "Reference Drawings"
// table at the top of the sheet instead of the drawing's own number box).
//
// Deliberately narrow: square brackets only (round brackets keep their older, weaker meaning in
// filename-revision.ts), a number that looks like a drawing number, and a plausible revision.
const NAMED = /^(?<number>[A-Za-z0-9][A-Za-z0-9._-]{5,}?)\s*\[\s*(?<rev>[A-Za-z0-9]{1,3})\s*\]$/;

export function identityFromFilename(filename: string): { drawingNumber: string; revisionNumber: string } | null {
  const name = filename.replace(/^.*[\\/]/, '').replace(/\.[A-Za-z0-9]{2,4}$/, '').trim();
  const m = NAMED.exec(name);
  if (!m?.groups) return null;
  const { number, rev } = m.groups;
  if (!/\d/.test(number) || !/[-._]/.test(number) || !isPlausibleRevision(rev)) return null;
  return { drawingNumber: number, revisionNumber: rev.toUpperCase() };
}

const norm = (v: string | undefined | null) => (v ?? '').replace(/[\s_]+/g, '').toUpperCase();

export interface FilenameReconciliation {
  fields: ExtractedDrawingFields | null;
  // Set when the sheet and the file name disagree or the sheet gave nothing: the drawing goes to review with this note.
  reviewNote: string | null;
}

// The file name decides the drawing number and revision when it has them. The title block is the cross-check:
// agreement keeps the sheet's own reading untouched; disagreement (or no reading) uses the file name and sends the
// drawing to review with the reason, instead of registering a wrong number.
export function reconcileWithFilename(fields: ExtractedDrawingFields | null, filename: string): FilenameReconciliation {
  const named = identityFromFilename(filename);
  if (!named) return { fields, reviewNote: null };
  if (!fields?.drawingNumber) {
    const base: ExtractedDrawingFields = { ...(fields ?? { source: 'embedded_text' as const, confidence: 0 }), drawingNumber: named.drawingNumber, revisionNumber: named.revisionNumber, confidence: Math.min(fields?.confidence ?? 0, 0.4) };
    return { fields: base, reviewNote: `The sheet gave no drawing number. "${named.drawingNumber}" revision "${named.revisionNumber}" were taken from the file name. Check them against the drawing number box.` };
  }
  const sameNumber = norm(fields.drawingNumber) === norm(named.drawingNumber);
  const sameRevision = !fields.revisionNumber || norm(fields.revisionNumber) === norm(named.revisionNumber);
  if (sameNumber && sameRevision) return { fields: fields.revisionNumber ? fields : { ...fields, revisionNumber: named.revisionNumber }, reviewNote: null };
  if (sameNumber) {
    return { fields: { ...fields, revisionNumber: named.revisionNumber, confidence: Math.min(fields.confidence, 0.4) }, reviewNote: `The sheet shows revision "${fields.revisionNumber}" but the file name says "${named.revisionNumber}". The file name was used. Check it.` };
  }
  return {
    fields: { ...fields, drawingNumber: named.drawingNumber, revisionNumber: named.revisionNumber, confidence: Math.min(fields.confidence, 0.4) },
    reviewNote: `The sheet was read as "${fields.drawingNumber}", but the file name says "${named.drawingNumber}" revision "${named.revisionNumber}". The file name was used. Check it against the drawing number box.`,
  };
}
