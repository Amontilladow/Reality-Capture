import ExcelJS from 'exceljs';
import { DOCUMENT_CATEGORY_RULES, type DocumentCategory } from '@engineeringos/types';
import { INK_ARGB as INK, MUTED_ARGB as MUTED, BORDER_ARGB as BORDER, SECTION_FILL_ARGB as HEADER_FILL, BLUEPRINT_ARGB as BLUEPRINT, XLS_FONT as FONT } from '../../common/pdf/brand';

// Brief section 3: "Excel export" of the drawing register. A flat,
// one-row-per-drawing listing (unlike issue-xls.ts's one-sheet-per-record
// detail export): this is the register itself, not a per-record dossier.
// Colors/font: common/pdf/brand.ts.

const thin = { style: 'thin' as const, color: { argb: BORDER } };
const gridBorder = { top: thin, bottom: thin, left: thin, right: thin };

export interface SiteDrawingRegisterRow {
  drawingNumber: string;
  drawingTitle: string;
  discipline?: string;
  buildingOrZone?: string;
  floorOrLevel?: string;
  originator?: string;
  responsibleSubcontractor?: string;
  revisionNumber?: string;
  workflowStatus: string;
  documentClassification: string;
  isSuperseded: boolean;
  sourceProvider: string;
  issueDate?: string;
  lastVerifiedAt?: string;
  extractionStatus?: string;
  importBatchId?: string;
  // Projects Documents Hub categories other than Site Drawings
  contractorName?: string;
  submittedBy?: string;
}

const COLUMNS: { header: string; key: keyof SiteDrawingRegisterRow; width: number }[] = [
  { header: 'Drawing No.', key: 'drawingNumber', width: 18 },
  { header: 'Title', key: 'drawingTitle', width: 40 },
  { header: 'Discipline', key: 'discipline', width: 16 },
  { header: 'Building / Zone', key: 'buildingOrZone', width: 18 },
  { header: 'Floor / Level', key: 'floorOrLevel', width: 16 },
  { header: 'Originator', key: 'originator', width: 18 },
  { header: 'Responsible Subcontractor', key: 'responsibleSubcontractor', width: 22 },
  { header: 'Revision', key: 'revisionNumber', width: 10 },
  { header: 'Workflow Status', key: 'workflowStatus', width: 22 },
  { header: 'Document Classification', key: 'documentClassification', width: 20 },
  { header: 'Superseded', key: 'isSuperseded', width: 12 },
  { header: 'Source', key: 'sourceProvider', width: 14 },
  { header: 'Issue Date', key: 'issueDate', width: 14 },
  { header: 'Last Verified', key: 'lastVerifiedAt', width: 20 },
  { header: 'Extraction Status', key: 'extractionStatus', width: 16 },
  { header: 'Import Batch', key: 'importBatchId', width: 24 },
];

// Materials, calculations and method statements: the contractor is part of the document's identity, so it leads
// after the number and title; drawing-only fields (building, floor, originator, classification, import batch) are left out.
const DOCUMENT_COLUMNS: typeof COLUMNS = [
  { header: 'Document No.', key: 'drawingNumber', width: 18 },
  { header: 'Title', key: 'drawingTitle', width: 40 },
  { header: 'Discipline', key: 'discipline', width: 14 },
  { header: 'Contractor', key: 'contractorName', width: 26 },
  { header: 'Submitted By', key: 'submittedBy', width: 16 },
  { header: 'Revision', key: 'revisionNumber', width: 10 },
  { header: 'Workflow Status', key: 'workflowStatus', width: 22 },
  { header: 'Superseded', key: 'isSuperseded', width: 12 },
  { header: 'Source', key: 'sourceProvider', width: 14 },
  { header: 'Issue Date', key: 'issueDate', width: 14 },
  { header: 'Last Verified', key: 'lastVerifiedAt', width: 20 },
];

export async function buildSiteDrawingRegisterWorkbookBuffer(
  rows: SiteDrawingRegisterRow[],
  projectLabel: string,
  documentCategory: DocumentCategory = 'SITE_DRAWING',
): Promise<ExcelJS.Buffer> {
  const isDrawing = documentCategory === 'SITE_DRAWING';
  const COLUMNS_ = isDrawing ? COLUMNS : DOCUMENT_COLUMNS;
  const registerName = isDrawing ? 'Drawing Register' : `${DOCUMENT_CATEGORY_RULES[documentCategory].label} Register`;
  const unit = isDrawing ? 'drawing' : 'document';
  const workbook = new ExcelJS.Workbook();
  // Excel limits sheet names to 31 characters.
  const sheet = workbook.addWorksheet(registerName.slice(0, 31));
  sheet.columns = COLUMNS_.map((c) => ({ width: c.width }));

  const titleRow = sheet.addRow([`${projectLabel} — ${registerName}`]);
  sheet.mergeCells(titleRow.number, 1, titleRow.number, COLUMNS_.length);
  titleRow.getCell(1).font = { bold: true, size: 13, color: { argb: INK }, name: FONT };

  const generatedRow = sheet.addRow([`Generated ${new Date().toISOString().slice(0, 10)} — ${rows.length} ${unit}${rows.length === 1 ? '' : 's'}`]);
  sheet.mergeCells(generatedRow.number, 1, generatedRow.number, COLUMNS_.length);
  generatedRow.getCell(1).font = { italic: true, size: 9, color: { argb: MUTED }, name: FONT };
  sheet.addRow([]);

  const headerRow = sheet.addRow(COLUMNS_.map((c) => c.header));
  headerRow.eachCell((cell) => {
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: HEADER_FILL } };
    cell.font = { bold: true, size: 9.5, color: { argb: BLUEPRINT }, name: FONT };
    cell.border = gridBorder;
    cell.alignment = { vertical: 'middle' };
  });
  sheet.views = [{ state: 'frozen', ySplit: headerRow.number }];

  for (const row of rows) {
    const dataRow = sheet.addRow(COLUMNS_.map((c) => {
      const value = row[c.key];
      if (c.key === 'isSuperseded') return value ? 'Yes' : 'No';
      return value ?? '—';
    }));
    dataRow.eachCell({ includeEmpty: true }, (cell) => {
      cell.font = { size: 10, color: { argb: INK }, name: FONT };
      cell.border = gridBorder;
      cell.alignment = { vertical: 'middle' };
    });
  }

  return workbook.xlsx.writeBuffer();
}
