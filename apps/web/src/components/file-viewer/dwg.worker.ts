// DWG to DXF conversion off the main thread. dwg-to-dxf (MPL-2.0) is acadrust
// (MPL-2.0, with MIT-licensed code ported from ACadSharp) compiled to
// WebAssembly. Its glue gives the module no network or DOM access: only a
// clock, string conversion and error reporting. The DXF it returns goes to the
// existing dxf-viewer path.
import { convertDwgToDxfText } from 'dwg-to-dxf';
import { keepModelSpaceOnly } from './dxfModelSpace';

self.onmessage = async (e: MessageEvent<ArrayBuffer>) => {
  try {
    const dxf = keepModelSpaceOnly(await convertDwgToDxfText(new Uint8Array(e.data)));
    const out = new TextEncoder().encode(dxf).buffer as ArrayBuffer;
    (self as unknown as Worker).postMessage({ ok: true, dxf: out }, [out]);
  } catch (err) {
    (self as unknown as Worker).postMessage({ ok: false, error: err instanceof Error ? err.message : String(err) });
  }
};
