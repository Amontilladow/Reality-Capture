import { readFileSync } from 'fs';
import { join } from 'path';
import {
  DISCIPLINE_TAB_CODES, DOCUMENT_CATEGORIES, DOCUMENT_CATEGORY_RULES, contractorPartyFor, disciplineTabFor,
} from '@engineeringos/types';
import { documentLockKey, SITE_DRAWING_SCOPE, rethrowAsDuplicateDrawingNumber, claimDrawingNumber, DuplicateDocumentNumberException } from './drawing-number';

// Projects Documents Hub (migration 131): the TypeScript rules and the database rules must say the same thing.
const migration = readFileSync(join(__dirname, '../../database/migrations/131_projects_documents_hub.sql'), 'utf8');

describe('discipline tabs (existing drawings: CW -> Civil, ST -> Structural, nothing hidden)', () => {
  it.each([
    ['CW', null, 'CIVIL'], ['ST', null, 'STRUCTURAL'], [' st ', null, 'STRUCTURAL'], ['Architectural', null, 'ARCHITECTURAL'],
    ['MEP', null, 'MEP'], ['ID', null, 'ID'], ['Interior  Design', null, 'ID'], ['XQ', null, 'OTHER'], [null, null, 'OTHER'],
    [null, 'P0059-K00555-M4C-XXXX-XX-SD-CW-000004', 'CIVIL'], [null, 'P0059-K00555-M4C-RV06-00-SD-ST-000001', 'STRUCTURAL'],
    ['ST', 'X-SD-CW-1', 'STRUCTURAL'], // a stored discipline wins over the number, as on the register today
    [null, 'A-101', 'OTHER'],
  ])('%j / %j -> %s', (discipline, number, tab) => expect(disciplineTabFor(discipline, number)).toBe(tab));

  it('every code in the TypeScript map is in the database function, under the same tab', () => {
    for (const [tab, codes] of Object.entries(DISCIPLINE_TAB_CODES)) {
      const line = migration.split('\n').find((l) => l.includes(`THEN '${tab}'`) || false);
      const block = migration.slice(0, migration.indexOf(`THEN '${tab}'`));
      const lastWhen = block.slice(block.lastIndexOf('WHEN code IN'));
      for (const code of codes) expect(lastWhen).toContain(`'${code}'`);
      expect(line ?? lastWhen).toBeDefined();
    }
  });
});

describe('category rules', () => {
  it('match the approved tab layout', () => {
    expect(DOCUMENT_CATEGORIES).toHaveLength(6);
    expect(DOCUMENT_CATEGORY_RULES.SITE_DRAWING.disciplines).toEqual(['CIVIL', 'STRUCTURAL', 'ARCHITECTURAL', 'MEP', 'ID']);
    expect(DOCUMENT_CATEGORY_RULES.MAIN_CONTRACTOR_MATERIAL.disciplines).toEqual(['CIVIL', 'MEP']);
    expect(DOCUMENT_CATEGORY_RULES.SUBCONTRACTOR_MATERIAL.disciplines).toEqual(['CIVIL', 'MEP']);
    expect(DOCUMENT_CATEGORY_RULES.MAIN_CONTRACTOR_CALCULATION.disciplines).toEqual(['STRUCTURAL', 'MEP']);
    expect(DOCUMENT_CATEGORY_RULES.SUBCONTRACTOR_CALCULATION.disciplines).toEqual(['STRUCTURAL', 'MEP']);
    expect(DOCUMENT_CATEGORY_RULES.METHOD_STATEMENT.disciplines).toEqual(['CIVIL', 'MEP']);
  });
  it('contractor and party type follow the category', () => {
    expect(contractorPartyFor('SITE_DRAWING')).toBeNull();
    expect(contractorPartyFor('MAIN_CONTRACTOR_MATERIAL')).toBe('main_contractor');
    expect(contractorPartyFor('SUBCONTRACTOR_CALCULATION')).toBe('subcontractor');
    expect(contractorPartyFor('METHOD_STATEMENT', 'subcontractor')).toBe('subcontractor');
    expect(contractorPartyFor('METHOD_STATEMENT')).toBeNull();
    for (const c of DOCUMENT_CATEGORIES) {
      expect(DOCUMENT_CATEGORY_RULES[c].requiresContractor).toBe(c !== 'SITE_DRAWING');
      expect(migration).toContain(`'${c}'`);
    }
  });
});

describe('identity scope and locks', () => {
  it('Site Drawings keep the lock key of migration 114 (same key as the database trigger)', () => {
    expect(documentLockKey('p1', 'a-001', SITE_DRAWING_SCOPE)).toBe('p1|drawing-number|a-001');
    expect(migration).toContain("NEW.project_id::text || '|drawing-number|' || num_key");
  });
  it('other categories lock on category + contractor + number (same key as the database trigger)', () => {
    expect(documentLockKey('p1', 'mat-001', { documentCategory: 'SUBCONTRACTOR_MATERIAL', contractorId: 'c1' }))
      .toBe('p1|document-number|SUBCONTRACTOR_MATERIAL|c1|mat-001');
    expect(migration).toContain("NEW.project_id::text || '|document-number|' || NEW.document_category || '|' || coalesce(NEW.contractor_id::text, '') || '|' || num_key");
  });
  it('a claim within a contractor scope is a document-number conflict, not a drawing-number one', async () => {
    const calls: unknown[][] = [];
    const sql = ((...args: unknown[]) => { calls.push(args); return Promise.resolve(calls.length === 1 ? [] : [{ id: 'd1', drawingNumber: 'MAT-001', drawingTitle: 'Tiles' }]); }) as never;
    const err = await claimDrawingNumber(sql, 'p1', 'mat-001', undefined, { documentCategory: 'SUBCONTRACTOR_MATERIAL', contractorId: 'c1' }).catch((e) => e);
    expect(err).toBeInstanceOf(DuplicateDocumentNumberException);
    expect(err.getResponse()).toMatchObject({ code: 'DUPLICATE_DOCUMENT_NUMBER', existingDrawingId: 'd1' });
    expect(calls[0][1]).toBe('p1|document-number|SUBCONTRACTOR_MATERIAL|c1|mat-001');
  });
  it('the database identity violation maps to a clear 409', () => {
    const dbErr = Object.assign(new Error('dup'), { code: '23505', constraint_name: 'site_documents_identity_unique' });
    expect(() => rethrowAsDuplicateDrawingNumber(dbErr, ' MAT-001 ')).toThrow(/already exists for this contractor/);
  });
});
