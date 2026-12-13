import QRCode from 'qrcode';

// QR code images for share links, with the M4OS mark in the centre.
//
// The code is generated at error-correction level H (about 30% of it can be unreadable and it still scans) and
// the logo covers well under 5% of the symbol's area, away from the three corner finder patterns, so it scans
// with a wide safety margin. Black modules on white with a 4-module quiet zone, for the best read on any phone.

export const QUIET_ZONE = 4;
export const LOGO_FRACTION = 0.2; // logo plate width as a fraction of the symbol width (about 4% of its area)

export interface QrLayout { modules: number; total: number; logoModules: number; logoStart: number; isDark: (row: number, col: number) => boolean }

export function qrLayout(text: string): QrLayout {
  const qr = QRCode.create(text, { errorCorrectionLevel: 'H' });
  const modules = qr.modules.size;
  let logoModules = Math.round(modules * LOGO_FRACTION);
  if (logoModules % 2 !== modules % 2) logoModules += 1; // keep it centred on the module grid
  return {
    modules, total: modules + QUIET_ZONE * 2, logoModules, logoStart: (modules - logoModules) / 2,
    isDark: (row, col) => Boolean(qr.modules.get(row, col)),
  };
}

// True when module (row, col) lies under the logo plate, so it is left blank.
export function underLogo(l: QrLayout, row: number, col: number): boolean {
  return row >= l.logoStart && row < l.logoStart + l.logoModules && col >= l.logoStart && col < l.logoStart + l.logoModules;
}

function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('Could not load the logo'));
    img.src = src;
  });
}

export async function qrToCanvas(text: string, sizePx = 1024, logoSrc = '/logo-mark.png'): Promise<HTMLCanvasElement> {
  const l = qrLayout(text);
  const cell = Math.max(1, Math.floor(sizePx / l.total));
  const px = cell * l.total;
  const canvas = document.createElement('canvas');
  canvas.width = px; canvas.height = px;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas is not available in this browser');
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, px, px);
  ctx.fillStyle = '#000000';
  for (let r = 0; r < l.modules; r++) {
    for (let c = 0; c < l.modules; c++) {
      if (l.isDark(r, c) && !underLogo(l, r, c)) ctx.fillRect((c + QUIET_ZONE) * cell, (r + QUIET_ZONE) * cell, cell, cell);
    }
  }
  // White plate with a small margin, then the mark, so the logo never touches a data module.
  const plate = l.logoModules * cell;
  const at = (l.logoStart + QUIET_ZONE) * cell;
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(at, at, plate, plate);
  try {
    const logo = await loadImage(logoSrc);
    const pad = Math.round(cell * 0.6);
    ctx.drawImage(logo, at + pad, at + pad, plate - pad * 2, plate - pad * 2);
  } catch {
    // The code is complete without the mark; never fail the share because the logo could not load.
  }
  return canvas;
}

// A vector version (for print) with the logo embedded as an image.
export async function qrToSvg(text: string, logoSrc = '/logo-mark.png'): Promise<string> {
  const l = qrLayout(text);
  let rects = '';
  for (let r = 0; r < l.modules; r++) {
    for (let c = 0; c < l.modules; c++) {
      if (l.isDark(r, c) && !underLogo(l, r, c)) rects += `M${c + QUIET_ZONE} ${r + QUIET_ZONE}h1v1h-1z`;
    }
  }
  let logo = '';
  try {
    const img = await loadImage(logoSrc);
    const canvas = document.createElement('canvas');
    canvas.width = img.naturalWidth; canvas.height = img.naturalHeight;
    canvas.getContext('2d')?.drawImage(img, 0, 0);
    const pad = 0.6;
    const at = l.logoStart + QUIET_ZONE;
    logo = `<rect x="${at}" y="${at}" width="${l.logoModules}" height="${l.logoModules}" fill="#fff"/><image x="${at + pad}" y="${at + pad}" width="${l.logoModules - pad * 2}" height="${l.logoModules - pad * 2}" href="${canvas.toDataURL('image/png')}"/>`;
  } catch {
    logo = '';
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${l.total} ${l.total}" shape-rendering="crispEdges"><rect width="${l.total}" height="${l.total}" fill="#fff"/><path d="${rects}" fill="#000"/>${logo}</svg>`;
}
