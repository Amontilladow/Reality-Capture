import { CadAgentApiController } from './cad-agent-api.controller';
import type { CadAgentsService } from './cad-agents.service';
import type { CadJobsService } from './cad-jobs.service';
import { CadAgentAuthGuard, type CadAgentContext } from './cad-agent-auth.guard';
import { IS_PUBLIC_KEY } from '../../common/decorators/public.decorator';

// Same inlined metadata key as auth.controller.spec.ts.
const THROTTLER_LIMIT = 'THROTTLER:LIMIT';

const stub = () => new Proxy({} as Record<string, jest.Mock>, {
  get: (t, k: string) => (t[k] ??= jest.fn(async (...args: unknown[]) => ({ from: k, args }))),
});

describe('CadAgentApiController', () => {
  const agent = { companyId: 'co-1', agentId: 'ag-1' } as CadAgentContext;
  let agents: Record<string, jest.Mock>;
  let jobs: Record<string, jest.Mock>;
  let ctrl: CadAgentApiController;
  beforeEach(() => {
    agents = stub();
    jobs = stub();
    ctrl = new CadAgentApiController(agents as unknown as CadAgentsService, jobs as unknown as CadJobsService);
  });

  it('enroll hands the code body to the agents service', async () => {
    const dto = { code: 'ABC-123', hostname: 'ws1' } as never;
    expect(await ctrl.enroll(dto)).toEqual({ data: { from: 'enroll', args: [dto] }, error: null });
  });

  it('heartbeat records against the company and agent from the device token', async () => {
    const dto = { agentVersion: '1.0' } as never;
    expect(await ctrl.heartbeat(agent, dto)).toEqual({ data: { from: 'heartbeat', args: ['co-1', 'ag-1', dto] }, error: null });
  });

  it('claim wraps the claimed job (or null) under job', async () => {
    jobs.claim.mockResolvedValueOnce(null);
    expect(await ctrl.claim(agent, { idle: true } as never)).toEqual({ data: { job: null }, error: null });
    expect(jobs.claim).toHaveBeenCalledWith(agent, true);
  });

  it('progress, uploadUrls and fail pass the token agent, job id and body fields through', async () => {
    const prog = { leaseToken: 'l', stage: 'dwg' } as never;
    expect((await ctrl.progress(agent, 'j1', prog)).data).toEqual({ from: 'progress', args: [agent, 'j1', prog] });
    expect((await ctrl.uploadUrls(agent, 'j1', { leaseToken: 'l', files: [{ name: 'a.dwg' }] } as never)).data)
      .toEqual({ from: 'uploadUrls', args: [agent, 'j1', 'l', [{ name: 'a.dwg' }]] });
    const fail = { leaseToken: 'l', error: 'crash' } as never;
    expect((await ctrl.fail(agent, 'j1', fail)).data).toEqual({ from: 'fail', args: [agent, 'j1', fail] });
  });

  it('complete returns only status and QC summary, defaulting the QC fields', async () => {
    jobs.complete.mockResolvedValueOnce({ status: 'succeeded', qcErrorCount: 3, qcReportParsed: true, storageKey: 'hidden' });
    expect(await ctrl.complete(agent, 'j1', {} as never)).toEqual({ data: { status: 'succeeded', qcErrorCount: 3, qcReportParsed: true }, error: null });
    jobs.complete.mockResolvedValueOnce({ status: 'succeeded' });
    expect(await ctrl.complete(agent, 'j1', {} as never)).toEqual({ data: { status: 'succeeded', qcErrorCount: null, qcReportParsed: false }, error: null });
  });

  it('is public to user-session guards; every route but enroll needs the device token, and enroll is throttled', () => {
    expect(Reflect.getMetadata(IS_PUBLIC_KEY, CadAgentApiController)).toBe(true);
    const proto = CadAgentApiController.prototype as unknown as Record<string, object>;
    for (const name of ['heartbeat', 'claim', 'progress', 'uploadUrls', 'complete', 'fail']) {
      expect(Reflect.getMetadata('__guards__', proto[name])).toContain(CadAgentAuthGuard);
    }
    expect(Reflect.getMetadata('__guards__', proto.enroll)).toBeUndefined();
    expect(Reflect.getMetadata(THROTTLER_LIMIT + 'default', proto.enroll)).toBe(10);
  });
});
