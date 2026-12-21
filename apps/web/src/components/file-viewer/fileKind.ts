// Decides which in-app viewer a file opens in. Pure and dependency-free so it
// can be unit tested and imported by any page without pulling in a viewer.
//
// The extension wins over the MIME type: several upload paths store a generic
// type (application/octet-stream), and the storage layer serves every
// download as octet-stream, so the name is the more reliable signal.

export type FileKind =
  | 'pdf'
  | 'image'
  | 'video'
  | 'audio'
  | 'docx'
  | 'pptx'
  | 'sheet'
  | 'csv'
  | 'dxf'
  | 'dwg'
  | 'stl'
  | 'text'
  | 'unsupported';

const BY_EXTENSION: Record<string, FileKind> = {
  pdf: 'pdf',
  png: 'image', jpg: 'image', jpeg: 'image', gif: 'image', webp: 'image', bmp: 'image', avif: 'image',
  mp4: 'video', webm: 'video', mov: 'video', m4v: 'video', ogv: 'video',
  mp3: 'audio', wav: 'audio', m4a: 'audio', ogg: 'audio', aac: 'audio',
  docx: 'docx',
  pptx: 'pptx',
  xlsx: 'sheet', xlsm: 'sheet',
  csv: 'csv',
  dxf: 'dxf',
  dwg: 'dwg',
  stl: 'stl',
  txt: 'text', md: 'text', json: 'text', xml: 'text', log: 'text',
};

// DWG is converted to DXF in the browser by dwg-to-dxf (acadrust, MPL-2.0),
// then shown like DXF. No GPL component (owner decision, 2026-12-10).
//
// SVG is deliberately not an image here: it can carry script, and these files
// come from other users. It downloads instead.

const BY_MIME: Array<[RegExp, FileKind]> = [
  [/^application\/pdf$/, 'pdf'],
  [/^image\/(png|jpe?g|gif|webp|bmp|avif)$/, 'image'],
  [/^video\/(mp4|webm|quicktime|ogg)$/, 'video'],
  [/^audio\/(mpeg|wav|x-wav|mp4|ogg|aac)$/, 'audio'],
  [/^application\/vnd\.openxmlformats-officedocument\.wordprocessingml\.document$/, 'docx'],
  [/^application\/vnd\.openxmlformats-officedocument\.presentationml\.presentation$/, 'pptx'],
  [/^application\/vnd\.openxmlformats-officedocument\.spreadsheetml\.sheet$/, 'sheet'],
  [/^text\/csv$/, 'csv'],
  [/^(image\/vnd\.dxf|application\/dxf)$/, 'dxf'],
  [/^(image\/vnd\.dwg|application\/acad|application\/x-dwg)$/, 'dwg'],
  [/^(model\/stl|application\/(vnd\.ms-pki\.stl|sla))$/, 'stl'],
  [/^text\/plain$/, 'text'],
];

/** Lower-case extension of a file name or URL path, without the dot ('' if none). */
export function extensionOf(nameOrUrl: string | null | undefined): string {
  if (!nameOrUrl) return '';
  let path = nameOrUrl;
  // A presigned URL: only its path names the object; the query is the signature.
  try {
    if (/^https?:\/\//i.test(path) || path.startsWith('blob:')) path = new URL(path).pathname;
  } catch {
    /* not a URL; treat as a plain name */
  }
  path = path.split(/[?#]/)[0];
  try { path = decodeURIComponent(path); } catch { /* keep as-is */ }
  const base = path.split('/').pop() ?? '';
  const dot = base.lastIndexOf('.');
  return dot > 0 ? base.slice(dot + 1).toLowerCase() : '';
}

export function detectFileKind(opts: { filename?: string | null; url?: string | null; mimeType?: string | null }): FileKind {
  const ext = extensionOf(opts.filename) || extensionOf(opts.url);
  if (ext && BY_EXTENSION[ext]) return BY_EXTENSION[ext];
  const mime = (opts.mimeType ?? '').toLowerCase().split(';')[0].trim();
  for (const [re, kind] of BY_MIME) if (re.test(mime)) return kind;
  return 'unsupported';
}

/** Size above which a file is offered as a download instead of being opened in the browser. */
export const MAX_PREVIEW_BYTES: Record<FileKind, number> = {
  pdf: Infinity, // pdf.js streams it
  image: 60 * 1024 * 1024,
  video: Infinity, // the browser streams it
  audio: Infinity,
  docx: 40 * 1024 * 1024,
  pptx: 60 * 1024 * 1024,
  sheet: 40 * 1024 * 1024,
  csv: 20 * 1024 * 1024,
  dxf: 150 * 1024 * 1024,
  dwg: 80 * 1024 * 1024,
  stl: 100 * 1024 * 1024,
  text: 5 * 1024 * 1024,
  unsupported: 0,
};

export const KIND_LABEL: Record<FileKind, string> = {
  pdf: 'PDF', image: 'Image', video: 'Video', audio: 'Audio', docx: 'Word document', pptx: 'PowerPoint',
  sheet: 'Spreadsheet', csv: 'CSV', dxf: 'DXF drawing', dwg: 'DWG drawing', stl: '3D model', text: 'Text', unsupported: 'File',
};

/**
 * A display name that carries the stored file's extension, so the right viewer
 * is chosen even when a record's title was typed without one (e.g. a document
 * titled "Structural GA" whose object is ".../structural-ga.dxf").
 */
export function nameWithExtension(title: string, storageKeyOrUrl?: string | null): string {
  const stored = extensionOf(storageKeyOrUrl);
  if (!stored || extensionOf(title) === stored) return title;
  return `${title}.${stored}`;
}
