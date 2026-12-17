import { recalcRiskQuietly, removeRiskQuietly } from './risk-side-effects';
import type { RiskService } from './risk.service';

describe('risk side effects', () => {
  const logger = { warn: jest.fn() };
  beforeEach(() => logger.warn.mockReset());

  it('skips silently when no RiskService is wired', async () => {
    await expect(recalcRiskQuietly(undefined, logger, 'c', 'p', 'rfi', 'r1')).resolves.toBeUndefined();
    await expect(removeRiskQuietly(null, logger, 'c', 'rfi', 'r1')).resolves.toBeUndefined();
    expect(logger.warn).not.toHaveBeenCalled();
  });

  it('forwards to RiskService', async () => {
    const risk = { recalculateForEntity: jest.fn().mockResolvedValue(undefined), removeEntityNode: jest.fn().mockResolvedValue(undefined) };
    await recalcRiskQuietly(risk as unknown as RiskService, logger, 'c', 'p', 'issue', 'i1');
    await removeRiskQuietly(risk as unknown as RiskService, logger, 'c', 'issue', 'i1');
    expect(risk.recalculateForEntity).toHaveBeenCalledWith('c', 'p', 'issue', 'i1');
    expect(risk.removeEntityNode).toHaveBeenCalledWith('c', 'issue', 'i1');
  });

  it('logs and swallows failures so the triggering write still succeeds', async () => {
    const risk = { recalculateForEntity: jest.fn().mockRejectedValue(new Error('db down')), removeEntityNode: jest.fn().mockRejectedValue('nope') };
    await recalcRiskQuietly(risk as unknown as RiskService, logger, 'c', 'p', 'ncr', 'n1');
    await removeRiskQuietly(risk as unknown as RiskService, logger, 'c', 'ncr', 'n1');
    expect(logger.warn).toHaveBeenNthCalledWith(1, 'Risk recalculation failed for ncr n1: db down');
    expect(logger.warn).toHaveBeenNthCalledWith(2, 'Risk node removal failed for ncr n1: nope');
  });
});
