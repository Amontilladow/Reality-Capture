// Where received bytes go. Chromium can stream straight to a file the user
// picks (memory stays flat for multi-GB files); other browsers collect parts
// into a Blob and save it at the end (Chrome spills large Blobs to disk,
// Safari and Firefox hold them in memory).

export interface FileSink {
  write(chunk: Uint8Array<ArrayBuffer>): Promise<void>;
  close(): Promise<void>;
  abort(): Promise<void>;
}

interface WritableFile { write(data: BufferSource): Promise<void>; close(): Promise<void>; abort(): Promise<void> }
interface SavePickerWindow { showSaveFilePicker?: (o: { suggestedName: string }) => Promise<{ createWritable(): Promise<WritableFile> }> }

export const canStreamToDisk = () => typeof (window as SavePickerWindow).showSaveFilePicker === 'function' && window.top === window;

/**
 * Must be called from a user gesture (a click) when streaming to disk, because
 * it may open the browser's save dialog. Returns null if the user cancels.
 */
export async function createSink(name: string, type: string, { stream }: { stream: boolean }): Promise<FileSink | null> {
  if (stream && canStreamToDisk()) {
    try {
      const handle = await (window as SavePickerWindow).showSaveFilePicker!({ suggestedName: name });
      const w = await handle.createWritable();
      return {
        write: (c) => w.write(c),
        close: () => w.close(),
        abort: () => w.abort().catch(() => undefined),
      };
    } catch (err) {
      if ((err as Error).name === 'AbortError') return null;
      // Picker unavailable here (policy, permissions): fall back to a Blob.
    }
  }
  let parts: BlobPart[] = [];
  let pending = 0;
  return {
    async write(c) {
      parts.push(c);
      pending += c.length;
      if (pending > 16 * 1024 * 1024) { parts = [new Blob(parts)]; pending = 0; }
    },
    async close() {
      const blob = new Blob(parts, { type: type || 'application/octet-stream' });
      parts = [];
      const url = URL.createObjectURL(blob);
      const a = Object.assign(document.createElement('a'), { href: url, download: name });
      document.body.append(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 60_000);
    },
    async abort() { parts = []; },
  };
}
