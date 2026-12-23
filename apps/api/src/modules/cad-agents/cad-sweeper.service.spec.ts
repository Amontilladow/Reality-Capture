import { Logger } from '@nestjs/common';
import { CadSweeperService } from './cad-sweeper.service';
import type { CadJobsService } from './cad-jobs.service';

describe('CadSweeperService', () => {
  const saved = process.env.CAD_AGENT_ENABLED;
  let warn: jest.SpyInstance;
  beforeEach(() => { warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined); });
  afterEach(() => {
    warn.mockRestore();
    if (saved === undefined) delete process.env.CAD_AGENT_ENABLED; else process.env.CAD_AGENT_ENABLED = saved;
  });
  const make = (sweep: jest.Mock) => new CadSweeperService({ sweep } as unknown as CadJobsService);

  it('does nothing while the CAD step is switched off', async () => {
    delete process.env.CAD_AGENT_ENABLED;
    const sweep = jest.fn();
    await make(sweep).tick();
    expect(sweep).not.toHaveBeenCalled();
  });

  it('sweeps when enabled and never runs two sweeps at once', async () => {
    process.env.CAD_AGENT_ENABLED = 'true';
    let release!: () => void;
    const sweep = jest.fn(() => new Promise<void>((r) => { release = r; }));
    const svc = make(sweep);
    const first = svc.tick();
    await svc.tick();
    expect(sweep).toHaveBeenCalledTimes(1);
    release();
    await first;
    sweep.mockResolvedValueOnce(undefined);
    await svc.tick();
    expect(sweep).toHaveBeenCalledTimes(2);
  });

  it('stays quiet when the sweep SQL function is not migrated yet, but warns on other failures and recovers', async () => {
    process.env.CAD_AGENT_ENABLED = 'true';
    const sweep = jest.fn()
      .mockRejectedValueOnce(new Error('function cad_sweep_leases() does not exist'))
      .mockRejectedValueOnce(new Error('connection reset'))
      .mockResolvedValueOnce(undefined);
    const svc = make(sweep);
    await svc.tick();
    expect(warn).not.toHaveBeenCalled();
    await svc.tick();
    expect(warn).toHaveBeenCalledWith('CAD lease sweep failed: connection reset');
    await svc.tick();
    expect(sweep).toHaveBeenCalledTimes(3);
  });

  it('is scheduled every 30 seconds', () => {
    expect(Reflect.getMetadata('SCHEDULE_INTERVAL_OPTIONS', CadSweeperService.prototype.tick)).toEqual({ timeout: 30_000 });
  });
});
