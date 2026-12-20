import JSZip from 'jszip';
import { GisPrepProcessor } from './gis-prep.processor';
import type { CadJobsService } from '../cad-agents/cad-jobs.service';
import type { DatabaseService } from '../../database/database.service';
import type { StorageService } from '../storage/storage.service';
import type { ConfigService } from '@nestjs/config';

// GIS preparation completed -> CAD job created. The hand-off is optional and best-effort: the existing GIS
// workflow must behave exactly as before when the CAD step is off, missing, or failing.
const jobRow = { id: 'job-1', sourceFilename: 'A-F1.dxf', sourceStorageKey: 'co/gis-prep/p/x.dxf', settings: { profile: 'bdms_building' } };
const report = { source: { sha256_before: 'abc' }, status: { counts: { ERROR: 0, WARNING: 0, INFO: 0, unresolved_layers: 0, open_fix_proposals: 0 } } };

function make(enabled: string | undefined, cad?: Partial<CadJobsService>, toolStatus = 'Ready for review') {
  const statements: string[] = [];
  const sql = ((strings: TemplateStringsArray) => {
    const text = strings.join('?');
    statements.push(text);
    return Promise.resolve(text.includes('RETURNING') ? [jobRow] : []);
  }) as unknown as Record<string, unknown>;
  sql.json = (v: unknown) => v;
  const db = { withTenant: jest.fn((_c: string, cb: (s: unknown) => unknown) => cb(sql)) } as unknown as DatabaseService;
  const storage = { download: jest.fn().mockResolvedValue(Buffer.from('dxf')), upload: jest.fn() } as unknown as StorageService;
  const config = { get: jest.fn((k: string) => (k === 'CAD_AGENT_ENABLED' ? enabled : k === 'app.gisPrepServiceUrl' ? 'http://gis' : 's')) } as unknown as ConfigService;
  const processor = new GisPrepProcessor(db, storage, config, cad as CadJobsService | undefined);
  return { processor, statements, toolStatus };
}

async function mockService(toolStatus: string) {
  const zip = new JSZip();
  zip.file('qc_report.json', JSON.stringify(report));
  zip.file('output/A-F1.dxf', '0\nEOF\n');
  const body = await zip.generateAsync({ type: 'nodebuffer' });
  // A fresh Response per call: a response body can only be read once.
  global.fetch = jest.fn().mockImplementation(async () => new Response(body, {
    status: 200, headers: { 'x-m4adm-status': toolStatus },
  })) as never;
}

describe('GIS preparation -> CAD job hand-off', () => {
  const realFetch = global.fetch;
  afterEach(() => { global.fetch = realFetch; });

  it('queues CAD jobs when CAD_AGENT_ENABLED=true and the run is ready for review', async () => {
    await mockService('Ready for review');
    const createForGisJob = jest.fn().mockResolvedValue([{ id: 'cad-1' }]);
    const { processor } = make('true', { createForGisJob });
    await processor.handle({ data: { jobId: 'job-1', companyId: 'co', projectId: 'p' } } as never);
    expect(createForGisJob).toHaveBeenCalledWith('co', 'p', 'job-1', null);
  });

  it('does nothing when the flag is off or the CAD module is absent (existing behaviour unchanged)', async () => {
    await mockService('Ready for review');
    const createForGisJob = jest.fn();
    await make(undefined, { createForGisJob }).processor.handle({ data: { jobId: 'job-1', companyId: 'co', projectId: 'p' } } as never);
    await make('true', undefined).processor.handle({ data: { jobId: 'job-1', companyId: 'co', projectId: 'p' } } as never);
    expect(createForGisJob).not.toHaveBeenCalled();
  });

  it('does not send a blocked run automatically', async () => {
    await mockService('Blocked by errors');
    const createForGisJob = jest.fn();
    await make('true', { createForGisJob }).processor.handle({ data: { jobId: 'job-1', companyId: 'co', projectId: 'p' } } as never);
    expect(createForGisJob).not.toHaveBeenCalled();
  });

  it('a CAD hand-off failure never fails the finished GIS job', async () => {
    await mockService('Ready for review');
    const createForGisJob = jest.fn().mockRejectedValue(new Error('relation "cad_jobs" does not exist'));
    const { processor, statements } = make('true', { createForGisJob });
    await expect(processor.handle({ data: { jobId: 'job-1', companyId: 'co', projectId: 'p' } } as never)).resolves.toBeUndefined();
    expect(statements.some(t => t.includes("status = 'FAILED'"))).toBe(false);
  });
});
