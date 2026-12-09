import { useEffect, useState } from 'react';

// Larger files are offered as a download instead: rendering them in the
// browser is slow and, on a phone, can run out of memory.
export const MAX_PREVIEW_BYTES = 50 * 1024 * 1024;

type State =
  | { status: 'loading' }
  | { status: 'ready'; data: ArrayBuffer }
  | { status: 'error'; message: string };

export function useFileBytes(url: string): State {
  const [state, setState] = useState<State>({ status: 'loading' });
  useEffect(() => {
    const ctrl = new AbortController();
    setState({ status: 'loading' });
    (async () => {
      try {
        const res = await fetch(url, { signal: ctrl.signal, credentials: 'omit' });
        if (!res.ok) throw new Error(`The file could not be loaded (HTTP ${res.status}).`);
        const size = Number(res.headers.get('content-length') ?? 0);
        if (size > MAX_PREVIEW_BYTES) throw new Error('This file is too large to preview. Download it instead.');
        const data = await res.arrayBuffer();
        if (data.byteLength > MAX_PREVIEW_BYTES) throw new Error('This file is too large to preview. Download it instead.');
        setState({ status: 'ready', data });
      } catch (err) {
        if (ctrl.signal.aborted) return;
        setState({ status: 'error', message: err instanceof Error ? err.message : 'The file could not be loaded.' });
      }
    })();
    return () => ctrl.abort();
  }, [url]);
  return state;
}
