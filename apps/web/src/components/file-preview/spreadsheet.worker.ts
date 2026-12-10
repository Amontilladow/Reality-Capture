/// <reference lib="webworker" />
import * as XLSX from 'xlsx';

// Spreadsheet parsing runs off the main thread: a large workbook would
// otherwise freeze the page, and the npm build of SheetJS has known
// prototype-pollution issues with hostile files, which a worker confines to
// a throwaway global scope instead of the app's own.
export interface SheetResult {
  sheets: { name: string; html: string; truncated: boolean }[];
}

const MAX_ROWS = 2000;

self.onmessage = (event: MessageEvent<ArrayBuffer>) => {
  try {
    const wb = XLSX.read(event.data, { type: 'array', sheetRows: MAX_ROWS + 1, cellHTML: false });
    const sheets = wb.SheetNames.map((name) => {
      const ws = wb.Sheets[name];
      const range = ws['!ref'] ? XLSX.utils.decode_range(ws['!ref']) : null;
      const truncated = Boolean(range && range.e.r >= MAX_ROWS);
      if (range && truncated) {
        range.e.r = MAX_ROWS - 1;
        ws['!ref'] = XLSX.utils.encode_range(range);
      }
      return { name, html: XLSX.utils.sheet_to_html(ws, { header: '', footer: '' }), truncated };
    });
    (self as unknown as Worker).postMessage({ ok: true, result: { sheets } satisfies SheetResult });
  } catch (err) {
    (self as unknown as Worker).postMessage({ ok: false, error: err instanceof Error ? err.message : String(err) });
  }
};
