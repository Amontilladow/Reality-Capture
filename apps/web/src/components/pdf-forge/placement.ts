export interface PlacementBox {
  /** Left edge, top edge, width and height, each a share of the page (0 to 1), from the top-left corner. */
  x: number;
  y: number;
  width: number;
  height: number;
}

/** The box for a picture of a given shape, centred on a point, kept inside the page. */
export function boxAt(cx: number, cy: number, width: number, pageAspect: number, imageAspect: number): PlacementBox {
  const w = Math.min(Math.max(width, 0.04), 0.9);
  const h = Math.min(0.9, (w * pageAspect) / Math.max(imageAspect, 0.05));
  const x = Math.min(Math.max(cx - w / 2, 0), 1 - w);
  const y = Math.min(Math.max(cy - h / 2, 0), 1 - h);
  return { x: round(x), y: round(y), width: round(w), height: round(h) };
}

const round = (v: number) => Math.round(v * 10000) / 10000;
