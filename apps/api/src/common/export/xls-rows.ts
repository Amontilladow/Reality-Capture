import type ExcelJS from 'exceljs';

export interface XlsPalette { INK: string; BORDER: string; SECTION_FILL: string; BLUEPRINT: string; FONT: string }

/**
 * The full-width row builders every branded XLS export shares (section
 * header, free-text block, spacer), for a sheet whose rows span columns
 * 1..fullWidthEnd. Field rows differ per layout, so each export keeps its own.
 */
export function xlsRowBuilders(fullWidthEnd: number, c: XlsPalette) {
  const thin = { style: 'thin' as const, color: { argb: c.BORDER } };
  const gridBorder = { top: thin, bottom: thin, left: thin, right: thin };

  function sectionRow(sheet: ExcelJS.Worksheet, title: string) {
    const row = sheet.addRow([title]);
    sheet.mergeCells(row.number, 1, row.number, fullWidthEnd);
    row.height = 20;
    row.eachCell({ includeEmpty: true }, (cell) => {
      cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: c.SECTION_FILL } };
      cell.font = { bold: true, size: 9, color: { argb: c.BLUEPRINT }, name: c.FONT };
      cell.alignment = { vertical: 'middle' };
      cell.border = gridBorder;
    });
    return row;
  }

  // One merged cell for long free text (title, query, response, comments).
  function textBlockRow(sheet: ExcelJS.Worksheet, text: string) {
    const row = sheet.addRow([text]);
    sheet.mergeCells(row.number, 1, row.number, fullWidthEnd);
    const lines = Math.max(1, Math.ceil(text.length / 95));
    row.height = Math.max(20, lines * 14);
    row.eachCell({ includeEmpty: true }, (cell) => {
      cell.font = { size: 10, color: { argb: c.INK }, name: c.FONT };
      cell.alignment = { vertical: 'top', wrapText: true };
      cell.border = gridBorder;
    });
    return row;
  }

  function spacerRow(sheet: ExcelJS.Worksheet) {
    const row = sheet.addRow(['', '']);
    row.height = 6;
    return row;
  }

  return { gridBorder, sectionRow, textBlockRow, spacerRow };
}

/**
 * Places a small square image at an exact pixel position/size within one cell (used for attachment
 * thumbnails by the RFI and Issue exports), via `twoCellAnchor` with explicit native (EMU, 9525 per px)
 * offsets on both corners. Deliberately NOT exceljs's `{tl: {col, row}, ext}` shorthand: that computes the
 * in-cell offset through `Anchor#col`'s setter (`nativeColOff = fraction * colWidth`), whose `colWidth`
 * (lib/doc/anchor.js) falls back to a hardcoded value whenever a column's width matches exceljs's
 * DEFAULT_COLUMN_WIDTH (see rfi-xls.ts's sheet.columns comment for the bug that caused), and it writes
 * `oneCellAnchor` with an `editAs` attribute that only `twoCellAnchor` defines in OOXML. Raw native
 * offsets bypass the width-dependent setter and take the better-tested twoCellAnchor path (what Excel's
 * own "Insert Picture" produces) since `br` is present.
 */
export function addPixelImage(
  sheet: ExcelJS.Worksheet,
  workbook: ExcelJS.Workbook,
  buffer: Buffer,
  extension: 'png' | 'jpeg',
  col: number,
  row: number,
  sizePx: number,
  padPx = 3,
) {
  const EMU_PER_PX = 9525;
  // exceljs's .d.ts pulls in a slightly different Buffer generic than this project's @types/node
  // (pnpm multiple-copies friction, not a real mismatch): cast at the boundary.
  const imageId = workbook.addImage({ buffer: buffer as unknown as ExcelJS.Buffer, extension });
  const tl = { nativeCol: col, nativeColOff: padPx * EMU_PER_PX, nativeRow: row, nativeRowOff: padPx * EMU_PER_PX };
  const br = { nativeCol: col, nativeColOff: (padPx + sizePx) * EMU_PER_PX, nativeRow: row, nativeRowOff: (padPx + sizePx) * EMU_PER_PX };
  // exceljs's public types only describe the fractional {col, row} shape; the native-offset shape is
  // supported internally (lib/doc/anchor.js branches on `address.nativeCol !== undefined`).
  sheet.addImage(imageId, { tl, br, editAs: 'oneCell' } as unknown as { tl: ExcelJS.Anchor; br: ExcelJS.Anchor });
}
