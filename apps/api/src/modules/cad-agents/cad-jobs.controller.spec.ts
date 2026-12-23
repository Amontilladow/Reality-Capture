import { BadRequestException } from '@nestjs/common';
import type { AuthenticatedUser } from '@engineeringos/types';
import { CadJobsController } from './cad-jobs.controller';
import type { CadJobsService } from './cad-jobs.service';
import { ENGINEERING_TOOLS_KEY, PlatformOwnerGuard } from '../../common/platform-owner/platform-owner.guard';
import { CATEGORY_ACTION_KEY } from '../../common/decorators/require-category-action.decorator';

const stub = () => new Proxy({} as Record<string, jest.Mock>, {
  get: (t, k: string) => (t[k] ??= jest.fn(async (...args: unknown[]) => ({ from: k, args }))),
});

describe('CadJobsController', () => {
  const u = { id: 'u1', companyId: 'c1' } as AuthenticatedUser;
  const saved = process.env.CAD_AGENT_ENABLED;
  let jobs: Record<string, jest.Mock>;
  let ctrl: CadJobsController;
  beforeEach(() => {
    jobs = stub();
    ctrl = new CadJobsController(jobs as unknown as CadJobsService);
  });
  afterEach(() => {
    if (saved === undefined) delete process.env.CAD_AGENT_ENABLED; else process.env.CAD_AGENT_ENABLED = saved;
  });

  it('list and get read the GIS run\'s CAD jobs in the caller\'s company', async () => {
    expect(await ctrl.list(u, 'p1', 'g1')).toEqual({ data: { from: 'listForGisJob', args: ['c1', 'p1', 'g1'] }, error: null });
    expect(await ctrl.get(u, 'p1', 'cj1')).toEqual({ data: { from: 'getJob', args: ['c1', 'p1', 'cj1'] }, error: null });
  });

  it('create refuses while the CAD step is switched off on the server', async () => {
    delete process.env.CAD_AGENT_ENABLED;
    await expect(ctrl.create(u, 'p1', 'g1', { outputPaths: ['a'] } as never)).rejects.toBeInstanceOf(BadRequestException);
    process.env.CAD_AGENT_ENABLED = '1';
    await expect(ctrl.create(u, 'p1', 'g1', { outputPaths: ['a'] } as never)).rejects.toBeInstanceOf(BadRequestException);
    expect(jobs.createForGisJob).not.toHaveBeenCalled();
  });

  it('create queues the prepared outputs when CAD_AGENT_ENABLED=true', async () => {
    process.env.CAD_AGENT_ENABLED = 'true';
    const res = await ctrl.create(u, 'p1', 'g1', { outputPaths: ['out/a.dxf', 'out/b.dxf'] } as never);
    expect(jobs.createForGisJob).toHaveBeenCalledWith('c1', 'p1', 'g1', 'u1', ['out/a.dxf', 'out/b.dxf']);
    expect(res.data).toEqual({ from: 'createForGisJob', args: ['c1', 'p1', 'g1', 'u1', ['out/a.dxf', 'out/b.dxf']] });
  });

  it('is an engineering tool behind the platform-owner guard; create needs drawings/create', () => {
    expect(Reflect.getMetadata(ENGINEERING_TOOLS_KEY, CadJobsController)).toBe(true);
    expect(Reflect.getMetadata('__guards__', CadJobsController)).toContain(PlatformOwnerGuard);
    expect(Reflect.getMetadata(CATEGORY_ACTION_KEY, CadJobsController.prototype.create))
      .toEqual({ module: 'drawings', action: 'create', fallbackPermissions: ['manage_project_records'] });
  });
});
