import { NotFoundException } from '@nestjs/common';
import type { AuthenticatedUser } from '@engineeringos/types';
import { RiskController } from './risk.controller';
import type { RiskService } from './risk.service';
import type { RiskAnalyticsService } from './risk-analytics.service';
import type { RiskReportsService } from './risk-reports.service';

// A risk id from another project of the same company must not be changed or explained
// through this project's route: every per-risk write checks the risk belongs to the URL project
// before any work. Synthetic ids only.
const P_A = 'project-A';
const user = { id: 'user-1', companyId: 'company-1', companyRole: 'company_admin' } as AuthenticatedUser;

function make() {
  const risk = {
    assertRiskInProject: jest.fn().mockRejectedValue(new NotFoundException('Risk not found.')),
    setHumanAssessment: jest.fn(),
    setMatrixOverride: jest.fn(),
    clearMatrixOverride: jest.fn(),
    setStatus: jest.fn(),
  };
  const reports = { generateAiExplanation: jest.fn() };
  const c = new RiskController(risk as unknown as RiskService, {} as RiskAnalyticsService, reports as unknown as RiskReportsService);
  return { c, risk, reports };
}

describe('RiskController project binding on per-risk writes', () => {
  it('404s before any work when the risk is not in the URL project', async () => {
    const { c, risk, reports } = make();
    await expect(c.setHumanAssessment(user, P_A, 'risk-of-B', {} as never)).rejects.toBeInstanceOf(NotFoundException);
    await expect(c.setMatrixOverride(user, P_A, 'risk-of-B', {} as never)).rejects.toBeInstanceOf(NotFoundException);
    await expect(c.clearMatrixOverride(user, P_A, 'risk-of-B')).rejects.toBeInstanceOf(NotFoundException);
    await expect(c.setStatus(user, P_A, 'risk-of-B', { status: 'CLOSED' } as never)).rejects.toBeInstanceOf(NotFoundException);
    await expect(c.getAiExplanation(user, P_A, 'risk-of-B')).rejects.toBeInstanceOf(NotFoundException);
    expect(risk.assertRiskInProject).toHaveBeenCalledTimes(5);
    for (const call of risk.assertRiskInProject.mock.calls) expect(call).toEqual(['company-1', P_A, 'risk-of-B']);
    expect(risk.setHumanAssessment).not.toHaveBeenCalled();
    expect(risk.setMatrixOverride).not.toHaveBeenCalled();
    expect(risk.clearMatrixOverride).not.toHaveBeenCalled();
    expect(risk.setStatus).not.toHaveBeenCalled();
    expect(reports.generateAiExplanation).not.toHaveBeenCalled();
  });
});
