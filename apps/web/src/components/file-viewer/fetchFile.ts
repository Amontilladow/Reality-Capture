// Downloads a file's bytes for a viewer that renders them itself (Word, Excel,
// CAD, text). The URL is a short-lived presigned storage URL; fetch() ignores
// its attachment disposition and the bytes are only ever handed to a parser,
// never navigated to or executed on our origin.

export class FileTooLargeError extends Error {
  constructor(public readonly bytes: number, public readonly limit: number) {
    super('File is too large to open in the browser');
  }
}

export async function fetchFileBytes(url: string, maxBytes: number, signal?: AbortSignal): Promise<ArrayBuffer> {
  const res = await fetch(url, { signal, credentials: 'omit' });
  if (!res.ok) throw new Error(`Could not load the file (HTTP ${res.status})`);
  const declared = Number(res.headers.get('content-length') ?? 0);
  if (declared && declared > maxBytes) {
    res.body?.cancel().catch(() => {});
    throw new FileTooLargeError(declared, maxBytes);
  }
  const buf = await res.arrayBuffer();
  if (buf.byteLength > maxBytes) throw new FileTooLargeError(buf.byteLength, maxBytes);
  return buf;
}

export function formatBytes(n: number): string {
  if (!Number.isFinite(n) || n <= 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB'];
  const i = Math.min(units.length - 1, Math.floor(Math.log(n) / Math.log(1024)));
  return `${(n / 1024 ** i).toFixed(i === 0 ? 0 : 1)} ${units[i]}`;
}
