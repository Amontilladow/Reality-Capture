import { describe, it, expect } from 'vitest';
import { keepModelSpaceOnly } from './dxfModelSpace';

const dxf = (ents: string[]) => ['0', 'SECTION', '2', 'ENTITIES', ...ents, '0', 'ENDSEC', '0', 'EOF'].join('\n');
const line = (h: string, paper = false) => ['0', 'LINE', '5', h, ...(paper ? ['67', '1'] : []), '8', '0'];

describe('keepModelSpaceOnly', () => {
  it('drops paper-space entities when model space has content', () => {
    const out = keepModelSpaceOnly(dxf([...line('A'), ...line('B', true), ...line('C')]));
    expect(out).toContain('\nA\n');
    expect(out).toContain('\nC\n');
    expect(out).not.toContain('\nB\n');
    expect(out.endsWith('ENDSEC\n0\nEOF')).toBe(true);
  });

  it('keeps a paper-space-only drawing unchanged', () => {
    const src = dxf([...line('A', true), ...line('B', true)]);
    expect(keepModelSpaceOnly(src)).toBe(src);
  });

  it('drops the attributes and SEQEND of a dropped paper-space INSERT', () => {
    const out = keepModelSpaceOnly(dxf([
      ...line('M'),
      '0', 'INSERT', '5', 'I1', '67', '1', '66', '1', '0', 'ATTRIB', '5', 'AT1', '0', 'SEQEND', '5', 'SQ1',
      '0', 'INSERT', '5', 'I2', '66', '1', '0', 'ATTRIB', '5', 'AT2', '0', 'SEQEND', '5', 'SQ2',
    ]));
    expect(out).not.toMatch(/\n(I1|AT1|SQ1)\n/);
    expect(out).toMatch(/\nI2\n[\s\S]*\nAT2\n[\s\S]*\nSQ2\n/);
  });

  it('returns input without an ENTITIES section untouched', () => {
    expect(keepModelSpaceOnly('0\nEOF')).toBe('0\nEOF');
  });
});
