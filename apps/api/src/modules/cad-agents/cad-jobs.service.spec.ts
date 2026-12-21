import { readFileSync } from 'fs';
import { join } from 'path';
import { BadRequestException, ConflictException, UnprocessableEntityException } from '@nestjs/common';
import JSZip from 'jszip';
import { CadJobsService, outputPrefix, preparedDrawings, sanitiseDetail, type CadJobRow } from './cad-jobs.service';
import { sha256Hex } from './cad-tokens';
import type { CadAgentsService } from './cad-agents.service';
import type { DatabaseService } from '../../database/database.service';
import type { StorageService } from '../storage/storage.service';

const ERR = readFileSync(join(__dirname, '../../../../adm-gis-prep/fixtures/adm_qc_trial/CONVERSION_DRAFT.err'));
const agent = { agentId: 'agent-1', companyId: 'co-1', name: 'WS-01' };
const LEASE = '11111111-1111-4111-8111-111111111111';

function jobRow(over: Partial<CadJobRow> = {}): CadJobRow {
  return {
    id: 'job-1', companyId: 'co-1', projectId: 'proj-1', gisPrepJobId: 'gis-1', sourceOutputPath: 'output/X-F1.dxf',
    sourceFilename: 'X-F1.dxf', sourceStorageKey: 'co-1/gis-prep/proj-1/gis-1/output/X-F1.dxf', sourceSha256: 'a'.repeat(64),
    status: 'UPLOADING', priority: 0, attempt: 1, maxAttempts: 3, timeoutSeconds: 1800, nextAttemptAt: null, agentId: 'agent-1',
    leaseToken: LEASE, leaseExpiresAt: new Date(), claimedAt: new Date(), startedAt: new Date(), finishedAt: null, outputs: [],
    packageStorageKey: null, dwgVersion: null, autocadVersion: null, qcToolSha256: null, qcErrorCount: null, qcWarningCount: null,
    qcRows: null, qcReportParsed: null, execution: null, errorMessage: null, createdBy: 'user-1', createdAt: new Date(), updatedAt: new Date(),
    ...over,
  };
}

/** A fake postgres client that answers by matching the SQL text, so nested fragments cannot shift answers. */
function fakeDb(answer: (text: string, values: unknown[]) => unknown[]) {
  const statements: { text: string; values: unknown[] }[] = [];
  const sql = ((strings: TemplateStringsArray | string[], ...values: unknown[]) => {
    const text = Array.isArray(strings) ? (strings as string[]).join('?') : String(strings);
    statements.push({ text, values });
    const result = Promise.resolve(answer(text, values));
    return Object.assign(result, { __fragment: text });
  }) as unknown as Record<string, unknown> & ((...a: unknown[]) => Promise<unknown[]>);
  sql.json = (v: unknown) => v;
  const db = {
    withTenant: jest.fn((_c: string, cb: (s: unknown) => unknown) => cb(sql)),
    withSystemBypass: jest.fn((cb: (s: unknown) => unknown) => cb(sql)),
  } as unknown as DatabaseService;
  return { db, statements };
}

function makeService(answer: (text: string, values: unknown[]) => unknown[], files: Record<string, Buffer> = {}) {
  const { db, statements } = fakeDb(answer);
  const uploads: Record<string, Buffer> = {};
  const storage = {
    getObjectSize: jest.fn(async (k: string) => (files[k] ? files[k].length : null)),
    download: jest.fn(async (k: string) => { if (!files[k]) throw new Error(`no ${k}`); return files[k]; }),
    upload: jest.fn(async (k: string, b: Buffer) => { uploads[k] = b; }),
    getReadUrl: jest.fn(async (k: string) => `https://r2/get/${k}`),
    getDownloadUrl: jest.fn(async (k: string) => `https://r2/dl/${k}`),
    getUploadUrl: jest.fn(async (k: string) => ({ uploadUrl: `https://r2/put/${k}`, storageKey: k })),
  } as unknown as StorageService;
  const agents = { approvedQcTool: null, directives: () => ({ policy: { preferIdleGraceSeconds: 120 } }) } as unknown as CadAgentsService;
  return { svc: new CadJobsService(db, storage, agents), statements, uploads, storage };
}

