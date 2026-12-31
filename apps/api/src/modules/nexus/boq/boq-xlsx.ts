// Reads a priced BOQ from Excel. The header row is found by its column names; rows with a description but no
// unit or quantity are section headings. Nothing is guessed: a row that cannot be read is reported.
import ExcelJS from 'exceljs';

export interface BoqRow {
  itemNo: string; description: string; unit: string; quantity: number; rate: number; amount: number;
  section: string | null; trade: string | null; rowNo: number;
}
export class BoqParseError extends Error {}

export const MAX_BOQ_ROWS = 20_000;

const COLUMNS: Record<string, RegExp> = {
  itemNo: /^(item|item ?(no|number|ref|code)\.?|ref\.?|boq ?(ref|no|item)\.?|no\.?)$/,
  description: /^(description|item description|description of works?|particulars)$/,
  unit: /^(unit|uom|units)$/,
  quantity: /^(qty|quantity|boq qty|contract qty|contract quantity)\.?$/,
  rate: /^(rate|unit rate|unit price|price)( ?\(.*\))?$/,
  amount: /^(amount|total|total amount|total price|value)( ?\(.*\))?$/,
  section: /^(section|bill|division)$/,
  trade: /^(trade|discipline|package)$/,
};

function value(cell: ExcelJS.Cell): unknown {
  const v = cell.value as unknown;
  if (v && typeof v === 'object') {
    const o = v as { result?: unknown; richText?: Array<{ text: string }>; text?: unknown };
    if (o.richText) return o.richText.map((t) => t.text).join('');
    if ('result' in o) return o.result;
    if ('text' in o) return o.text;
    if ('formula' in o || 'sharedFormula' in o || 'error' in o) return undefined;
  }
  return v;
}
const text = (cell: ExcelJS.Cell) => String(value(cell) ?? '').trim();

function number(cell: ExcelJS.Cell): number | null {
  const v = value(cell);
  if (typeof v === 'number') return Number.isFinite(v) ? v : null;
  const s = String(v ?? '').replace(/[,\s]/g, '');
  if (!s || s === '-') return null;
  const n = Number(s);
  return Number.isFinite(n) ? n : NaN;
}

export async function parseBoqWorkbook(buffer: Buffer): Promise<{ rows: BoqRow[]; warnings: string[] }> {
  const workbook = new ExcelJS.Workbook();
  try {
    // exceljs types its input as its own Buffer alias.
    await workbook.xlsx.load(buffer as unknown as ExcelJS.Buffer);
  } catch {
    throw new BoqParseError('The file is not a readable .xlsx workbook.');
  }
  const rows: BoqRow[] = [];
  const warnings: string[] = [];
  const problems: string[] = [];
  const seen = new Set<string>();

  for (const sheet of workbook.worksheets) {
    let headerRow = 0;
    let cols: Record<string, number> = {};
    for (let r = 1; r <= Math.min(30, sheet.rowCount) && !headerRow; r++) {
      const found: Record<string, number> = {};
      sheet.getRow(r).eachCell((cell, c) => {
        const label = text(cell).toLowerCase().replace(/\s+/g, ' ');
        for (const [key, pattern] of Object.entries(COLUMNS)) if (!found[key] && pattern.test(label)) found[key] = c;
      });
      if (found.itemNo && found.description && found.quantity && found.unit) { headerRow = r; cols = found; }
    }
    if (!headerRow) { warnings.push(`Sheet "${sheet.name}" was skipped: no header row with Item, Description, Unit and Quantity.`); continue; }

    let section: string | null = null;
    for (let r = headerRow + 1; r <= sheet.rowCount; r++) {
      const row = sheet.getRow(r);
      const itemNo = text(row.getCell(cols.itemNo));
      const description = text(row.getCell(cols.description));
      const unit = text(row.getCell(cols.unit));
      const quantity = number(row.getCell(cols.quantity));
      const rate = cols.rate ? number(row.getCell(cols.rate)) : null;
      const amount = cols.amount ? number(row.getCell(cols.amount)) : null;
      if (!unit && quantity === null) {
        if (description && rate === null) section = description;
        continue;
      }
      if (!itemNo && !description) continue; // totals rows
      const at = `${sheet.name} row ${r}`;
      if (!itemNo) { if (quantity !== null && unit) problems.push(`${at}: no item number.`); continue; }
      if (quantity === null || Number.isNaN(quantity)) { problems.push(`${at}: quantity is not a number.`); continue; }
      if (Number.isNaN(rate) || Number.isNaN(amount)) { problems.push(`${at}: rate or amount is not a number.`); continue; }
      if (seen.has(itemNo)) { problems.push(`${at}: item number "${itemNo}" is used twice.`); continue; }
      seen.add(itemNo);
      const effectiveRate = rate ?? (amount !== null && quantity ? amount / quantity : 0);
      const effectiveAmount = amount ?? quantity * effectiveRate;
      if (rate !== null && amount !== null && Math.abs(quantity * rate - amount) > Math.max(1, Math.abs(amount) * 0.001)) {
        warnings.push(`${at}: amount ${amount} differs from quantity x rate ${Math.round(quantity * rate * 100) / 100}.`);
      }
      rows.push({
        itemNo: itemNo.slice(0, 100), description, unit: unit.slice(0, 30), quantity, rate: effectiveRate, amount: effectiveAmount,
        section: (cols.section ? text(row.getCell(cols.section)) : '') || section,
        trade: (cols.trade ? text(row.getCell(cols.trade)) : '') || (workbook.worksheets.length > 1 ? sheet.name : null),
        rowNo: r,
      });
      if (rows.length > MAX_BOQ_ROWS) throw new BoqParseError(`The BOQ has more than ${MAX_BOQ_ROWS} items.`);
    }
  }
  if (problems.length) {
    throw new BoqParseError(`The BOQ was not imported. ${problems.slice(0, 8).join(' ')}${problems.length > 8 ? ` And ${problems.length - 8} more.` : ''}`);
  }
  if (!rows.length) throw new BoqParseError('No BOQ items were found. The sheet needs columns for Item, Description, Unit and Quantity.');
  return { rows, warnings };
}
