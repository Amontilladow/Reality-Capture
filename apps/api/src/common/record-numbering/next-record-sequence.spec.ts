import { makeFakeDb } from '../../test-utils/fake-db';
import { nextRecordSequence, recordNumberLockKey, type RecordNumberScope } from './next-record-sequence';

const C = 'company-1';
const P = 'project-1';

async function allocate(scope: RecordNumberScope, lastSeq: unknown) {
  const { db, calls } = makeFakeDb([{ match: /AS last_seq/, result: [{ lastSeq }] }]);
  const next = await db.withTenant(C, (sql: never) => nextRecordSequence(sql, scope));
  return { next, calls };
}

describe('nextRecordSequence', () => {
  it('takes the scope lock first, then reads the highest stored sequence, in the same transaction', async () => {
    const scope: RecordNumberScope = { kind: 'submittal', companyId: C, projectId: P };
    const { next, calls } = await allocate(scope, '3');
    expect(next).toBe(4);
    expect(calls).toHaveLength(2);
    expect(calls[0].text).toMatch(/pg_advisory_xact_lock\(hashtextextended\(\?, 0\)\)/);
    expect(calls[0].values).toEqual([recordNumberLockKey(scope)]);
    expect(calls[1].text).toMatch(/MAX\(substring\(submittal_number FROM '\[0-9\]\+\$'\)::numeric\)/);
    expect(calls[1].text).toMatch(/FROM submittals WHERE project_id = \?/);
    expect(calls.every((c) => c.scope === 'tenant')).toBe(true);
  });

  it('after a hard delete (0001, 0003 left) the next number is 0004, never a re-issued 0003', async () => {
    // COUNT(*) + 1 would have answered 3 here; MAX(sequence) + 1 answers 4.
    const { next } = await allocate({ kind: 'snag', companyId: C, projectId: P }, '3');
    expect(next).toBe(4);
  });

  it('starts at 1 in an empty scope', async () => {
    expect((await allocate({ kind: 'transmittal', companyId: C, projectId: P }, '0')).next).toBe(1);
    expect((await allocate({ kind: 'transmittal', companyId: C, projectId: P }, null)).next).toBe(1);
  });

  it('keeps each service\'s scope filters', async () => {
    const issue = await allocate({ kind: 'issue', companyId: C, projectId: P, discipline: 'MEP' }, '9');
    expect(issue.next).toBe(10);
    expect(issue.calls[1].text).toMatch(/FROM issues WHERE project_id = \? AND discipline = \? AND company_id = \?/);
    expect(issue.calls[1].values).toEqual([P, 'MEP', C]);

    const rfi = await allocate({ kind: 'rfi', companyId: C, projectId: P, discipline: 'structural' }, '185');
    expect(rfi.next).toBe(186);
    expect(rfi.calls[1].text).toMatch(/substring\(rfi_number FROM .* FROM rfis WHERE project_id = \? AND discipline = \?/);
    expect(rfi.calls[1].values).toEqual([P, 'structural']);

    const qaqc = await allocate({ kind: 'qaqc', companyId: C, projectId: P, recordType: 'ncr' }, '2');
    expect(qaqc.calls[1].text).toMatch(/FROM qaqc_records WHERE project_id = \? AND record_type = \?/);
    expect(qaqc.calls[1].values).toEqual([P, 'ncr']);

    const insp = await allocate({ kind: 'qa_inspection', companyId: C, projectId: P }, '1');
    expect(insp.calls[1].text).toMatch(/substring\(inspection_number .* FROM qa_inspections WHERE project_id = \?/);
  });

  it('locks per scope: different projects, record types and disciplines never share a lock key', () => {
    const keys = new Set([
      recordNumberLockKey({ kind: 'qaqc', companyId: C, projectId: P, recordType: 'ncr' }),
      recordNumberLockKey({ kind: 'qaqc', companyId: C, projectId: P, recordType: 'sor' }),
      recordNumberLockKey({ kind: 'qaqc', companyId: C, projectId: 'project-2', recordType: 'ncr' }),
      recordNumberLockKey({ kind: 'rfi', companyId: C, projectId: P, discipline: 'structural' }),
      recordNumberLockKey({ kind: 'rfi', companyId: C, projectId: P, discipline: 'mep' }),
      recordNumberLockKey({ kind: 'submittal', companyId: C, projectId: P }),
      recordNumberLockKey({ kind: 'transmittal', companyId: C, projectId: P }),
    ]);
    expect(keys.size).toBe(7);
  });
});
