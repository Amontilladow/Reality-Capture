import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { UNIT_USAGE_LEVEL_1, UNIT_USAGE_TYPES } from './unit-usage-types';

// The generated code-list manifest the official QC rules come from.
const CODELISTS = path.resolve(__dirname, '../../../adm-gis-prep/rules/drm_bdms_v4.1_codelists.yaml');

function yamlList(key: string, text: string): string[] {
  const lines = text.split('\n');
  const start = lines.findIndex((l) => l === `${key}:`);
  const indent = key.length - key.trimStart().length;
  const item = `${' '.repeat(indent)}- `;
  const out: string[] = [];
  for (const line of lines.slice(start + 1)) {
    if (!line.startsWith(item)) break;
    out.push(line.slice(item.length).replace(/^(['"])(.*)\1$/, '$2'));
  }
  return out;
}

describe('unit usage type lists', () => {
  it('has no duplicate values in either list', () => {
    expect(new Set(UNIT_USAGE_TYPES).size).toBe(UNIT_USAGE_TYPES.length);
    expect(new Set(UNIT_USAGE_LEVEL_1).size).toBe(UNIT_USAGE_LEVEL_1.length);
  });

  it('lists the seven UPC Level 1 land-use groups, spelled as the official code list spells them', () => {
    expect(UNIT_USAGE_LEVEL_1).toEqual([
      'Residential', 'Commercial', 'Industrial', 'Community Services', 'Open Space and Recreation', 'Inrastructure', 'Agricultural',
    ]);
  });

  it('keeps Level 1 groups out of the accepted UnitUsageType values', () => {
    for (const group of UNIT_USAGE_LEVEL_1) expect(UNIT_USAGE_TYPES).not.toContain(group);
    expect(UNIT_USAGE_TYPES).toContain('Household Living');
    expect(UNIT_USAGE_TYPES[0]).toBe('Household Living');
  });

  it('keeps the official spellings (typos included) so values match the QC checker exactly', () => {
    expect(UNIT_USAGE_TYPES).toEqual(expect.arrayContaining(['Employee Hosing', 'Abbatoir', "Contractor's Yard", 'Reservior']));
    expect(UNIT_USAGE_TYPES).not.toContain('Employee Housing');
  });

  it('matches the generated code-list manifest exactly', () => {
    const text = fs.readFileSync(CODELISTS, 'utf8');
    const level1 = yamlList('  level_1', text);
    const all = yamlList('unit_usage_type', text);
    expect(level1).toEqual([...UNIT_USAGE_LEVEL_1]);
    expect(all.filter((t) => !level1.includes(t))).toEqual([...UNIT_USAGE_TYPES]);
  });
});
