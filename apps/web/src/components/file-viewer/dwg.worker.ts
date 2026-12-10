// Converts a DWG file to DXF in the browser with LibreDWG (via
// @mlightcad/libredwg-web, GPL-3.0). It runs as a separate program in its own
// worker and only exchanges file bytes with the page by message, so the app
// itself never links against it. Its licence ships beside the built assets
// (see public/licenses/libredwg-web/) as the GPL requires.
import { LibreDwg } from '@mlightcad/libredwg-web';

type Request = { bytes: ArrayBuffer };
type Response = { ok: true; dxf: ArrayBuffer } | { ok: false; error: string };

let ready: ReturnType<typeof LibreDwg.create> | null = null;

self.onmessage = async (e: MessageEvent<Request>) => {
  const post = (msg: Response, transfer: Transferable[] = []) => (self as unknown as Worker).postMessage(msg, transfer);
  try {
    ready ??= LibreDwg.create();
    const lib = await ready;
    const out = lib.dwg_write_dxf(e.data.bytes) as Uint8Array | null;
    if (!out || out.byteLength === 0) {
      post({ ok: false, error: 'This DWG file could not be converted. It may use a version or feature the viewer does not support yet.' });
      return;
    }
    const copy = out.slice().buffer;
    post({ ok: true, dxf: copy }, [copy]);
  } catch {
    post({ ok: false, error: 'This DWG file could not be opened in the browser.' });
  }
};
