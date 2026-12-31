// Every message about an IFC import that a user may see. The IFC service writes these; the API passes through only
// these, so technical text stored by older versions never reaches a user. The raw errors belong in the service logs.

import { IFC_PROCESSING_STOPPED_MESSAGE, IFC_STOPPED_FOR_DELETE_MESSAGE } from './ifc-processing.types';

export type IfcErrorKind = 'not_ifc' | 'invalid_data' | 'too_large' | 'storage' | 'database' | 'unknown';

export const IFC_ERROR_MESSAGES: Record<IfcErrorKind, string> = {
  not_ifc: 'This file could not be read as an IFC model. Check that it is a complete .ifc (STEP) file, export it again from the authoring tool and upload it.',
  invalid_data: 'This IFC file has missing or invalid data, so it could not be processed. Check the project, site, building and storey records and the element GlobalIds, export it again and upload it.',
  too_large: 'This model is too large or complex to process. Split it by discipline or building and upload the parts.',
  storage: 'The uploaded file could not be retrieved from storage. Retry the import.',
  database: 'The model was read but could not be saved. Retry the import; if it fails again, contact your administrator.',
  unknown: 'The model could not be processed. Retry the import; if it fails again, export the IFC again or contact your administrator.',
};

export const IFC_SKIP_REASONS: Record<IfcErrorKind, string> = {
  not_ifc: 'its record could not be read',
  invalid_data: 'its data is missing or invalid',
  too_large: 'it is too large or complex to process',
  storage: 'it could not be read from storage',
  database: 'it could not be saved',
  unknown: 'its data could not be read',
};

export const IFC_NO_VIEW_REASONS = {
  storage: 'The 3D view was built but could not be saved to storage',
  tooLarge: 'The model is too large or complex to build a 3D view',
  geometry: 'The 3D view could not be built from the model geometry',
};
export const IFC_NO_VIEW_TAIL = 'Elements and properties were imported, but this model cannot be opened in the viewer. Delete it and upload it again; if it fails again, check the geometry in the authoring tool.';
export const IFC_NO_FINGERPRINT_WARNING = 'The source file fingerprint could not be recorded. No model content is affected.';
export const IFC_SKIPPED_TAIL = 'Check this element in the authoring tool and export again.';
export const IFC_EDIT_NOT_APPLIED = 'This change could not be applied, so the element was left as it was.';
export const IFC_NONE_APPLIED = 'None of the changes could be applied.';
export const IFC_SAVE_FAILED = 'Saving the edits failed.';

const RAW_EDIT = /Could not apply:[\s\S]*$/;

export function userFacingEditMessage(message: string): string {
  return message.replace(RAW_EDIT, IFC_EDIT_NOT_APPLIED);
}

export function userFacingImportError(error: string): string {
  const known = Object.values(IFC_ERROR_MESSAGES);
  if (known.includes(error) || error === IFC_PROCESSING_STOPPED_MESSAGE || error === IFC_STOPPED_FOR_DELETE_MESSAGE) return error;
  // Reasons here come from the editor's own checks; only the "Could not apply" ones carried raw text.
  if (error.startsWith(IFC_NONE_APPLIED)) return userFacingEditMessage(error);
  if (error.startsWith(IFC_SAVE_FAILED)) {
    const reason = known.find((m) => error === `${IFC_SAVE_FAILED} ${m}`);
    return reason ? error : `${IFC_SAVE_FAILED} Try again; if it fails again, contact your administrator.`;
  }
  // A version saved before edits were written for users: "Saving the edits failed: <raw>".
  if (error.startsWith('Saving the edits failed')) return `${IFC_SAVE_FAILED} Try again; if it fails again, contact your administrator.`;
  return IFC_ERROR_MESSAGES.unknown;
}

export function userFacingWarning(warning: string): string {
  const skipped = /^Not imported: (\w+) with GlobalId ([\w$]+), because ([^.]+)\. (.+)$/.exec(warning);
  if (skipped && Object.values(IFC_SKIP_REASONS).includes(skipped[3]) && skipped[4] === IFC_SKIPPED_TAIL) return warning;
  if (warning === IFC_NO_FINGERPRINT_WARNING) return warning;
  if (Object.values(IFC_NO_VIEW_REASONS).some((r) => warning === `${r}. ${IFC_NO_VIEW_TAIL}`)) return warning;

  const old = /^Skipped (\w+) ([\w$]+):/.exec(warning);
  if (old) return `Not imported: ${old[1]} with GlobalId ${old[2]}. ${IFC_SKIPPED_TAIL}`;
  if (warning.startsWith('Fragments generation/upload failed')) return `${IFC_NO_VIEW_REASONS.geometry}. ${IFC_NO_VIEW_TAIL}`;
  if (warning.startsWith('Provenance capture')) return IFC_NO_FINGERPRINT_WARNING;
  return 'Part of this model may not have imported correctly. Check it against the source file.';
}
