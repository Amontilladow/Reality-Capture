import { readFileSync } from 'fs';
import { join } from 'path';
import { parseQcReport } from './cad-qc-parser';

// The real report the official QC tool v2.3 produced for ADM QC Trial 01 (committed by the GIS preparation
// module). It is the reference the automated run on the workstation must reproduce.
const TRIAL_01 = join(__dirname, '../../../../adm-gis-prep/fixtures/adm_qc_trial/CONVERSION_DRAFT.err');

describe('parseQcReport (official ADM/DRM QC .err)', () => {
  it('reads the Trial 01 report exactly: 104 errors in 15 rows, header and drawing name', () => {
    const r = parseQcReport(readFileSync(TRIAL_01));
    expect(r.parsed).toBe(true);
    expect(r.problems).toEqual([]);
    expect(r.totalErrors).toBe(104);
    expect(r.rows).toHaveLength(15);
    expect(r.rowsTotal).toBe(104);
    expect(r.toolName).toBe('QC');
    expect(r.toolVersion).toBe('2.3');
    expect(r.drawingName).toBe('CONVERSION_DRAFT');
    expect(r.rows[0]).toEqual({ sno: 1, category: 'General', description: 'Incorrect Drawing File Name', count: 1, layer: '' });
    expect(r.rows.map(x => x.category)).toEqual(expect.arrayContaining(['General', 'Logical', 'Attribute']));
  });

  it('never reports zero errors for a file it cannot read', () => {
    const r = parseQcReport(Buffer.from('AutoCAD crashed before writing anything useful'));
    expect(r.parsed).toBe(false);
    expect(r.totalErrors).toBeNull();
    expect(r.problems.length).toBeGreaterThan(0);
  });

  it('flags a report whose rows do not add up to its total', () => {
    const text = readFileSync(TRIAL_01, 'latin1').replace(/Total Errors found(\s*)\|104/, 'Total Errors found$1|105');
    const r = parseQcReport(text);
    expect(r.parsed).toBe(false);
    expect(r.problems.join(' ')).toMatch(/add up to 104, but the report total is 105/);
  });

  it('accepts a zero-error report that has the header and a zero total', () => {
    const header = readFileSync(TRIAL_01, 'latin1').split(/\r?\n/).slice(0, 25).join('\r\n');
    const text = `${header}\r\n|     |   Total Errors found     |0           |              |\r\n`;
    const r = parseQcReport(text);
    expect(r.parsed).toBe(true);
    expect(r.totalErrors).toBe(0);
    expect(r.rows).toEqual([]);
  });

  it('keeps bytes outside ASCII without throwing (the tool writes ANSI)', () => {
    const r = parseQcReport(Buffer.concat([readFileSync(TRIAL_01), Buffer.from([0xe9, 0xff, 0x0d, 0x0a])]));
    expect(r.totalErrors).toBe(104);
  });
});
