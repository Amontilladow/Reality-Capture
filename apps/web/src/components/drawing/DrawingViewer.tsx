import { useEffect, useRef, useLayoutEffect, useState } from 'react';
import * as pdfjsLib from 'pdfjs-dist';
import pdfWorker from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import type { Pin } from '../../lib/api/drawings.api';

pdfjsLib.GlobalWorkerOptions.workerSrc = pdfWorker;



export function DrawingViewer({
  fileUrl,
  isPdf,
  page = 1,
  pins,
  placingMode,
  onPlacePin,
  onPinClick,
  onNumPages,
  onPageSize,
  zoom = 1,
  referencePoints,
}: {
  fileUrl: string;
  isPdf: boolean;
  // 1-indexed PDF page to render. Ignored for non-PDF (raster image) drawings.
  page?: number;
  pins: Pin[];
  placingMode?: boolean;
  onPlacePin?: (xNorm: number, yNorm: number) => void;
  onPinClick?: (pin: Pin) => void;
  // Fires once per document load with the PDF's total page count, so the
  // caller can show page navigation controls for multi-page drawings.
  onNumPages?: (numPages: number) => void;
  // Fires with the rendered size, for callers that need the page's proportions.
  onPageSize?: (width: number, height: number) => void;
  // Renders the page this many times wider than the container (scrolls), for picking points precisely.
  zoom?: number;
  // Draw the pins as numbered cross-hairs that leave the picked spot visible.
  referencePoints?: boolean;
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const onPageSizeRef = useRef(onPageSize);
  onPageSizeRef.current = onPageSize;
  const containerRef = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState<{ width: number; height: number } | null>(null);
  const [error, setError] = useState<string | null>(null);
  // What is wanted on screen, and what is actually drawn there. Clicks count only when the two match.
  const wanted = `${fileUrl.split('?')[0]}|${isPdf}|${page}|${zoom}`;
  const drawn = useRef<string | null>(null);
  const documentKey = useRef('');

  // fileUrl is a presigned URL: its signature and expiry change on every
  // query refetch even when the underlying file hasn't. Re-running this
  // effect on every such refetch (e.g. React Query's refetch-on-window-
  // focus) would restart the PDF/image render from scratch each time;
  // if a refetch lands mid-render, the render never gets a chance to
  // finish. Key the effect on the stable part of the URL (path, no query
  // string) instead, and read the always-current fileUrl via a ref.
  const fileUrlRef = useRef(fileUrl);
  fileUrlRef.current = fileUrl;
  const stableUrlKey = fileUrl.split('?')[0];

  // PDF document loading is split from page rendering: loading is expensive
  // (fetch + parse the whole file) and should happen once per drawing, not
  // once per page flip. It's also stateful on pdf.js's side; a loaded
  // PDFDocumentProxy owns a worker-side resource that MUST be released via
  // destroy() when done with it, or replaced with a fresh one, before
  // starting a new load against the same shared worker. Confirmed by hand:
  // without this, calling getDocument() again for page 2 while page 1's
  // document was never destroyed made rendering fail outright.
  const [pdfDoc, setPdfDoc] = useState<pdfjsLib.PDFDocumentProxy | null>(null);

  useEffect(() => {
    if (!isPdf) {
      setPdfDoc(null);
      return;
    }
    let cancelled = false;
    let loaded: pdfjsLib.PDFDocumentProxy | null = null;
    pdfjsLib.getDocument(fileUrlRef.current).promise.then((doc) => {
      if (cancelled) {
        doc.destroy();
        return;
      }
      loaded = doc;
      documentKey.current = stableUrlKey;
      setPdfDoc(doc);
      onNumPages?.(doc.numPages);
    }).catch(() => {
      if (!cancelled) setError('Could not load this drawing.');
    });
    return () => {
      cancelled = true;
      loaded?.destroy();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [stableUrlKey, isPdf]);

  // Runs before the browser can deliver another click, so nothing is measured against the previous drawing.
  useLayoutEffect(() => { drawn.current = null; }, [wanted, pdfDoc]);

  useEffect(() => {
    let cancelled = false;
    // Holds this invocation's in-flight pdf.js render task so cleanup can
    // actually cancel it; setting the `cancelled` flag alone stops this
    // invocation's OWN subsequent awaits from acting on a stale result,
    // but does nothing to stop the real, already-started render() call
    // against the canvas. Deliberately a plain local variable (like
    // `cancelled` itself), NOT a ref: a ref is shared across every
    // invocation of this effect, so if two invocations briefly overlap
    // (React StrictMode's dev-mode double-invoke, or fast repeated page
    // navigation queuing up quicker than each render finishes), the
    // second invocation's task can silently overwrite the first's in a
    // shared ref; the first task then never gets cancelled at all.
    // Confirmed by hand: that exact bug (an earlier, ref-based version of
    // this fix) still reproduced "Cannot use the same canvas during
    // multiple render() operations" on repeated back-and-forth page
    // navigation, because cleanup was cancelling the wrong invocation's
    // task.
    let currentRenderTask: ReturnType<pdfjsLib.PDFPageProxy['render']> | null = null;

    // Attempts one getPage()+render() cycle against the canvas, racing it
    // against `timeoutMs`. Returns 'done' on success, 'timeout' if it didn't
    // settle in time (having cancelled it), or rethrows on a real error.
    // A fresh call here (new getPage(), new render()) reliably completes in
    // single-digit milliseconds even when a prior in-flight attempt against
    // the same canvas never settled on its own; confirmed by hand, live,
    // repeatedly: an already-stuck invocation's renderTask.promise never
    // resolves no matter how long you wait, but issuing a brand-new
    // getPage()+render() call right afterward (same canvas, same document)
    // completes normally. Retrying fresh is far more reliable than waiting
    // out a single long timeout.
    async function attemptRender(
      pdfPage: pdfjsLib.PDFPageProxy,
      canvas: HTMLCanvasElement,
      viewport: pdfjsLib.PageViewport,
      timeoutMs: number,
    ): Promise<'done' | 'timeout'> {
      const ctx = canvas.getContext('2d');
      if (!ctx) return 'done';
      // Setting canvas.width/height only clears the canvas when the value
      // actually changes; if a retry re-renders at the same pixel size as
      // the attempt it's replacing, that implicit clear never happens and
      // the new pixels would composite on top of whatever the abandoned
      // attempt already painted. Clear explicitly on every attempt.
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      const renderTask = pdfPage.render({ canvasContext: ctx, viewport });
      currentRenderTask = renderTask;
      let timedOut = false;
      const timeout = new Promise<'timeout'>((resolve) => {
        setTimeout(() => {
          timedOut = true;
          renderTask.cancel();
          resolve('timeout');
        }, timeoutMs);
      });
      const result = await Promise.race([renderTask.promise.then(() => 'done' as const), timeout]);
      if (result === 'timeout') return 'timeout';
      if (timedOut) return 'timeout'; // cancelled just as it would have resolved
      return 'done';
    }

    async function render() {
      try {
        const currentUrl = fileUrlRef.current;
        if (isPdf) {
          if (!pdfDoc) return; // document load effect hasn't resolved yet
          const pageNum = Math.min(Math.max(1, page), pdfDoc.numPages);
          const pdfPage = await pdfDoc.getPage(pageNum);
          if (cancelled) return;
          const containerWidth = (containerRef.current?.clientWidth ?? 900) * zoom;
          const baseViewport = pdfPage.getViewport({ scale: 1 });
          const scale = containerWidth / baseViewport.width;
          const viewport = pdfPage.getViewport({ scale });
          const canvas = canvasRef.current;
          if (!canvas || cancelled) return;
          canvas.width = viewport.width;
          canvas.height = viewport.height;
          // Some CAD-exported PDFs (many hundreds of content streams / form
          // XObjects for a single page) take pdf.js's canvas renderer an
          // impractically long time to rasterize; confirmed against a real
          // file that hadn't finished after 60+ seconds. Rather than hang
          // silently forever, give it a short window, and if that's not
          // enough, retry once with a fresh render task before falling back
          // to a longer final attempt and, failing that, a clear error.
          let outcome = await attemptRender(pdfPage, canvas, viewport, 5000);
          if (outcome === 'timeout' && !cancelled) {
            outcome = await attemptRender(pdfPage, canvas, viewport, 5000);
          }
          if (outcome === 'timeout' && !cancelled) {
            outcome = await attemptRender(pdfPage, canvas, viewport, 15000);
          }
          if (cancelled) return;
          if (outcome === 'timeout') {
            throw new Error('RENDER_TIMEOUT');
          }
          setSize({ width: viewport.width, height: viewport.height });
          if (documentKey.current === stableUrlKey) drawn.current = wanted;
          onPageSizeRef.current?.(viewport.width, viewport.height);
        } else {
          const img = new Image();
          img.onload = () => {
            if (cancelled) return;
            const canvas = canvasRef.current;
            const containerWidth = (containerRef.current?.clientWidth ?? 900) * zoom;
            const scale = containerWidth / img.width;
            const w = img.width * scale;
            const h = img.height * scale;
            if (!canvas) return;
            canvas.width = w;
            canvas.height = h;
            const ctx = canvas.getContext('2d');
            ctx?.drawImage(img, 0, 0, w, h);
            setSize({ width: w, height: h });
            drawn.current = wanted;
            onPageSizeRef.current?.(w, h);
          };
          img.onerror = () => setError('Could not load drawing image.');
          img.src = currentUrl;
        }
      } catch (err) {
        // A cancelled render rejects renderTask.promise with a
        // RenderingCancelledException. This is expected, not a failure;
        // it fires whenever a newer render supersedes an older one; so
        // it's checked by name/constructor here rather than relying only
        // on the `cancelled` flag: pdf.js's own cancellation is
        // asynchronous internally, so a render started just before
        // cleanup can still get cancelled out from under an invocation
        // whose `cancelled` flag hasn't flipped yet by the time the
        // rejection is caught. Confirmed by hand: without this check,
        // ordinary fast back-and-forth page navigation intermittently
        // showed "Could not render this drawing" even though the actual
        // most-recent render succeeded fine right after.
        const isCancellation = err instanceof Error && err.name === 'RenderingCancelledException';
        if (!cancelled && !isCancellation) {
          // Log the real cause: this catch previously swallowed it
          // entirely, which is exactly why the underlying render-task-
          // cancellation bug (see above) took hands-on live debugging to
          // even find, instead of a two-second console check.
          console.error('DrawingViewer render failed:', err);
          setError(
            err instanceof Error && err.message === 'RENDER_TIMEOUT'
              ? 'This drawing is too complex to preview in the browser (took too long to render). Try exporting a simpler or flattened PDF, or an image instead.'
              : 'Could not render this drawing.',
          );
        }
      }
    }
    render();
    return () => {
      cancelled = true;
      // Actually stop any in-flight render() against the canvas; not
      // just flagging it stale (see currentRenderTask comment above).
      currentRenderTask?.cancel();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [stableUrlKey, isPdf, page, pdfDoc, zoom]);

  function handleClick(e: React.MouseEvent<HTMLDivElement>) {
    if (!placingMode || !onPlacePin || !size || drawn.current !== wanted) return;
    // The canvas is what the user sees; the wrapper can lag behind it by a frame.
    const rect = canvasRef.current!.getBoundingClientRect();
    const xNorm = (e.clientX - rect.left) / rect.width;
    const yNorm = (e.clientY - rect.top) / rect.height;
    if (!(xNorm >= 0 && xNorm <= 1 && yNorm >= 0 && yNorm <= 1)) return;
    onPlacePin(xNorm, yNorm);
  }

  return (
    <div ref={containerRef} className="w-full overflow-auto bg-base-900 rounded">
      {error && <div className="p-6 text-sm text-danger">{error}</div>}
      <div
        className={`relative inline-block ${placingMode ? 'cursor-crosshair' : ''}`}
        onClick={handleClick}
        style={size ? { width: size.width, height: size.height } : undefined}
      >
        <canvas role="img" aria-label="Floor plan drawing" ref={canvasRef} className="block" />
        {size && (
          <svg aria-hidden="true" className="absolute inset-0 pointer-events-none" width={size.width} height={size.height}>
            {pins.map((pin) => (
              <g
                key={pin.locationId}
                transform={`translate(${pin.posXNorm * size.width}, ${pin.posYNorm * size.height})`}
                className="pointer-events-auto cursor-pointer"
                onClick={(e) => {
                  e.stopPropagation();
                  onPinClick?.(pin);
                }}
              >
                {referencePoints ? (
                  <g className="stroke-danger">
                    <path d="M-10 0H-3M3 0H10M0 -10V-3M0 3V10" strokeWidth="1.5" fill="none" />
                    <circle r="1" strokeWidth="1" />
                    <text x="7" y="-7" fontSize="13" fontWeight="700" className="fill-danger stroke-none">{pin.name}</text>
                  </g>
                ) : (<>
                {pin.captureCount > 0 ? (
                  <circle r="9" className="fill-signal stroke-signal-hover" strokeWidth="2" />
                ) : (
                  // No media yet: a hollow marker so an empty, just-created
                  // pin reads visually differently from one with a history.
                  <circle r="9" className="fill-base-950/60 stroke-signal" strokeWidth="2" strokeDasharray="2.5 2" />
                )}
                {pin.purpose === 'camera_location' ? (
                  // Camera-location pins (Buildlense Captures) get a camera
                  // glyph instead of the plain dot, so they read differently
                  // from an Issues/Snags pin at a glance; this component is
                  // shared with FloorPlanViewer, but a pin with this purpose
                  // never reaches it there (filtered out before it renders).
                  <g className={pin.captureCount > 0 ? 'fill-base-950' : 'fill-signal'}>
                    <rect x="-6" y="-4" width="12" height="8" rx="1.5" />
                    <rect x="-2.5" y="-6.3" width="5" height="2.3" rx="0.5" />
                    <circle cx="0" cy="0.4" r="2.1" className={pin.captureCount > 0 ? 'fill-signal' : 'fill-base-950'} />
                  </g>
                ) : (
                  pin.captureCount > 0 && <circle r="3" className="fill-base-950" />
                )}
                {pin.compassHeadingDeg !== undefined && (
                  <line
                    x1="0" y1="0"
                    x2={9 * Math.sin(degToRad(pin.compassHeadingDeg))}
                    y2={-9 * Math.cos(degToRad(pin.compassHeadingDeg))}
                    className="stroke-signal-hover"
                    strokeWidth="1.5"
                  />
                )}
                </>)}
              </g>
            ))}
          </svg>
        )}
      </div>
    </div>
  );
}

function degToRad(deg: number) {
  return (deg * Math.PI) / 180;
}
