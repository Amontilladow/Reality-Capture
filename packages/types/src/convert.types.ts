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

// PDF Forge (Toolbox): Paperbat's offline PDF program running inside
// engineeringos-ai-service (apps/ai-service/app/routers/pdf_tools.py). The
// limit is for every file of one run together (a PDF plus, say, the PDFs joined
// to it); apps/ai-service's pdf_tools_max_upload_mb is the same number, kept in
// sync by hand.
export const PDF_FORGE_MAX_UPLOAD_MB = 25;
export const PDF_FORGE_MAX_UPLOAD_BYTES = PDF_FORGE_MAX_UPLOAD_MB * 1024 * 1024;
export const PDF_FORGE_MAX_EXTRA_FILES = 20;

/** Every PDF Forge tool, as routers/pdf_tools.py names it. */
export const PDF_FORGE_OPERATIONS = [
  'rotate', 'keep_pages', 'insert_blank', 'insert_file', 'merge', 'sign', 'insert_image', 'watermark', 'number',
  'crop', 'compress', 'protect', 'unlock', 'sanitize', 'fill_forms', 'from_images', 'export_docx', 'export_md',
  'export_html', 'to_images', 'inspect', 'preflight', 'forms', 'compare',
] as const;
export type PdfForgeOperation = (typeof PDF_FORGE_OPERATIONS)[number];

export interface PdfForgeStatus {
  /** False when Paperbat is not installed on the server (the build could not include it). */
  available: boolean;
  operations: string[];
}
