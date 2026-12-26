import { useEffect, useRef, useState } from 'react';
import { renderPagePreview } from './usePdfPages';
import { boxAt, type PlacementBox } from './placement';

export type { PlacementBox };

/**
 * Shows one page and lets the user tap or drag where a signature or stamp goes, with a size slider. The picture
 * itself is drawn in the box, so what they see is what lands on the PDF.
 */
export function PlacementPicker({
  file, pageNumber, imageUrl, imageAspect, value, onChange,
}: {
  file: Blob;
  pageNumber: number;
  imageUrl: string | null;
  imageAspect: number;
  value: PlacementBox | null;
  onChange: (box: PlacementBox, pageAspect: number) => void;
}) {
  const host = useRef<HTMLDivElement>(null);
  const [page, setPage] = useState<{ url: string; aspect: number } | null>(null);
  const [failed, setFailed] = useState(false);
  const dragging = useRef(false);
  const [width, setWidth] = useState(value?.width ?? 0.25);

  useEffect(() => {
    let cancelled = false;
    setPage(null);
    setFailed(false);
    const cssWidth = Math.min(560, host.current?.clientWidth || 360);
    renderPagePreview(file, pageNumber, cssWidth)
      .then((p) => {
        if (cancelled) return;
        setPage(p);
        if (!value) onChange(boxAt(0.75, 0.86, width, p.aspect, imageAspect), p.aspect);
      })
      .catch(() => { if (!cancelled) setFailed(true); });
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- redraw only when the page or file changes
  }, [file, pageNumber]);

  // Keep the box's shape when a new picture (a redrawn signature) has another shape.
  useEffect(() => {
    if (page && value) onChange(boxAt(value.x + value.width / 2, value.y + value.height / 2, value.width, page.aspect, imageAspect), page.aspect);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only the picture's shape matters here
  }, [imageAspect]);

  function place(e: React.PointerEvent<HTMLDivElement>) {
    if (!page) return;
    const r = e.currentTarget.getBoundingClientRect();
    onChange(boxAt((e.clientX - r.left) / r.width, (e.clientY - r.top) / r.height, width, page.aspect, imageAspect), page.aspect);
  }

  function resize(next: number) {
    setWidth(next);
    if (page && value) onChange(boxAt(value.x + value.width / 2, value.y + value.height / 2, next, page.aspect, imageAspect), page.aspect);
  }

  return (
    <div ref={host} className="flex flex-col gap-4">
      {failed && <p className="text-sm text-danger">This page could not be shown. The stamp still goes where the numbers below say.</p>}
      {!page && !failed && <div className="aspect-[3/4] max-w-[560px] w-full rounded-lg bg-base-900 animate-pulse" aria-label="Drawing the page" />}
      {page && (
        <div
          role="application"
          aria-label={`Page ${pageNumber}: tap where it goes`}
          className="relative w-full max-w-[560px] select-none touch-none cursor-crosshair rounded-lg overflow-hidden border border-base-600 bg-white shadow-sm"
          style={{ aspectRatio: String(page.aspect) }}
          onPointerDown={(e) => { dragging.current = true; e.currentTarget.setPointerCapture?.(e.pointerId); place(e); }}
          onPointerMove={(e) => { if (dragging.current) place(e); }}
          onPointerUp={() => { dragging.current = false; }}
          onPointerCancel={() => { dragging.current = false; }}
        >
          <img src={page.url} alt="" className="absolute inset-0 w-full h-full" draggable={false} />
          {value && (
            <div
              className="absolute border-2 border-dashed border-blueprint bg-blueprint/10 rounded-sm"
              style={{ left: `${value.x * 100}%`, top: `${value.y * 100}%`, width: `${value.width * 100}%`, height: `${value.height * 100}%` }}
            >
              {imageUrl && <img src={imageUrl} alt="" className="w-full h-full object-contain" draggable={false} />}
            </div>
          )}
        </div>
      )}
      <label className="flex items-center gap-4 text-sm text-ink-300">
        <span className="shrink-0">Size</span>
        <input
          type="range" min={0.06} max={0.6} step={0.01} value={width}
          onChange={(e) => resize(Number(e.target.value))}
          className="w-full accent-[rgb(var(--rc-blueprint))]"
          aria-label="Stamp size"
        />
      </label>
    </div>
  );
}
