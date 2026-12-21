import jsQR from 'jsqr';

// Reads QR codes in the browser. Uses the phone's built-in detector where there is one (fast, handles hard angles)
// and the bundled jsQR decoder everywhere else (iPhone Safari, desktop Firefox), so it works on every device.

export type QrReading =
  | { kind: 'm4os'; path: string } // a share link made by this site: safe to open directly
  | { kind: 'link'; url: string } // any other web address: shown first, opened only when the person taps
  | { kind: 'text'; text: string };

const M4OS_PATH = /^\/q\/[A-Za-z0-9_-]{32}$/;

// Decides what a scanned code is. Only an address on THIS site, in the exact share-link shape, counts as ours;
// everything else is untrusted text and is never opened or followed automatically.
export function classifyQrText(raw: string, origin: string): QrReading {
  const text = raw.trim();
  try {
    const url = new URL(text);
    if (url.protocol === 'http:' || url.protocol === 'https:') {
      if (url.origin === origin && M4OS_PATH.test(url.pathname) && !/[?#]/.test(text)) return { kind: 'm4os', path: url.pathname };
      return { kind: 'link', url: url.toString() };
    }
  } catch {
    // not an address
  }
  return { kind: 'text', text };
}

interface DetectorLike { detect(source: CanvasImageSource): Promise<{ rawValue: string }[]> }
let nativeDetector: DetectorLike | null | undefined;

function native(): DetectorLike | null {
  if (nativeDetector !== undefined) return nativeDetector;
  try {
    const Ctor = (globalThis as { BarcodeDetector?: new (o: { formats: string[] }) => DetectorLike }).BarcodeDetector;
    nativeDetector = Ctor ? new Ctor({ formats: ['qr_code'] }) : null;
  } catch {
    nativeDetector = null;
  }
  return nativeDetector;
}

// Finds a QR code in one frame or photo. Returns its text, or null when there is none.
export async function readQr(source: HTMLCanvasElement | HTMLVideoElement | ImageBitmap): Promise<string | null> {
  const detector = native();
  if (detector) {
    try {
      const found = await detector.detect(source);
      if (found[0]?.rawValue) return found[0].rawValue;
    } catch {
      // fall through to the bundled decoder
    }
  }
  const w = source instanceof HTMLVideoElement ? source.videoWidth : source.width;
  const h = source instanceof HTMLVideoElement ? source.videoHeight : source.height;
  if (!w || !h) return null;
  // Try a large size first (a small code in a big photo needs the detail), then a smaller one (faster, and steadier on
  // blurry or noisy frames).
  for (const maxEdge of [2000, 1000]) {
    const scale = Math.min(1, maxEdge / Math.max(w, h));
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(w * scale); canvas.height = Math.round(h * scale);
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) return null;
    ctx.drawImage(source, 0, 0, canvas.width, canvas.height);
    const data = ctx.getImageData(0, 0, canvas.width, canvas.height);
    const hit = jsQR(data.data, data.width, data.height, { inversionAttempts: 'attemptBoth' });
    if (hit?.data) return hit.data;
    if (scale === 1) break; // already at full size; a smaller pass is not needed
  }
  return null;
}

export async function readQrFromFile(file: File): Promise<string | null> {
  let bitmap: ImageBitmap;
  try { bitmap = await createImageBitmap(file); } catch { return null; } // a file the browser cannot decode has no code
  try { return await readQr(bitmap); } finally { bitmap.close(); }
}
