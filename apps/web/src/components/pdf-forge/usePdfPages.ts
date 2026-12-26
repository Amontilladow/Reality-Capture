import { useEffect, useState } from 'react';
import * as pdfjsLib from 'pdfjs-dist';
import pdfWorker from 'pdfjs-dist/build/pdf.worker.min.mjs?url';

pdfjsLib.GlobalWorkerOptions.workerSrc = pdfWorker;

export interface PdfPageInfo {
  /** Page width over height, as the page is shown (rotation included). */
  aspect: number;
  /** A small picture of the page, once drawn. */
  thumb?: string;
}

export type PdfPagesState =
  | { status: 'idle' | 'loading' }
  | { status: 'locked' }
  | { status: 'error' }
  | { status: 'ready'; pageCount: number; pages: PdfPageInfo[] };

const THUMB_CSS_WIDTH = 150;

/**
 * Reads a PDF in the browser with pdf.js: its page count and shapes at once, then a small picture of each page,
 * one after another, so the first pages show while a long document is still being drawn. A password-protected PDF
 * reports 'locked' (PDF Forge can remove the password on the server).
 */
export function usePdfPages(file: Blob | null): PdfPagesState {
  const [state, setState] = useState<PdfPagesState>({ status: 'idle' });

  useEffect(() => {
    if (!file) { setState({ status: 'idle' }); return; }
    let cancelled = false;
    let doc: pdfjsLib.PDFDocumentProxy | null = null;
    setState({ status: 'loading' });
    (async () => {
      try {
        doc = await pdfjsLib.getDocument({ data: new Uint8Array(await file.arrayBuffer()) }).promise;
        const pages: PdfPageInfo[] = [];
        for (let n = 1; n <= doc.numPages; n++) {
          const vp = (await doc.getPage(n)).getViewport({ scale: 1 });
          pages.push({ aspect: vp.width / vp.height });
        }
        if (cancelled) return;
        setState({ status: 'ready', pageCount: doc.numPages, pages: [...pages] });
        const ratio = Math.min(window.devicePixelRatio || 1, 2);
        for (let n = 1; n <= doc.numPages && !cancelled; n++) {
          const page = await doc.getPage(n);
          const base = page.getViewport({ scale: 1 });
          const vp = page.getViewport({ scale: (THUMB_CSS_WIDTH / base.width) * ratio });
          const canvas = document.createElement('canvas');
          canvas.width = Math.max(1, Math.floor(vp.width));
          canvas.height = Math.max(1, Math.floor(vp.height));
          const ctx = canvas.getContext('2d');
          if (!ctx) break;
          await page.render({ canvasContext: ctx, viewport: vp }).promise;
          pages[n - 1] = { ...pages[n - 1], thumb: canvas.toDataURL('image/jpeg', 0.82) };
          if (!cancelled) setState({ status: 'ready', pageCount: doc.numPages, pages: [...pages] });
        }
      } catch (err) {
        if (cancelled) return;
        setState({ status: (err as { name?: string })?.name === 'PasswordException' ? 'locked' : 'error' });
      }
    })();
    return () => { cancelled = true; void doc?.destroy(); };
  }, [file]);

  return state;
}

/** A bigger picture of one page, for placing a signature or a stamp on it. */
export async function renderPagePreview(file: Blob, pageNumber: number, cssWidth: number): Promise<{ url: string; aspect: number }> {
  const doc = await pdfjsLib.getDocument({ data: new Uint8Array(await file.arrayBuffer()) }).promise;
  try {
    const page = await doc.getPage(pageNumber);
    const base = page.getViewport({ scale: 1 });
    const ratio = Math.min(window.devicePixelRatio || 1, 2);
    const vp = page.getViewport({ scale: (cssWidth / base.width) * ratio });
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.floor(vp.width));
    canvas.height = Math.max(1, Math.floor(vp.height));
    await page.render({ canvasContext: canvas.getContext('2d')!, viewport: vp }).promise;
    return { url: canvas.toDataURL('image/jpeg', 0.88), aspect: base.width / base.height };
  } finally {
    void doc.destroy();
  }
}
