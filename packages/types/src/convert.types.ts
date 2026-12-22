// Magical converter (Toolbox): Filee's offline converter running inside
// engineeringos-ai-service (apps/ai-service/app/routers/convert.py).
// apps/ai-service's convert_max_upload_mb is the same number, kept in sync by
// hand, as the service's own safety-net check. The 512 MB service shares its
// memory with the AI assistant, so this stays small.
export const CONVERT_MAX_UPLOAD_MB = 20;
export const CONVERT_MAX_UPLOAD_BYTES = CONVERT_MAX_UPLOAD_MB * 1024 * 1024;

export interface ConvertFormat {
  /** Filee's format id, e.g. "pdf", "dwg", "heic". */
  id: string;
  /** Display name, e.g. "PDF". */
  name: string;
  /** image, document, spreadsheet, presentation, cad, vector, ebook, data, archive, ... */
  category: string;
  extensions: string[];
}

export interface ConvertFormatList {
  /** False when the converter is not installed on the server (the build could not include it). */
  available: boolean;
  formats: ConvertFormat[];
}

export interface ConvertTargets {
  source: ConvertFormat;
  /** Formats this file can be converted to on the server, in Filee's order. */
  targets: ConvertFormat[];
}
