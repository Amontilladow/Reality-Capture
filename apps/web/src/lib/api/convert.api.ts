import axios from 'axios';
import { CONVERT_MAX_UPLOAD_BYTES, CONVERT_MAX_UPLOAD_MB, type ConvertFormat, type ConvertFormatList, type ConvertTargets } from '@engineeringos/types';
import { apiGet, apiPost, http } from './client';
import { DEFAULT_CONTENT_TYPE, putToStorage, type PresignedTarget } from './storage-upload';

export type { ConvertFormat, ConvertFormatList, ConvertTargets };
export { CONVERT_MAX_UPLOAD_BYTES, CONVERT_MAX_UPLOAD_MB };

// Magical converter (Toolbox). The file goes to storage with a presigned URL like every other upload, the API hands
// it to the converter, and the converted file comes straight back in the response: nothing is kept on the server.
const base = '/tools/convert';
const RUN_TIMEOUT_MS = 240_000;

export const getConvertFormats = () => apiGet<ConvertFormatList>(`${base}/formats`);
export const getConvertTargets = (formatId: string) => apiGet<ConvertTargets>(`${base}/targets/${encodeURIComponent(formatId)}`);

export interface ConvertedFile {
  blob: Blob;
  filename: string;
  /** How many files the conversion made; more than one arrive as one ZIP. */
  files: number;
}

/** The extension of a file name, lower case, or '' when it has none. */
export function extensionOf(name: string): string {
  const dot = name.lastIndexOf('.');
  return dot < 0 ? '' : name.slice(dot + 1).toLowerCase();
}

/** The format a file is, from its extension, or null when the converter does not know it. */
export function formatOfFile(formats: ConvertFormat[], name: string): ConvertFormat | null {
  const ext = extensionOf(name);
  if (!ext) return null;
  return formats.find((f) => f.extensions.includes(ext) || f.id === ext) ?? null;
}

/** The name the converted file will get: the original name with the new extension. */
export function convertedName(name: string, target: string): string {
  const dot = name.lastIndexOf('.');
  return `${dot > 0 ? name.slice(0, dot) : name}.${target}`;
}

export async function convertFile(
  file: File,
  target: string,
  onStage: (stage: 'uploading' | 'converting', fraction?: number) => void,
): Promise<ConvertedFile> {
  if (file.size > CONVERT_MAX_UPLOAD_BYTES) {
    throw new Error(`This file is ${(file.size / 1024 / 1024).toFixed(1)} MB, over the ${CONVERT_MAX_UPLOAD_MB} MB limit for the converter.`);
  }
  onStage('uploading', 0);
  const { uploadUrl, storageKey } = await apiPost<PresignedTarget>(`${base}/upload-url`, { filename: file.name, declaredSizeBytes: file.size });
  await putToStorage(uploadUrl, file, { contentType: DEFAULT_CONTENT_TYPE, onProgress: (f) => onStage('uploading', f) });
  onStage('converting');
  try {
    const res = await http.post(`${base}/run`, { storageKey, filename: file.name, target }, { responseType: 'blob', timeout: RUN_TIMEOUT_MS });
    const header = res.headers['x-convert-filename'];
    let filename = convertedName(file.name, target);
    if (typeof header === 'string' && header) {
      try { filename = decodeURIComponent(header); } catch { /* keep the computed name */ }
    }
    return { blob: res.data as Blob, filename, files: Number(res.headers['x-convert-files'] ?? 1) || 1 };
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
  if (axios.isAxiosError(err) && err.code === 'ECONNABORTED') return 'The conversion took too long. Try a smaller file.';
  return err instanceof Error && err.message ? err.message : 'The file could not be converted.';
}

/** Saves a converted file through the browser. */
export function saveConverted(file: ConvertedFile): void {
  const url = URL.createObjectURL(file.blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = file.filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 30_000);
}
