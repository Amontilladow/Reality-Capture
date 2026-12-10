// Decides which in-app viewer a stored file opens in, from its name (a
// storage key ends in the original file's extension; see
// StorageService.generateKey()). The set mirrors what an offline
// "open anything" viewer can render in the browser without a server.
export type FileKind =
  | 'pdf'
  | 'word'
  | 'slides'
  | 'sheet'
  | 'markdown'
  | 'text'
  | 'image'
  | 'video'
  | 'audio'
  | 'model3d'
  | 'unsupported';

const BY_EXTENSION: Record<string, FileKind> = {
  pdf: 'pdf',
  docx: 'word',
  pptx: 'slides',
  xlsx: 'sheet', xlsm: 'sheet', xls: 'sheet', csv: 'sheet', ods: 'sheet',
  md: 'markdown', markdown: 'markdown',
  txt: 'text', log: 'text', json: 'text', xml: 'text', yml: 'text', yaml: 'text',
  ini: 'text', cfg: 'text', ifc: 'text', dxf: 'text', html: 'text', htm: 'text',
  jpg: 'image', jpeg: 'image', png: 'image', gif: 'image', webp: 'image', bmp: 'image', avif: 'image',
  mp4: 'video', webm: 'video', mov: 'video', m4v: 'video',
  mp3: 'audio', wav: 'audio', ogg: 'audio', m4a: 'audio', aac: 'audio', flac: 'audio',
  stl: 'model3d',
};

export function fileExtension(name: string | undefined | null): string {
  if (!name) return '';
  const clean = name.split(/[?#]/)[0];
  const dot = clean.lastIndexOf('.');
  return dot === -1 ? '' : clean.slice(dot + 1).toLowerCase();
}

export function fileKindOf(name: string | undefined | null): FileKind {
  return BY_EXTENSION[fileExtension(name)] ?? 'unsupported';
}

export const FILE_KIND_LABELS: Record<FileKind, string> = {
  pdf: 'PDF',
  word: 'Word document',
  slides: 'Presentation',
  sheet: 'Spreadsheet',
  markdown: 'Markdown',
  text: 'Text',
  image: 'Image',
  video: 'Video',
  audio: 'Audio',
  model3d: '3D model',
  unsupported: 'File',
};
