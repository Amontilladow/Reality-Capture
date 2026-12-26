import { useEffect, useRef, useState } from 'react';

const INK = '#12266e';

/**
 * Draw a signature with a finger, a pen or the mouse. Hands back a PNG with a see-through background, cut to the
 * ink, so it can be stamped on any drawing. Nothing leaves the browser until the user applies it.
 */
export function SignaturePad({ onChange }: { onChange: (png: Blob | null) => void }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const drawing = useRef(false);
  const last = useRef<{ x: number; y: number } | null>(null);
  const [empty, setEmpty] = useState(true);

  useEffect(() => {
    const el = canvas.current;
    if (!el) return;
    const ratio = Math.min(window.devicePixelRatio || 1, 2);
    el.width = Math.round(el.clientWidth * ratio) || 600;
    el.height = Math.round(el.clientHeight * ratio) || 200;
    const ctx = el.getContext('2d');
    if (ctx) {
      ctx.scale(ratio, ratio);
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      ctx.strokeStyle = INK;
      ctx.lineWidth = 2.6;
    }
  }, []);

  function point(e: React.PointerEvent<HTMLCanvasElement>) {
    const r = e.currentTarget.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  }

  function down(e: React.PointerEvent<HTMLCanvasElement>) {
    e.currentTarget.setPointerCapture?.(e.pointerId);
    drawing.current = true;
    last.current = point(e);
  }

  function move(e: React.PointerEvent<HTMLCanvasElement>) {
    if (!drawing.current || !last.current) return;
    const ctx = e.currentTarget.getContext('2d');
    const p = point(e);
    if (ctx) {
      ctx.beginPath();
      ctx.moveTo(last.current.x, last.current.y);
      ctx.lineTo(p.x, p.y);
      ctx.stroke();
    }
    last.current = p;
    if (empty) setEmpty(false);
  }

  function up() {
    if (!drawing.current) return;
    drawing.current = false;
    last.current = null;
    if (!empty) void exportPng().then(onChange);
  }

  async function exportPng(): Promise<Blob | null> {
    const el = canvas.current;
    const ctx = el?.getContext('2d');
    if (!el || !ctx) return null;
    const { data, width, height } = ctx.getImageData(0, 0, el.width, el.height);
    let minX = width, minY = height, maxX = -1, maxY = -1;
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        if (data[(y * width + x) * 4 + 3] > 0) {
          if (x < minX) minX = x;
          if (x > maxX) maxX = x;
          if (y < minY) minY = y;
          if (y > maxY) maxY = y;
        }
      }
    }
    if (maxX < 0) return null;
    const pad = 6;
    minX = Math.max(0, minX - pad); minY = Math.max(0, minY - pad);
    maxX = Math.min(width - 1, maxX + pad); maxY = Math.min(height - 1, maxY + pad);
    const out = document.createElement('canvas');
    out.width = maxX - minX + 1;
    out.height = maxY - minY + 1;
    out.getContext('2d')?.drawImage(el, minX, minY, out.width, out.height, 0, 0, out.width, out.height);
    return new Promise((resolve) => out.toBlob((b) => resolve(b), 'image/png'));
  }

  function clear() {
    const el = canvas.current;
    el?.getContext('2d')?.clearRect(0, 0, el.width, el.height);
    setEmpty(true);
    onChange(null);
  }

  return (
    <div className="flex flex-col gap-2">
      <div className="relative rounded-lg border border-base-600 bg-white">
        <canvas
          ref={canvas}
          aria-label="Signature pad: draw your signature here"
          className="block w-full h-40 touch-none cursor-crosshair rounded-lg"
          onPointerDown={down}
          onPointerMove={move}
          onPointerUp={up}
          onPointerLeave={up}
          onPointerCancel={up}
        />
        <div className="pointer-events-none absolute left-4 right-4 bottom-8 border-b border-dashed border-[#cbd5e1]" />
        {empty && <span className="pointer-events-none absolute inset-0 flex items-center justify-center text-sm text-[#94a3b8]">Sign here</span>}
      </div>
      <button type="button" onClick={clear} disabled={empty} className="self-start text-sm font-semibold text-blueprint hover:underline disabled:opacity-40 min-h-10">
        Clear and sign again
      </button>
    </div>
  );
}
