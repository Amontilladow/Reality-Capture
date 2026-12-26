import axios from 'axios';
import {
  PDF_FORGE_MAX_UPLOAD_BYTES, PDF_FORGE_MAX_UPLOAD_MB, type PdfForgeOperation, type PdfForgeStatus,
} from '@engineeringos/types';
import { apiGet, apiPost, http } from './client';
import { DEFAULT_CONTENT_TYPE, putToStorage, type PresignedTarget } from './storage-upload';

export type { PdfForgeOperation, PdfForgeStatus };
export { PDF_FORGE_MAX_UPLOAD_BYTES, PDF_FORGE_MAX_UPLOAD_MB };

// PDF Forge (Toolbox). Each file goes to storage with a presigned URL like every other upload, the API hands the
// files to Paperbat on the AI service, and the result comes straight back in the response: nothing is kept on the
// server. The browser keeps the working copy between edits.
const base = '/tools/pdf';
const RUN_TIMEOUT_MS = 200_000;

export const getPdfForgeStatus = () => apiGet<PdfForgeStatus>(`${base}/status`);

export type PdfForgeResult =
  | { kind: 'file'; blob: Blob; filename: string; files: number }
  | { kind: 'json'; data: { op: string; result: unknown; diffPng?: string | null } };

/**
 * Runs one PDF Forge tool. files[0] is the PDF being worked on (or the first picture for pictures to PDF); the rest
 * are what the tool adds. Every file is uploaded first, all of them together within the size limit.
 */
export async function runPdfForge(
  op: PdfForgeOperation,
  options: Record<string, unknown>,
  files: File[],
  onStage: (stage: 'uploading' | 'working', fraction?: number) => void,
): Promise<PdfForgeResult> {
  const total = files.reduce((sum, f) => sum + f.size, 0);
  if (total > PDF_FORGE_MAX_UPLOAD_BYTES) {
    throw new Error(`These files are ${(total / 1024 / 1024).toFixed(1)} MB together, over the ${PDF_FORGE_MAX_UPLOAD_MB} MB limit for PDF Forge.`);
  }
  onStage('uploading', 0);
  const inputs: { storageKey: string; filename: string }[] = [];
  let sent = 0;
  for (const file of files) {
    const { uploadUrl, storageKey } = await apiPost<PresignedTarget>(`${base}/upload-url`, { filename: file.name, declaredSizeBytes: file.size });
    await putToStorage(uploadUrl, file, {
      contentType: DEFAULT_CONTENT_TYPE,
      onProgress: (f) => onStage('uploading', total ? (sent + f * file.size) / total : 1),
    });
    sent += file.size;
    inputs.push({ storageKey, filename: file.name });
  }
  onStage('working');
  try {
    const res = await http.post(`${base}/run`, { op, options, inputs }, { responseType: 'blob', timeout: RUN_TIMEOUT_MS });
    const blob = res.data as Blob;
    const type = String(res.headers['content-type'] ?? '');
    if (type.startsWith('application/json')) {
      return { kind: 'json', data: JSON.parse(await blob.text()) as { op: string; result: unknown; diffPng?: string | null } };
    }
    const header = res.headers['x-pdf-filename'];
    let filename = files[0]?.name ?? 'document.pdf';
    if (typeof header === 'string' && header) {
      try { filename = decodeURIComponent(header); } catch { /* keep the original name */ }
    }
    return { kind: 'file', blob, filename, files: Number(res.headers['x-pdf-files'] ?? 1) || 1 };
  } catch (err) {
    throw new Error(await blobErrorMessage(err));
  }
}

// With responseType 'blob', an error body (the API's JSON envelope) also arrives as a Blob.
async function blobErrorMessage(err: unknown): Promise<string> {
  if (axios.isAxiosError(err) && err.response?.data instanceof Blob) {
    try {
      const parsed = JSON.parse(await err.response.data.text()) as { error?: { message?: string }; message?: string };
      const message = parsed.error?.message ?? parsed.message;
      if (message) return message;
    } catch { /* not JSON */ }
  }
  if (axios.isAxiosError(err) && err.code === 'ECONNABORTED') return 'This took too long. Try a smaller file.';
  return err instanceof Error && err.message ? err.message : 'PDF Forge could not do this with this file.';
}

/** Saves a file through the browser. */
export function saveBlob(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 30_000);
}

/**
 * A page list for Paperbat ("1-3,5,8") from 1-based page numbers in the order wanted: runs that go up one at a
 * time become ranges, so a long document stays well inside the server's limit on page lists.
 */
export function pageSpec(pages: number[]): string {
  const parts: string[] = [];
  let i = 0;
  while (i < pages.length) {
    let j = i;
    while (j + 1 < pages.length && pages[j + 1] === pages[j] + 1) j += 1;
    parts.push(j > i ? `${pages[i]}-${pages[j]}` : String(pages[i]));
    i = j + 1;
  }
  return parts.join(',');
}

/** The pages left after removing some, in order. */
export function pagesWithout(pageCount: number, remove: Set<number>): number[] {
  return Array.from({ length: pageCount }, (_, k) => k + 1).filter((p) => !remove.has(p));
}

/**
 * A picture as a PNG with a see-through background, for a signature: near-white paper becomes transparent, so a
 * photo of a signature on paper can be stamped on a drawing without a white box around it.
 */
export async function toSignaturePng(source: Blob, clearPaper = true): Promise<Blob> {
  const bitmap = await createImageBitmap(source);
  const maxSide = 1200;
  const scale = Math.min(1, maxSide / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(bitmap.width * scale));
  canvas.height = Math.max(1, Math.round(bitmap.height * scale));
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('This browser cannot prepare the picture.');
  ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  if (clearPaper) {
    const img = ctx.getImageData(0, 0, canvas.width, canvas.height);
    const d = img.data;
    for (let k = 0; k < d.length; k += 4) {
      const light = (d[k] + d[k + 1] + d[k + 2]) / 3;
      if (light > 200) d[k + 3] = 0;                                   // paper
      else if (light > 150) d[k + 3] = Math.round(d[k + 3] * (200 - light) / 50); // soft edge of the ink
    }
    ctx.putImageData(img, 0, 0);
  }
  return new Promise((resolve, reject) => canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('The picture could not be prepared.'))), 'image/png'));
}
