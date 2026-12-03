export const DEFAULT_LIBRARY_CATEGORIES: ReadonlyArray<{ slug: string; name: string }> = [
  { slug: 'architecture', name: 'Architecture' },
  { slug: 'structural-engineering', name: 'Structural Engineering' },
  { slug: 'mep', name: 'MEP' },
  { slug: 'bim-digital-construction', name: 'BIM & Digital Construction' },
  { slug: 'project-management', name: 'Project Management' },
  { slug: 'construction-management', name: 'Construction Management' },
  { slug: 'gis-surveying', name: 'GIS & Surveying' },
  { slug: 'codes-standards', name: 'Codes & Standards' },
  { slug: 'technical-manuals', name: 'Technical Manuals' },
  { slug: 'general-engineering', name: 'General Engineering' },
];

/** Reference material only. Executables and scripts are refused here; the Vault is the place for installers. */
export const LIBRARY_ALLOWED_EXTENSIONS: ReadonlySet<string> = new Set([
  'pdf', 'doc', 'docx', 'xls', 'xlsx', 'ppt', 'pptx', 'txt', 'md', 'csv', 'rtf', 'odt', 'ods', 'odp', 'epub',
  'png', 'jpg', 'jpeg', 'webp', 'gif', 'dwg', 'dxf', 'ifc', 'zip',
]);

export const DEFAULT_LIBRARY_MAX_FILE_BYTES = 200 * 1024 * 1024; // 200 MB; override with LIBRARY_MAX_FILE_BYTES
export const LIBRARY_DOWNLOAD_URL_TTL_SECONDS = 120;

export const UUID_RE = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}';

export function fileExtension(filename: string): string {
  const base = filename.split(/[\\/]/).pop() ?? '';
  const i = base.lastIndexOf('.');
  return i > 0 ? base.slice(i + 1).toLowerCase() : '';
}

export function safeMime(declared: string | undefined): string {
  return declared && /^[a-z0-9][a-z0-9.+-]*\/[a-z0-9][a-z0-9.+-]*$/i.test(declared) && declared.length <= 150
    ? declared.toLowerCase()
    : 'application/octet-stream';
}

export function incomingKey(companyId: string, userId: string, uuid: string, ext: string): string {
  return `${companyId}/library-incoming/${userId}/${uuid}.${ext}`;
}
export function finalKey(companyId: string, uuid: string, ext: string): string {
  return `${companyId}/library/${uuid}.${ext}`;
}
export function isIncomingKeyFor(key: unknown, companyId: string, userId: string): key is string {
  if (typeof key !== 'string' || key.length > 512) return false;
  return new RegExp(`^${companyId}/library-incoming/${userId}/${UUID_RE}\\.[a-z0-9]{1,10}$`, 'i').test(key)
    && !key.includes('..');
}
