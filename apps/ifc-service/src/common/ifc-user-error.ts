// Turns an import failure into a message the person who uploaded the file can act on. The raw error
// (with its stack) belongs in the service log only.

import {
  IFC_ERROR_MESSAGES, IFC_SKIP_REASONS, IFC_SKIPPED_TAIL, IFC_NO_VIEW_REASONS, IFC_NO_VIEW_TAIL, IFC_NO_FINGERPRINT_WARNING,
  type IfcErrorKind,
} from '@engineeringos/types';

export type { IfcErrorKind };

export function classifyIfcError(error: unknown, stage: string, source?: Uint8Array): IfcErrorKind {
  const err = error as { name?: string; code?: string; message?: string } | undefined;
  const message = err?.message ?? String(error);
  if (source && !looksLikeStep(source)) return 'not_ifc';
  if (err?.name === 'PostgresError') return 'database';
  if (/out of memory|memory access out of bounds|allocation failed|invalid (typed )?array length/i.test(message)) return 'too_large';
  if (stage === 'downloading') return 'storage';
  if (/web-ifc (failed to open|rejected)/i.test(message)) return 'not_ifc';
  if (err?.name === 'TypeError' || err?.name === 'RangeError' || /is not a function|cannot read propert|expressid|invalid ifc/i.test(message)) return 'invalid_data';
  if (stage === 'parsing') return 'not_ifc';
  return 'unknown';
}


export function ifcUserMessage(error: unknown, stage: string, source?: Uint8Array): string {
  return IFC_ERROR_MESSAGES[classifyIfcError(error, stage, source)];
}

function looksLikeStep(bytes: Uint8Array): boolean {
  return Buffer.from(bytes.subarray(0, 256)).toString('latin1').includes('ISO-10303-21');
}

// ── Warnings: the import succeeded, but something is missing. ──


export function skippedElementWarning(ifcType: string, guid: string, error: unknown): string {
  return `Not imported: ${ifcType} with GlobalId ${guid}, because ${IFC_SKIP_REASONS[classifyIfcError(error, 'extracting_properties')]}. ${IFC_SKIPPED_TAIL}`;
}

export function noViewWarning(error: unknown, stage: string): string {
  const reason = stage === 'uploading_fragments'
    ? IFC_NO_VIEW_REASONS.storage
    : classifyIfcError(error, stage) === 'too_large' ? IFC_NO_VIEW_REASONS.tooLarge : IFC_NO_VIEW_REASONS.geometry;
  return `${reason}. ${IFC_NO_VIEW_TAIL}`;
}

export const NO_FINGERPRINT_WARNING = IFC_NO_FINGERPRINT_WARNING;
