import { Logger } from '@nestjs/common';
import { RiskEntitySync } from './risk-side-effects';
import type { RiskService } from './risk.service';

describe('RiskEntitySync', () => {
  let warn: jest.SpyInstance;
  beforeEach(() => { warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined); });
  afterEach(() => warn.mockRestore());

  it('is a no-op when no RiskService is wired', async () => {
    await expect(RiskEntitySync.disabled.recalc('c', 'p', 'rfi', 'r1')).resolves.toBeUndefined();
    await expect(RiskEntitySync.disabled.remove('c', 'rfi', 'r1')).resolves.toBeUndefined();
    expect(warn).not.toHaveBeenCalled();
  });

  it('forwards to RiskService', async () => {
    const risk = { recalculateForEntity: jest.fn().mockResolvedValue(undefined), removeEntityNode: jest.fn().mockResolvedValue(undefined) };
    const sync = new RiskEntitySync(risk as unknown as RiskService);
    await sync.recalc('c', 'p', 'issue', 'i1');
    await sync.remove('c', 'issue', 'i1');
    expect(risk.recalculateForEntity).toHaveBeenCalledWith('c', 'p', 'issue', 'i1');
    expect(risk.removeEntityNode).toHaveBeenCalledWith('c', 'issue', 'i1');
  });

  it('logs and swallows failures so the triggering write still succeeds', async () => {
    const risk = { recalculateForEntity: jest.fn().mockRejectedValue(new Error('db down')), removeEntityNode: jest.fn().mockRejectedValue('nope') };
    const sync = new RiskEntitySync(risk as unknown as RiskService);
    await sync.recalc('c', 'p', 'ncr', 'n1');
    await sync.remove('c', 'ncr', 'n1');
    expect(warn).toHaveBeenNthCalledWith(1, 'Risk recalculation failed for ncr n1: db down');
    expect(warn).toHaveBeenNthCalledWith(2, 'Risk node removal failed for ncr n1: nope');
  });
});
