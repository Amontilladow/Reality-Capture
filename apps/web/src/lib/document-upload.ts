import { allowedUploadExtensions, DOCUMENT_UPLOAD_CONTENT_TYPES, fileExtensionOf, type DocumentCategory } from '@engineeringos/types';

// What the upload forms of the Projects Documents Hub accept, by category (one rule for web and API:
// DOCUMENT_UPLOAD_EXTENSIONS in packages/types). Site Drawings: PDF. Every other category: PDF, Word, Excel, PowerPoint.

/** The `accept` map react-dropzone expects. */
export function dropzoneAccept(category: DocumentCategory | null | undefined): Record<string, string[]> {
  const accept: Record<string, string[]> = {};
  for (const ext of allowedUploadExtensions(category)) accept[DOCUMENT_UPLOAD_CONTENT_TYPES[ext]] = [`.${ext}`];
  return accept;
}

/** "PDF", "PDF, Word, Excel or PowerPoint": for the hint under the drop zone. */
export function acceptedTypesLabel(category: DocumentCategory | null | undefined): string {
  const names: Record<string, string> = { pdf: 'PDF', docx: 'Word', xlsx: 'Excel', pptx: 'PowerPoint' };
  const list = allowedUploadExtensions(category).map((e) => names[e] ?? e.toUpperCase());
  return list.length === 1 ? list[0] : `${list.slice(0, -1).join(', ')} or ${list[list.length - 1]}`;
}

/** The content type to PUT the file with; falls back to the PDF type for an unknown extension. */
export function uploadContentType(filename: string): string {
  return DOCUMENT_UPLOAD_CONTENT_TYPES[fileExtensionOf(filename)] ?? 'application/pdf';
}

export function isPdfName(nameOrKey: string | null | undefined): boolean {
  return fileExtensionOf(nameOrKey) === 'pdf' || fileExtensionOf(nameOrKey) === '';
}
