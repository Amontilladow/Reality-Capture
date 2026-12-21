import { ConflictException } from '@nestjs/common';
import {
  claimDrawingNumber, DuplicateDrawingNumberException, normalizeDrawingNumber, rethrowAsDuplicateDrawingNumber,
} from './drawing-number';

describe('normalizeDrawingNumber', () => {
  it.each([
    ['A-001', 'a-001'],
    ['  a-001  ', 'a-001'],
    ['A-001', normalizeDrawingNumber('a-001')],
    ['M19-XX-SD  05729', 'm19-xx-sd 05729'],
    ['A-001\t', 'a-001'],
  ])('%j -> %j', (raw, expected) => expect(normalizeDrawingNumber(raw)).toBe(expected));

  it('treats different numbers as different', () => {
    expect(normalizeDrawingNumber('A-001')).not.toBe(normalizeDrawingNumber('A-002'));
    expect(normalizeDrawingNumber('A-001')).not.toBe(normalizeDrawingNumber('A-0001'));
  });
});

describe('claimDrawingNumber', () => {
  function fakeSql(rows: unknown[]) {
    const calls: unknown[][] = [];
    const sql = ((...args: unknown[]) => { calls.push(args); return Promise.resolve(calls.length === 1 ? [] : rows); }) as never;
    return { sql, calls };
  }

  it('takes the advisory lock first, then passes when no other drawing holds the number', async () => {
    const { sql, calls } = fakeSql([]);
    await expect(claimDrawingNumber(sql, 'p1', ' A-001 ')).resolves.toBeUndefined();
    expect(calls).toHaveLength(2);
    expect(String((calls[0][0] as string[]).join(''))).toContain('pg_advisory_xact_lock');
    expect(calls[0][1]).toBe('p1|drawing-number|a-001');
  });

  it('rejects with a 409 naming the conflicting number and the existing drawing', async () => {
    const { sql } = fakeSql([{ id: 'd1', drawingNumber: 'A-001', drawingTitle: 'Ground floor plan' }]);
    const err = await claimDrawingNumber(sql, 'p1', 'a-001').catch((e) => e);
    expect(err).toBeInstanceOf(DuplicateDrawingNumberException);
    expect(err).toBeInstanceOf(ConflictException);
    expect(err.getStatus()).toBe(409);
    expect(err.getResponse()).toMatchObject({ code: 'DUPLICATE_DRAWING_NUMBER', drawingNumber: 'a-001', existingDrawingId: 'd1' });
    expect(err.message).toContain('A-001');
    expect(err.message).toContain('Ground floor plan');
  });
});

describe('rethrowAsDuplicateDrawingNumber', () => {
  it('maps the database unique violation to the same 409', () => {
    const dbErr = Object.assign(new Error('dup'), { code: '23505', constraint_name: 'site_drawings_project_number_unique' });
    expect(() => rethrowAsDuplicateDrawingNumber(dbErr, ' A-001 ')).toThrow(ConflictException);
  });
  it('leaves every other error untouched', () => {
    const other = Object.assign(new Error('boom'), { code: '23505', constraint_name: 'something_else' });
    expect(() => rethrowAsDuplicateDrawingNumber(other, 'A-001')).toThrow(other);
  });
});
