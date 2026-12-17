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
