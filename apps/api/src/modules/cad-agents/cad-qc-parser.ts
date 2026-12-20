import type { CadQcParseResult, CadQcRow } from '@engineeringos/types';

// Reads the official ADM/DRM QC report (.err, QC tool v2.3 table layout) into rows for display.
// The .err file itself stays the record and is stored byte for byte; this is a display copy only.
// When the layout is not recognised the result says so (parsed: false) and the job goes to
// engineering review: a report we cannot read is never shown as "zero errors".
//
// Same row pattern as apps/adm-gis-prep/tests/test_adm_trial_01.py, which is checked against the
// real Trial 01 report (104 errors in 15 rows).
const ROW = /^\|\s*(?<sno>\d+)\s*\|\s*(?<category>General|Logical|Attribute)\s+error:\s+(?<text>.+?)\s*\|\s*(?<count>\d+)\s*\|(?<layer>[^|]*)\|\s*$/;
const OTHER_ROW = /^\|\s*(?<sno>\d+)\s*\|\s*(?<text>[^|]+?)\s*\|\s*(?<count>\d+)\s*\|(?<layer>[^|]*)\|\s*$/;
const TOTAL = /Total\s+Errors\s+found\s*\|\s*(\d+)/i;
const WARNINGS = /Total\s+Warnings?\s+found\s*\|\s*(\d+)/i;
const PROGRAM = /^Program:\s*(.+?)\s*$/m;
const VERSION = /^Version:\s*(.+?)\s*$/m;
const DRAWING = /Result of the Quality Check for drawing file:\s*(.+?)\s*$/m;
// A report with no error table at all but an explicit "no errors" sentence. Wording varies between QC builds,
// so this is only trusted together with the report header (Program/Version).
const NO_ERRORS = /\b(no\s+errors?\s+found|total\s+errors\s+found\s*\|\s*0\b)/i;

export function parseQcReport(content: Buffer | string): CadQcParseResult {
  // The QC tool writes ANSI/ASCII with CRLF. latin1 keeps every byte as one character, so nothing is lost.
  const text = typeof content === 'string' ? content : content.toString('latin1');
  const problems: string[] = [];
  const rows: CadQcRow[] = [];
  let totalErrors: number | null = null;
  let warnings: number | null = null;

  for (const raw of text.split(/\r?\n/)) {
    const line = raw.replace(/\t/g, ' ');
    const total = TOTAL.exec(line);
    if (total) { totalErrors = parseInt(total[1], 10); continue; }
    const warn = WARNINGS.exec(line);
    if (warn) { warnings = parseInt(warn[1], 10); continue; }
    const m = ROW.exec(line);
    if (m?.groups) {
      rows.push({
        sno: parseInt(m.groups.sno, 10), category: m.groups.category as CadQcRow['category'],
        description: squash(m.groups.text), count: parseInt(m.groups.count, 10), layer: m.groups.layer.trim(),
      });
      continue;
    }
    const o = OTHER_ROW.exec(line);
    if (o?.groups && !/error description/i.test(o.groups.text)) {
      rows.push({
        sno: parseInt(o.groups.sno, 10), category: 'Other', description: squash(o.groups.text),
        count: parseInt(o.groups.count, 10), layer: o.groups.layer.trim(),
      });
    }
  }

  const toolName = PROGRAM.exec(text)?.[1];
  const toolVersion = VERSION.exec(text)?.[1];
  const drawingName = DRAWING.exec(text)?.[1];
  const rowsTotal = rows.reduce((s, r) => s + r.count, 0);

  if (!toolName || !toolVersion) problems.push('The report header (Program / Version) was not found.');
  if (totalErrors === null) {
    if (rows.length === 0 && toolName && NO_ERRORS.test(text)) totalErrors = 0;
    else problems.push('The "Total Errors found" line was not found.');
  }
  if (totalErrors !== null && rows.length > 0 && rowsTotal !== totalErrors) {
    problems.push(`The error rows add up to ${rowsTotal}, but the report total is ${totalErrors}.`);
  }
  if (totalErrors !== null && totalErrors > 0 && rows.length === 0) {
    problems.push(`The report total is ${totalErrors}, but no error rows could be read.`);
  }

  return {
    parsed: problems.length === 0, toolName, toolVersion, drawingName,
    totalErrors, warnings, rows, rowsTotal, problems,
  };
}

function squash(s: string): string {
  return s.split(/\s+/).filter(Boolean).join(' ');
}
