import { useState } from 'react';

const SIZE = 176;
const ZOOM = 3;

/** A flat photo with a magnifier that follows the cursor or finger. */
export function ImageLoupe({ src, alt, on }: { src: string; alt: string; on: boolean }) {
  const [lens, setLens] = useState<React.CSSProperties | null>(null);
  function move(e: React.PointerEvent<HTMLImageElement>) {
    const img = e.currentTarget;
    const box = img.getBoundingClientRect();
    // The photo is letterboxed inside its element (object-contain).
    const scale = Math.min(box.width / img.naturalWidth, box.height / img.naturalHeight);
    const w = img.naturalWidth * scale;
    const h = img.naturalHeight * scale;
    const x = e.clientX - box.left - (box.width - w) / 2;
    const y = e.clientY - box.top - (box.height - h) / 2;
    if (!(x >= 0 && y >= 0 && x <= w && y <= h)) { setLens(null); return; }
    setLens({
      left: e.clientX - box.left - SIZE / 2, top: e.clientY - box.top - SIZE / 2, width: SIZE, height: SIZE,
      backgroundImage: `url("${src}")`, backgroundSize: `${w * ZOOM}px ${h * ZOOM}px`,
      backgroundPosition: `${SIZE / 2 - x * ZOOM}px ${SIZE / 2 - y * ZOOM}px`,
    });
  }
  return (
    <div className="relative h-full w-full overflow-hidden">
      <img src={src} alt={alt} draggable={false} className="h-full w-full touch-none object-contain" onPointerMove={move} onPointerDown={move} onPointerLeave={() => setLens(null)} />
      {on && lens && <div data-testid="loupe" className="pointer-events-none absolute rounded-full border-2 border-signal bg-base-950 bg-no-repeat shadow-xl" style={lens} />}
    </div>
  );
}
