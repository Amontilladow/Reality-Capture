import { useEffect, useRef, useState } from 'react';
import notoLatin from '@fontsource/noto-sans/files/noto-sans-latin-400-normal.woff?url';
import notoArabic from '@fontsource/noto-sans-arabic/files/noto-sans-arabic-arabic-400-normal.woff?url';

// 2D CAD preview. DXF renders directly with dxf-viewer (WebGL via three.js,
// MPL-2.0); DWG is first converted to DXF in a separate worker (LibreDWG).
// Everything happens in the user's browser; no file leaves it and no server
// is involved. dxf-viewer brings its own copy of three.js, so the BIM viewer's
// pinned version is unaffected.
//
// Fonts are self-hosted OFL Noto Sans (Latin + Arabic) so drawing text renders
// without any third-party request.

type Phase = 'convert' | 'font' | 'fetch' | 'parse' | 'prepare' | 'ready' | 'error';

const PHASE_TEXT: Record<Exclude<Phase, 'ready' | 'error'>, string> = {
  convert: 'Converting DWG…',
  font: 'Loading fonts…',
  fetch: 'Reading drawing…',
  parse: 'Parsing drawing…',
  prepare: 'Preparing view…',
};

function convertDwg(bytes: ArrayBuffer): { promise: Promise<ArrayBuffer>; cancel: () => void } {
  const worker = new Worker(new URL('./dwg.worker.ts', import.meta.url), { type: 'module' });
  const promise = new Promise<ArrayBuffer>((resolve, reject) => {
    worker.onmessage = (e: MessageEvent<{ ok: boolean; dxf?: ArrayBuffer; error?: string }>) => {
      worker.terminate();
      if (e.data.ok && e.data.dxf) resolve(e.data.dxf);
      else reject(new Error(e.data.error ?? 'Conversion failed'));
    };
    worker.onerror = () => { worker.terminate(); reject(new Error('This DWG file could not be opened in the browser.')); };
    const copy = bytes.slice(0);
    worker.postMessage({ bytes: copy }, [copy]);
  });
  return { promise, cancel: () => worker.terminate() };
}

export default function CadPreview({ bytes, format }: { bytes: ArrayBuffer; format: 'dxf' | 'dwg' }) {
  const hostRef = useRef<HTMLDivElement>(null);
  const viewerRef = useRef<import('dxf-viewer').DxfViewer | null>(null);
  const [phase, setPhase] = useState<Phase>(format === 'dwg' ? 'convert' : 'fetch');
  const [error, setError] = useState<string | null>(null);
  const [layers, setLayers] = useState<Array<{ name: string; displayName: string; color: number; visible: boolean }>>([]);
  const [showLayers, setShowLayers] = useState(false);
  const [dark, setDark] = useState(true);

  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;
    let cancelled = false;
    let objectUrl: string | null = null;
    let cancelConvert: (() => void) | null = null;

    (async () => {
      let dxfBytes = bytes;
      if (format === 'dwg') {
        setPhase('convert');
        const job = convertDwg(bytes);
        cancelConvert = job.cancel;
        dxfBytes = await job.promise;
        if (cancelled) return;
      }
      const { DxfViewer } = await import('dxf-viewer');
      if (cancelled) return;
      const viewer = new DxfViewer(host, {
        autoResize: true,
        antialias: true,
        colorCorrection: true,
        sceneOptions: { wireframeMesh: false },
      });
      if (!viewer.HasRenderer()) throw new Error('WebGL is not available in this browser, so the drawing cannot be shown.');
      // Set through the viewer's own API: it bundles its own three.js, so a
      // Color from the app's copy must not be passed in.
      viewer.SetClearColor(dark ? '#0b0f14' : '#ffffff');
      viewerRef.current = viewer;
      objectUrl = URL.createObjectURL(new Blob([dxfBytes], { type: 'application/dxf' }));
      await viewer.Load({
        url: objectUrl,
        fonts: [new URL(notoLatin, window.location.href).href, new URL(notoArabic, window.location.href).href],
        progressCbk: (p) => { if (!cancelled) setPhase(p); },
        workerFactory: () => new Worker(new URL('./dxf.worker.ts', import.meta.url), { type: 'module' }),
      });
      if (cancelled) return;
      setLayers([...viewer.GetLayers(true)]);
      setPhase('ready');
    })().catch((e: unknown) => {
      if (cancelled) return;
      setError(e instanceof Error && e.message ? e.message : 'This drawing could not be displayed.');
      setPhase('error');
    });

    return () => {
      cancelled = true;
      cancelConvert?.();
      viewerRef.current?.Destroy();
      viewerRef.current = null;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
    // `dark` is applied live below; reloading on theme change is not needed.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [bytes, format]);

  useEffect(() => {
    viewerRef.current?.SetClearColor(dark ? '#0b0f14' : '#ffffff');
    viewerRef.current?.Render();
  }, [dark]);

  const fit = () => {
    const v = viewerRef.current;
    const b = v?.GetBounds();
    const o = v?.GetOrigin();
    if (v && b && o) v.FitView(b.minX - o.x, b.maxX - o.x, b.minY - o.y, b.maxY - o.y);
  };

  const toggleLayer = (name: string) => {
    setLayers((prev) => prev.map((l) => {
      if (l.name !== name) return l;
      viewerRef.current?.ShowLayer(name, !l.visible);
      return { ...l, visible: !l.visible };
    }));
  };

  return (
    <div className="relative h-full min-h-0 flex">
      <div ref={hostRef} className="flex-1 min-w-0 h-full touch-none" aria-label="Drawing" />
      {phase === 'ready' && (
        <div className="absolute top-3 left-3 flex gap-2">
          <button type="button" className="btn-ghost !px-4 !py-2 text-xs bg-base-800/90" onClick={fit}>Fit</button>
          <button type="button" className="btn-ghost !px-4 !py-2 text-xs bg-base-800/90" onClick={() => setDark((d) => !d)}>
            {dark ? 'White background' : 'Dark background'}
          </button>
          {layers.length > 0 && (
            <button type="button" aria-expanded={showLayers} className="btn-ghost !px-4 !py-2 text-xs bg-base-800/90" onClick={() => setShowLayers((s) => !s)}>
              Layers ({layers.length})
            </button>
          )}
        </div>
      )}
      {showLayers && phase === 'ready' && (
        <div className="absolute top-12 left-3 max-h-[60%] w-64 overflow-y-auto rounded-lg border border-ink-100/10 bg-base-800/95 p-2 text-xs">
          {layers.map((l) => (
            <label key={l.name} className="flex items-center gap-2 px-2 py-2 cursor-pointer">
              <input type="checkbox" checked={l.visible} onChange={() => toggleLayer(l.name)} />
              <span className="inline-block w-3 h-3 rounded-sm shrink-0" style={{ background: `#${l.color.toString(16).padStart(6, '0')}` }} />
              <span className="truncate text-ink-100">{l.displayName}</span>
            </label>
          ))}
        </div>
      )}
      {phase !== 'ready' && phase !== 'error' && (
        <div className="absolute inset-0 grid place-items-center text-sm text-ink-500 pointer-events-none">{PHASE_TEXT[phase]}</div>
      )}
      {phase === 'error' && (
        <div className="absolute inset-0 grid place-items-center p-8 text-center text-sm text-danger bg-base-900">
          <div>
            <p>{error}</p>
            <p className="mt-2 text-ink-500">Download the file to open it in your CAD software.</p>
          </div>
        </div>
      )}
    </div>
  );
}
