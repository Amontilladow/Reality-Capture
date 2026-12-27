import { NotFoundException } from '@nestjs/common';
import { TransmittalsService } from './transmittals.service';
import type { DatabaseService } from '../../database/database.service';

describe('TransmittalsService', () => {
  type Call = { text: string; values: unknown[] };

  function build(replies: unknown[]) {
    const calls: Call[] = [];
    const queue = [...replies];
    const sql = (strings: TemplateStringsArray, ...values: unknown[]) => {
      calls.push({ text: strings.join('?'), values });
      return Promise.resolve(queue.shift() ?? []);
    };
    const db = {
      withTenant: jest.fn((_c: string, fn: (s: unknown) => unknown) => fn(sql)),
      paginate: jest.fn((rows: unknown[], page: number, perPage: number) => ({ rows, page, perPage })),
    } as unknown as DatabaseService;
    return { svc: new TransmittalsService(db), calls, db };
  }

  it('numbers a new transmittal from the project code, as a draft for review by default', async () => {
    // project code, sequence lock, highest stored sequence, INSERT: all in one transaction.
    const { svc, calls, db } = build([[{ code: 'ybv' }], [], [{ lastSeq: '6' }], [{ id: 't7' }]]);
    await svc.create('c', 'p', 'u', { subject: 'Shop drawings', recipientName: 'PMC', items: [] } as never);
    expect(db.withTenant).toHaveBeenCalledTimes(1);
    expect(calls[1].text).toContain('pg_advisory_xact_lock');
    expect(calls[2].text).toContain('MAX(substring(transmittal_number');
    const insert = calls[3];
    expect(insert.values).toContain('YBV-TRN-0007');
    expect(insert.values).toContain('for_review');
    expect(insert.text).toContain("'draft'");
  });

  it('falls back to PRJ when the project has no code', async () => {
    const { svc, calls } = build([[], [], [{ lastSeq: 0 }], [{}]]);
    await svc.create('c', 'p', 'u', { subject: 's', recipientName: 'r', items: [] } as never);
    expect(calls[3].values).toContain('PRJ-TRN-0001');
  });

  it('caps a page at 100 rows', async () => {
    const { svc, calls, db } = build([[]]);
    await svc.findAll('c', 'p', { page: 3, perPage: 500 });
    expect(calls[0].values).toEqual(expect.arrayContaining([100, 200]));
    expect(db.paginate).toHaveBeenCalledWith([], 3, 100);
  });

  describe('sent date', () => {
    const sentFlag = (call: Call) => call.values[call.values.length - 4];

    it('is set the first time a draft is sent', async () => {
      const { svc, calls } = build([[{ id: 't', status: 'draft', sentDate: null }], [{ id: 't' }]]);
      await svc.update('c', 'p', 't', { status: 'sent' } as never);
      expect(calls[1].text).toContain('sent_date         = CASE WHEN');
      expect(sentFlag(calls[1])).toBe(true);
    });

    it('is not moved by a re-send or by acknowledging', async () => {
      for (const [existing, status] of [[{ status: 'sent', sentDate: '2026-12-01' }, 'sent'], [{ status: 'draft', sentDate: null }, 'acknowledged']] as const) {
        const { svc, calls } = build([[{ id: 't', ...existing }], [{ id: 't' }]]);
        await svc.update('c', 'p', 't', { status } as never);
        expect(sentFlag(calls[1])).toBe(false);
      }
    });
  });

  it('updating or deleting a transmittal that is not in the project is a not-found', async () => {
    const missing = build([[]]);
    await expect(missing.svc.update('c', 'p', 't', {} as never)).rejects.toBeInstanceOf(NotFoundException);
    const gone = build([Object.assign([], { count: 0 })]);
    await expect(gone.svc.delete('c', 'p', 't')).rejects.toBeInstanceOf(NotFoundException);
  });

  it('bulk delete reports how many were deleted and how many were not', async () => {
    const { svc } = build([Object.assign([], { count: 2 })]);
    await expect(svc.bulkDelete('c', 'p', ['a', 'b', 'c'])).resolves.toEqual({ deleted: 2, failed: 1 });
  });
});
