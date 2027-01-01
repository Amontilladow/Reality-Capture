// Text reading (OCR) in the browser with Tesseract. The worker, the engine and the language data are all served by
// M4OS itself (vite.config.ts, scannerAssets), so no page image or text leaves the device.
import type { PdfWord } from './pdf';

export type OcrLanguage = 'eng+ara' | 'eng' | 'ara';
export const OCR_LANGUAGES: { id: OcrLanguage; label: string }[] = [
  { id: 'eng+ara', label: 'English and Arabic' },
  { id: 'eng', label: 'English' },
  { id: 'ara', label: 'Arabic' },
];
export const OCR_BASE = '/ocr/v7'; // bump with tesseract.js: the files are cached for a year

export interface OcrEngine {
  read(page: HTMLCanvasElement, onProgress?: (fraction: number) => void): Promise<PdfWord[]>;
  close(): Promise<void>;
}

interface Box { x0: number; y0: number; x1: number; y1: number }
interface OcrBlock {
  paragraphs: { lines: { bbox: Box; baseline?: Box; words: { text: string; bbox: Box }[] }[] }[];
}

// Flattens Tesseract's block tree into words, giving each the baseline and height of its line.
export function wordsFromBlocks(blocks: OcrBlock[] | null | undefined): PdfWord[] {
  const out: PdfWord[] = [];
  for (const block of blocks ?? []) {
    for (const paragraph of block.paragraphs) {
      for (const line of paragraph.lines) {
        for (const word of line.words) {
          const { x0, y0, x1, y1 } = word.bbox;
          let baseline: number | undefined;
          const b = line.baseline;
          if (b && b.x1 !== b.x0) baseline = b.y0 + ((b.y1 - b.y0) * ((x0 + x1) / 2 - b.x0)) / (b.x1 - b.x0);
          out.push({ text: word.text, x0, y0, x1, y1, baseline, lineHeight: line.bbox.y1 - line.bbox.y0 });
        }
      }
    }
  }
  return out;
}

export async function createOcrEngine(language: OcrLanguage): Promise<OcrEngine> {
  const { createWorker } = await import('tesseract.js');
  const base = `${window.location.origin}${OCR_BASE}`;
  let progress: ((fraction: number) => void) | undefined;
  // createWorker never settles when the language data cannot be loaded; only errorHandler hears of it.
  let fail: (reason: Error) => void = () => undefined;
  const failed = new Promise<never>((_, reject) => { fail = reject; });
  // 1 = the neural (LSTM) engine, the only one whose files are shipped.
  const starting = createWorker(language.split('+'), 1, {
    workerPath: `${base}/worker.min.js`,
    corePath: base,
    langPath: base,
    workerBlobURL: false,
    logger: (m) => { if (m.status === 'recognizing text') progress?.(m.progress); },
    errorHandler: (error) => fail(new Error(String(error))),
  });
  const worker = await Promise.race([starting, failed]);
  return {
    async read(page, onProgress) {
      progress = onProgress;
      const { data } = await worker.recognize(page, {}, { blocks: true, text: false });
      return wordsFromBlocks(data.blocks as unknown as OcrBlock[] | null);
    },
    async close() { await worker.terminate(); },
  };
}
