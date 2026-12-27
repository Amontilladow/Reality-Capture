import { RiskReportsService } from './risk-reports.service';
import type { RiskService } from './risk.service';
import type { RiskAnalyticsService } from './risk-analytics.service';
import { AI_QUOTA_REACHED } from '../ai-platform/usage/ai-usage.service';
import type { AiClientService } from '../ai-platform/ai-service-client/ai-client.service';
import type { AiUsageService } from '../ai-platform/usage/ai-usage.service';

// The risk briefing/explanation endpoints are paid LLM calls on the shared
// provider: they must draw on the same per-role AiUsageService quota as the
// assistant, and must not reach the model once that quota is spent.
describe('RiskReportsService AI quota', () => {
  const user = { id: 'user-1', companyRole: 'project_engineer' as const };

  function makeService(allowed: boolean) {
    const aiClient = {
      generateRiskBriefing: jest.fn().mockResolvedValue({ narrative: 'briefing' }),
      explainRisk: jest.fn().mockResolvedValue({ narrative: 'explanation' }),
    };
    const aiUsage = { checkAndReserve: jest.fn().mockResolvedValue({ allowed, dailyUsed: 1, dailyLimit: 10 }) };
    const analytics = {
      getExecutiveSummary: jest.fn().mockResolvedValue({ totalOpenRisks: 3 }),
      getTopRisks: jest.fn().mockResolvedValue([]),
      getRiskClusters: jest.fn().mockResolvedValue([]),
    };
    const risk = {
      getRisk: jest.fn().mockResolvedValue({ title: 'Risk', factors: [] }),
      getEvidenceWithNodes: jest.fn().mockResolvedValue([]),
      getRiskChain: jest.fn().mockResolvedValue({ steps: [] }),
    };
    const svc = new RiskReportsService(
      null as never,
      risk as unknown as RiskService,
      analytics as unknown as RiskAnalyticsService,
      aiClient as unknown as AiClientService,
      aiUsage as unknown as AiUsageService,
    );
    return { svc, aiClient, aiUsage, analytics };
  }

  it('charges the briefing to the requesting user and calls the model when within quota', async () => {
    const { svc, aiClient, aiUsage } = makeService(true);
    await expect(svc.generateAiBriefing('company-1', 'project-1', user)).resolves.toEqual({ narrative: 'briefing' });
    expect(aiUsage.checkAndReserve).toHaveBeenCalledWith('user-1', 'project_engineer');
    expect(aiClient.generateRiskBriefing).toHaveBeenCalledTimes(1);
  });

  it('does not call the model for a briefing once the quota is spent', async () => {
    const { svc, aiClient } = makeService(false);
    await expect(svc.generateAiBriefing('company-1', 'project-1', user))
      .resolves.toEqual({ unavailable: true, reason: AI_QUOTA_REACHED });
    expect(aiClient.generateRiskBriefing).not.toHaveBeenCalled();
  });

  it('does not call the model for a risk explanation once the quota is spent', async () => {
    const { svc, aiClient } = makeService(false);
    await expect(svc.generateAiExplanation('company-1', 'project-1', 'risk-1', user))
      .resolves.toEqual({ unavailable: true, reason: AI_QUOTA_REACHED });
    expect(aiClient.explainRisk).not.toHaveBeenCalled();
  });

  it('spends no quota when there is nothing to summarize', async () => {
    const { svc, aiUsage, analytics } = makeService(true);
    analytics.getExecutiveSummary.mockResolvedValue({ totalOpenRisks: 0 });
    await svc.generateAiBriefing('company-1', 'project-1', user);
    expect(aiUsage.checkAndReserve).not.toHaveBeenCalled();
  });
});
