import { useEffect, useState } from 'react';
import { parseCsv } from './csv';

// Spreadsheet preview. .xlsx is read with exceljs (already used for exports);
// the older `xlsx` (SheetJS 0.18) package in this app is deliberately NOT used
// to parse uploaded files, because that version has a known prototype-pollution
// flaw when reading crafted workbooks. Cells are rendered as React text, so
// nothing in a workbook is ever interpreted as HTML.

const MAX_ROWS = 2000;
const MAX_COLS = 60;

interface Sheet { name: string; rows: string[][]; truncated: boolean }

async function readWorkbook(bytes: ArrayBuffer): Promise<Sheet[]> {
  const { default: ExcelJS } = await import('exceljs');
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(bytes);
  const sheets: Sheet[] = [];
  wb.eachSheet((ws) => {
    const rows: string[][] = [];
    let truncated = ws.rowCount > MAX_ROWS || ws.columnCount > MAX_COLS;
    const lastRow = Math.min(ws.rowCount, MAX_ROWS);
    const lastCol = Math.min(ws.columnCount, MAX_COLS);
    for (let r = 1; r <= lastRow; r++) {
      const row = ws.getRow(r);
      const out: string[] = [];
      for (let c = 1; c <= lastCol; c++) {
        let text = '';
        try { text = row.getCell(c).text ?? ''; } catch { text = ''; truncated = true; }
        out.push(text);
      }
      rows.push(out);
    }
    // Drop trailing empty rows the sheet's used range often includes.
    while (rows.length && rows[rows.length - 1].every((v) => v === '')) rows.pop();
    sheets.push({ name: ws.name, rows, truncated });
  });
  return sheets;
}

function columnLabel(i: number): string {
  let s = '';
  let n = i + 1;
  while (n > 0) { const m = (n - 1) % 26; s = String.fromCharCode(65 + m) + s; n = Math.floor((n - 1) / 26); }
  return s;
}

export default function SheetPreview({ bytes, format }: { bytes: ArrayBuffer; format: 'xlsx' | 'csv' }) {
  const [sheets, setSheets] = useState<Sheet[] | null>(null);
  const [active, setActive] = useState(0);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    setSheets(null);
    setError(null);
    (async () => {
      if (format === 'csv') {
        const text = new TextDecoder('utf-8').decode(bytes);
        const { rows, truncated } = parseCsv(text, MAX_ROWS);
        return [{ name: 'Sheet 1', rows: rows.map((r) => r.slice(0, MAX_COLS)), truncated: truncated || rows.some((r) => r.length > MAX_COLS) }];
      }
      return readWorkbook(bytes);
    })()
      .then((s) => { if (!cancelled) { setSheets(s); setActive(0); } })
      .catch(() => { if (!cancelled) setError('This spreadsheet could not be read. Download it to open it in Excel.'); });
    return () => { cancelled = true; };
  }, [bytes, format]);

  if (error) return <div className="p-8 text-center text-sm text-danger">{error}</div>;
  if (!sheets) return <div className="p-8 text-center text-sm text-ink-500">Reading spreadsheet…</div>;
  if (sheets.length === 0) return <div className="p-8 text-center text-sm text-ink-500">This workbook has no sheets.</div>;

  const sheet = sheets[Math.min(active, sheets.length - 1)];
  const width = sheet.rows.reduce((m, r) => Math.max(m, r.length), 0);

  return (
    <div className="flex flex-col h-full min-h-0">
      {sheets.length > 1 && (
        <div role="tablist" aria-label="Sheets" className="flex gap-2 overflow-x-auto px-4 pt-2 shrink-0 border-b border-ink-100/10">
          {sheets.map((s, i) => (
            <button
              key={`${s.name}-${i}`}
              role="tab"
              aria-selected={i === active}
              onClick={() => setActive(i)}
              className={`px-4 py-2 text-xs rounded-t-md whitespace-nowrap ${i === active ? 'bg-base-700 text-ink-100' : 'text-ink-500 hover:text-ink-100'}`}
            >
              {s.name}
            </button>
          ))}
        </div>
      )}
      {sheet.truncated && (
        <div className="px-4 py-2 text-xs text-ink-500 shrink-0">
          Showing the first {MAX_ROWS.toLocaleString()} rows and {MAX_COLS} columns. Download the file to see all of it.
        </div>
      )}
      <div className="overflow-auto flex-1 min-h-0" tabIndex={0} aria-label={`Sheet ${sheet.name}`}>
        {sheet.rows.length === 0 ? (
          <div className="p-8 text-center text-sm text-ink-500">This sheet is empty.</div>
        ) : (
          <table className="text-xs border-collapse">
            <thead className="sticky top-0 bg-base-800 z-[1]">
              <tr>
                <th className="w-10 px-2 py-2 border border-ink-100/10 text-ink-500 font-normal" />
                {Array.from({ length: width }, (_, c) => (
                  <th key={c} className="px-2 py-2 border border-ink-100/10 text-ink-500 font-normal min-w-[5rem]">{columnLabel(c)}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {sheet.rows.map((r, ri) => (
                <tr key={ri}>
                  <td className="px-2 py-2 border border-ink-100/10 text-ink-500 text-right sticky left-0 bg-base-800">{ri + 1}</td>
                  {Array.from({ length: width }, (_, c) => (
                    <td key={c} className="px-2 py-2 border border-ink-100/10 text-ink-100 whitespace-pre max-w-[24rem] overflow-hidden text-ellipsis">{r[c] ?? ''}</td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
}
