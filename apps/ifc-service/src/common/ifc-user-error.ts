// Turns an import failure into a message the person who uploaded the file can act on. The raw error
// (with its stack) belongs in the service log only.

export type IfcErrorKind = 'not_ifc' | 'invalid_data' | 'too_large' | 'storage' | 'database' | 'unknown';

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

const MESSAGES: Record<IfcErrorKind, string> = {
  not_ifc: 'This file could not be read as an IFC model. Check that it is a complete .ifc (STEP) file, export it again from the authoring tool and upload it.',
  invalid_data: 'This IFC file has missing or invalid data, so it could not be processed. Check the project, site, building and storey records and the element GlobalIds, export it again and upload it.',
  too_large: 'This model is too large or complex to process. Split it by discipline or building and upload the parts.',
  storage: 'The uploaded file could not be retrieved from storage. Retry the import.',
  database: 'The model was read but could not be saved. Retry the import; if it fails again, contact your administrator.',
  unknown: 'The model could not be processed. Retry the import; if it fails again, export the IFC again or contact your administrator.',
};

export function ifcUserMessage(error: unknown, stage: string, source?: Uint8Array): string {
  return MESSAGES[classifyIfcError(error, stage, source)];
}

function looksLikeStep(bytes: Uint8Array): boolean {
  return Buffer.from(bytes.subarray(0, 256)).toString('latin1').includes('ISO-10303-21');
}

// ── Warnings: the import succeeded, but something is missing. ──

const SKIP_REASONS: Record<IfcErrorKind, string> = {
  not_ifc: 'its record could not be read',
  invalid_data: 'its data is missing or invalid',
  too_large: 'it is too large or complex to process',
  storage: 'it could not be read from storage',
  database: 'it could not be saved',
  unknown: 'its data could not be read',
};

export function skippedElementWarning(ifcType: string, guid: string, error: unknown): string {
  return `Not imported: ${ifcType} with GlobalId ${guid}, because ${SKIP_REASONS[classifyIfcError(error, 'extracting_properties')]}. Check this element in the authoring tool and export again.`;
}

export function noViewWarning(error: unknown, stage: string): string {
  const reason = stage === 'uploading_fragments'
    ? 'The 3D view was built but could not be saved to storage'
    : classifyIfcError(error, stage) === 'too_large'
      ? 'The model is too large or complex to build a 3D view'
      : 'The 3D view could not be built from the model geometry';
  return `${reason}. Elements and properties were imported, but this model cannot be opened in the viewer. Delete it and upload it again; if it fails again, check the geometry in the authoring tool.`;
}

export const NO_FINGERPRINT_WARNING = 'The source file fingerprint could not be recorded. No model content is affected.';
