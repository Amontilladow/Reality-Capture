import axios from 'axios';

// The one place the web app sends file bytes straight to object storage.
// Every upload follows the same three steps: ask the API for a presigned PUT
// URL, PUT the bytes to storage (never through our API server), then register
// the storage key with the API. Keeping the PUT here means content type,
// progress reporting and time limits behave the same for every module.

export const DEFAULT_CONTENT_TYPE = 'application/octet-stream';

export interface PresignedTarget {
  uploadUrl: string;
  storageKey: string;
}

export interface PutToStorageOptions {
  /** Must match the type the URL was signed for. Defaults to the body's own type. */
  contentType?: string;
  /** Share of the body sent so far, from 0 to 1. */
  onProgress?: (fraction: number) => void;
  /** Milliseconds. Leave unset for no limit, which large files on slow links need. */
  timeoutMs?: number;
}

/** The body's own MIME type, or the generic binary type when the browser gave none. */
export function contentTypeOf(body: Blob): string {
  return body.type || DEFAULT_CONTENT_TYPE;
}

/** Adapts a percentage callback (0 to 100) to the fraction callback used here. */
export function asPercent(onPercent?: (pct: number) => void): ((fraction: number) => void) | undefined {
  return onPercent ? (fraction) => onPercent(Math.round(fraction * 100)) : undefined;
}

export async function putToStorage(uploadUrl: string, body: Blob, options: PutToStorageOptions = {}): Promise<void> {
  const { contentType, onProgress, timeoutMs } = options;
  await axios.put(uploadUrl, body, {
    headers: { 'Content-Type': contentType ?? contentTypeOf(body) },
    ...(timeoutMs !== undefined && { timeout: timeoutMs }),
    maxBodyLength: Infinity,
    maxContentLength: Infinity,
    onUploadProgress: onProgress
      ? (e) => { if (e.total) onProgress(e.loaded / e.total); }
      : undefined,
  });
}

/** Request a presigned URL, PUT the body to it, then register the storage key. */
export async function presignedUpload<T>(
  body: Blob,
  steps: {
    requestUrl: () => Promise<PresignedTarget>;
    register: (storageKey: string) => Promise<T>;
  },
  options?: PutToStorageOptions,
): Promise<T> {
  const { uploadUrl, storageKey } = await steps.requestUrl();
  await putToStorage(uploadUrl, body, options);
  return steps.register(storageKey);
}