/** Uploaded results for job-1 attempt 1, as the agent would declare them. */
function results(dwgHeader = 'AC1032', err: Buffer = ERR) {
  const prefix = outputPrefix(jobRow());
  const body: Record<string, Buffer> = {
    'X-F1.dwg': Buffer.concat([Buffer.from(dwgHeader, 'latin1'), Buffer.alloc(200, 7)]),
    'X-F1.err': err,
    'console-convert.log': Buffer.from('Command: _.SAVEAS\r\nRegenerating model.\r\n'),
    'metadata.json': Buffer.from('{"agentVersion":"0.1.0"}'),
  };
  const kinds: Record<string, string> = { 'X-F1.dwg': 'dwg', 'X-F1.err': 'err', 'console-convert.log': 'log', 'metadata.json': 'metadata' };
  const files: Record<string, Buffer> = {};
  const outputs = Object.entries(body).map(([name, b]) => {
    files[`${prefix}/${name}`] = b;
    return { kind: kinds[name] as 'dwg' | 'err' | 'log' | 'metadata', name, storageKey: `${prefix}/${name}`, sha256: sha256Hex(b), sizeBytes: b.length };
  });
  return { files, outputs, prefix };
}

describe('CadJobsService', () => {
  describe('completion is accepted only after the results are verified in storage', () => {
    function completing(row = jobRow(), files: Record<string, Buffer> = results().files) {
      return makeService((text) => {
        if (text.startsWith('SELECT * FROM cad_jobs WHERE id')) return [row];
        if (text.includes('UPDATE cad_jobs SET status')) return [{ ...row, status: 'REVIEW_REQUIRED' }];
        return [];
      }, files);
    }

    it('stores the original .err byte for byte, reads 104 errors and asks for engineering review', async () => {
      const { files, outputs, prefix } = results();
      const { svc, statements, uploads } = completing(jobRow(), files);
      await svc.complete(agent, 'job-1', { leaseToken: LEASE, outputs, autocadVersion: '2025', qcToolSha256: 'b'.repeat(64) });

      const update = statements.find(s => s.text.includes('UPDATE cad_jobs SET status'))!;
      expect(update.values[0]).toBe('REVIEW_REQUIRED');
      expect(update.values).toContain(104);                // qc_error_count
      expect(update.values).toContain('AC1032');           // dwg header read from storage
      const zip = await JSZip.loadAsync(uploads[`${prefix}/package.zip`]);
      expect(Buffer.compare(await zip.file('X-F1.err')!.async('nodebuffer'), ERR)).toBe(0);
      const manifest = JSON.parse(await zip.file('MANIFEST.json')!.async('string'));
      expect(manifest.officialQc.errors).toBe(104);
      expect(manifest.files.find((f: { kind: string }) => f.kind === 'err').sha256).toBe(sha256Hex(ERR));
      const event = statements.find(s => s.text.includes('INSERT INTO cad_job_events'))!;
      expect(event.values).toContain('REVIEW_REQUIRED');
    });

    it('marks a zero-error official report as QC Completed', async () => {
      const header = ERR.toString('latin1').split(/\r?\n/).slice(0, 25).join('\r\n');
      const zero = Buffer.from(`${header}\r\n|     |   Total Errors found     |0           |              |\r\n`, 'latin1');
      const { files, outputs } = results('AC1032', zero);
      const { svc, statements } = completing(jobRow(), files);
      await svc.complete(agent, 'job-1', { leaseToken: LEASE, outputs });
      expect(statements.find(s => s.text.includes('UPDATE cad_jobs SET status'))!.values[0]).toBe('COMPLETED');
    });

    it('refuses a DWG that is not AutoCAD 2018 format (AC1032)', async () => {
      const { files, outputs } = results('AC1027');
      const { svc } = completing(jobRow(), files);
      await expect(svc.complete(agent, 'job-1', { leaseToken: LEASE, outputs })).rejects.toThrow(/not AC1032/);
    });

    it('refuses a file whose SHA-256 does not match what the agent declared', async () => {
      const { files, outputs } = results();
      outputs[1] = { ...outputs[1], sha256: 'f'.repeat(64) };
      const { svc } = completing(jobRow(), files);
      await expect(svc.complete(agent, 'job-1', { leaseToken: LEASE, outputs })).rejects.toBeInstanceOf(UnprocessableEntityException);
    });

    it('refuses files uploaded anywhere other than the key issued for this job and attempt', async () => {
      const { files, outputs } = results();
      const { svc } = completing(jobRow({ attempt: 2 }), files);   // keys were issued for attempt 1
      await expect(svc.complete(agent, 'job-1', { leaseToken: LEASE, outputs })).rejects.toThrow(/location issued/);
    });

    it('needs the DWG, the .err, the metadata and a log', async () => {
      const { files, outputs } = results();
      const { svc } = completing(jobRow(), files);
      await expect(svc.complete(agent, 'job-1', { leaseToken: LEASE, outputs: outputs.filter(o => o.kind !== 'err') }))
        .rejects.toThrow(/exactly one DWG, one .err/);
    });

    it('answers 409 when the lease was lost (job swept or claimed by another workstation)', async () => {
      const { files, outputs } = results();
      const { svc } = completing(jobRow({ leaseToken: '22222222-2222-4222-8222-222222222222' }), files);
      await expect(svc.complete(agent, 'job-1', { leaseToken: LEASE, outputs })).rejects.toBeInstanceOf(ConflictException);
    });

    it('is idempotent: repeating a completion after a dropped response returns the stored result', async () => {
      const { files, outputs } = results();
      const done = jobRow({ status: 'REVIEW_REQUIRED', leaseToken: null, outputs: outputs.map(o => ({ ...o })) });
      const { svc, statements } = completing(done, files);
      const job = await svc.complete(agent, 'job-1', { leaseToken: LEASE, outputs });
      expect(job.status).toBe('REVIEW_REQUIRED');
      expect(statements.some(s => s.text.includes('UPDATE'))).toBe(false);
    });
  });

  describe('failure handling', () => {
    function failing(row: CadJobRow) {
      return makeService((text) => (text.includes('FOR UPDATE') ? [row] : []));
    }

    it('a retryable failure goes back to WAITING with backoff while attempts remain', async () => {
      const { svc, statements } = failing(jobRow({ attempt: 1 }));
      const r = await svc.fail(agent, 'job-1', { leaseToken: LEASE, reason: 'AUTOCAD_CRASHED', message: 'accoreconsole exited -1073741819', retryable: true });
      expect(r).toEqual({ status: 'WAITING', willRetry: true });
      expect(statements.some(s => s.text.includes('make_interval'))).toBe(true);
    });

    it('the last attempt, or a non-retryable failure, fails the job and keeps it visible', async () => {
      expect(await failing(jobRow({ attempt: 3 })).svc.fail(agent, 'job-1', { leaseToken: LEASE, reason: 'QC_FAILED', message: 'x', retryable: true }))
        .toEqual({ status: 'FAILED', willRetry: false });
      expect(await failing(jobRow({ attempt: 1 })).svc.fail(agent, 'job-1', { leaseToken: LEASE, reason: 'INPUT_HASH_MISMATCH', message: 'x', retryable: false }))
        .toEqual({ status: 'FAILED', willRetry: false });
    });

    it('a workstation that was not ready does not use up one of the drawing\'s attempts', async () => {
      const { svc, statements } = failing(jobRow({ attempt: 3 }));
      const r = await svc.fail(agent, 'job-1', { leaseToken: LEASE, reason: 'AGENT_NOT_READY', message: 'QC tool missing', retryable: true });
      expect(r.willRetry).toBe(true);
      const update = statements.find(s => s.text.includes('UPDATE cad_jobs SET status'))!;
      expect(update.values[1]).toBe(2);   // attempt given back
    });

    it('refuses a failure report from a workstation that no longer holds the job', async () => {
      const { svc } = makeService(() => []);
      await expect(svc.fail(agent, 'job-1', { leaseToken: LEASE, reason: 'OTHER', message: 'x', retryable: true })).rejects.toBeInstanceOf(ConflictException);
    });
  });

  describe('lease protocol', () => {
    it('maps a lost lease from the database to 409 CAD_LEASE_LOST so the agent stops', async () => {
      const { db } = fakeDb(() => { throw new Error('CAD_LEASE_LOST'); });
      const svc = new CadJobsService(db, {} as StorageService, {} as CadAgentsService);
      await expect(svc.progress(agent, 'job-1', { leaseToken: LEASE, status: 'RUNNING_QC' })).rejects.toMatchObject({
        response: { code: 'CAD_LEASE_LOST' },
      });
    });

    it('issues upload URLs only under this job and attempt, and rejects path tricks', async () => {
      const { svc } = makeService((text) => (text.includes('cad_transition') ? [jobRow()] : []));
      const r = await svc.uploadUrls(agent, 'job-1', LEASE, ['X-F1.dwg', 'X-F1.err']);
      expect(r.files.map(f => f.storageKey)).toEqual(['co-1/cad-jobs/proj-1/job-1/a1/X-F1.dwg', 'co-1/cad-jobs/proj-1/job-1/a1/X-F1.err']);
      await expect(svc.uploadUrls(agent, 'job-1', LEASE, ['../../other/x.dwg'])).rejects.toBeInstanceOf(BadRequestException);
    });

    it('claim hands nothing to a workstation without Core Console or with an unapproved QC tool', async () => {
      const noConsole = makeService((t) => (t.includes('FROM cad_agents') ? [{ accoreconsoleFound: false, policy: {} }] : [jobRow()]));
      expect(await noConsole.svc.claim(agent, true)).toBeNull();
      const { db } = fakeDb((t) => (t.includes('FROM cad_agents') ? [{ accoreconsoleFound: true, qcToolSha256: 'c'.repeat(64), policy: {} }] : [jobRow()]));
      const strict = new CadJobsService(db, {} as StorageService, { approvedQcTool: 'd'.repeat(64), directives: () => ({ policy: {} }) } as unknown as CadAgentsService);
      expect(await strict.claim(agent, true)).toBeNull();
    });

    it('claim returns a short-lived input URL, the input hash and the timings', async () => {
      const { svc } = makeService((t) => (t.includes('FROM cad_agents') ? [{ accoreconsoleFound: true, qcToolSha256: null, policy: {} }]
        : t.includes('cad_claim_job') ? [jobRow({ status: 'CLAIMED' })] : []));
      const c = await svc.claim(agent, false);
      expect(c).toMatchObject({ jobId: 'job-1', leaseToken: LEASE, sourceSha256: 'a'.repeat(64), dwgFormat: 'AC1032', leaseSeconds: 120 });
      expect(c!.inputUrl).toContain('co-1/gis-prep/proj-1/gis-1/output/X-F1.dxf');
    });
  });

  describe('creation from a GIS preparation run', () => {
    it('queues one job per prepared DXF only, with its SHA-256, and skips outputs that already have a live job', async () => {
      const outputs = [
        { path: 'output/A-F1.dxf', storageKey: 'k/A-F1.dxf', sizeBytes: 3 },
        { path: 'output/A-F2.dxf', storageKey: 'k/A-F2.dxf', sizeBytes: 3 },
        { path: 'qc_report.json', storageKey: 'k/qc.json', sizeBytes: 3 },
      ];
      let inserts = 0;
      const { svc, statements } = makeService((text) => {
        if (text.includes('FROM gis_prep_jobs')) return [{ id: 'gis-1', status: 'READY_FOR_REVIEW', outputs }];
        if (text.includes('INSERT INTO cad_jobs')) return ++inserts === 1 ? [jobRow({ status: 'WAITING', sourceOutputPath: 'output/A-F1.dxf' })] : [];
        return [];
      }, { 'k/A-F1.dxf': Buffer.from('one'), 'k/A-F2.dxf': Buffer.from('two') });
      const created = await svc.createForGisJob('co-1', 'proj-1', 'gis-1', 'user-1');
      expect(created).toHaveLength(1);                                   // the second output already had a live job
      const ins = statements.filter(s => s.text.includes('INSERT INTO cad_jobs'));
      expect(ins).toHaveLength(2);
      expect(ins[0].values).toContain(sha256Hex('one'));
      expect(ins[0].text).toContain('ON CONFLICT');
    });

    it('does not start while GIS preparation is still running, or when there is no prepared DXF', async () => {
      const running = makeService(() => [{ id: 'g', status: 'RUNNING', outputs: [] }]);
      await expect(running.svc.createForGisJob('co-1', 'p', 'g', null)).rejects.toThrow(/still running/);
      const none = makeService(() => [{ id: 'g', status: 'BLOCKED', outputs: [{ path: 'qc_report.html', storageKey: 'k', sizeBytes: 1 }] }]);
      await expect(none.svc.createForGisJob('co-1', 'p', 'g', null)).rejects.toThrow(/no prepared DXF/);
    });
  });

  it('helpers: prepared drawings and operational detail', () => {
    expect(preparedDrawings([{ path: 'output/a.DXF' }, { path: 'output/sub/b.dxf' }, { path: 'work/c.dxf' }])).toEqual([{ path: 'output/a.DXF' }]);
    expect(sanitiseDetail({ exitCode: 0, step: 'saveas', 'bad key': 1, nested: { a: 1 }, long: 'x'.repeat(400) }))
      .toEqual({ exitCode: 0, step: 'saveas', long: 'x'.repeat(300) });
  });
});
