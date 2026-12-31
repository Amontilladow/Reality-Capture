import { ReportsService } from './reports.service';
import { AI_QUOTA_REACHED } from '../ai-platform/usage/ai-usage.service';
import type { BriefingsService } from '../ai-platform/briefings/briefings.service';
import type { AiUsageService } from '../ai-platform/usage/ai-usage.service';
import type { RiskAnalyticsService } from '../risk/risk-analytics.service';

// Same quota requirement as RiskReportsService's AI calls (see risk-ai-quota.spec.ts).
describe('ReportsService AI quota', () => {
  const user = { id: 'user-1', companyRole: 'project_engineer' as const };
  const summary = (total: number) => ({ summary: { total, critical: 0, overdue: 0 } });

  function makeService(allowed: boolean) {
    const briefings = { write: jest.fn().mockResolvedValue('CONCLUSION: All good.') };
    const aiUsage = { checkAndReserve: jest.fn().mockResolvedValue({ allowed, dailyUsed: 1, dailyLimit: 10 }) };
    const risk = { getExecutiveSummary: jest.fn().mockResolvedValue(null) };
    const svc = new ReportsService(
      null as never, null as never, null as never, null as never, null as never, null as never,
      risk as unknown as RiskAnalyticsService,
      briefings as unknown as BriefingsService,
      null as never,
      aiUsage as unknown as AiUsageService,
      null as never,
    );
    jest.spyOn(svc, 'getKpis').mockResolvedValue({
      issues: summary(4), snagging: summary(0), rfis: summary(0), qaqc: summary(0),
    } as never);
    return { svc, briefings, aiUsage };
  }

  it('charges the briefing to the requesting user when within quota', async () => {
    const { svc, briefings, aiUsage } = makeService(true);
    await svc.generateAiBriefing('company-1', 'project-1', user);
    expect(aiUsage.checkAndReserve).toHaveBeenCalledWith('user-1', 'project_engineer');
    expect(briefings.write).toHaveBeenCalledTimes(1);
  });

  it('does not call the model once the quota is spent', async () => {
    const { svc, briefings } = makeService(false);
    await expect(svc.generateAiBriefing('company-1', 'project-1', user))
      .resolves.toEqual({ unavailable: true, reason: AI_QUOTA_REACHED });
    expect(briefings.write).not.toHaveBeenCalled();
  });
});
