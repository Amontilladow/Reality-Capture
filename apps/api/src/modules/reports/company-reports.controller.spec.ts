import type { AuthenticatedUser } from '@engineeringos/types';
import { CompanyReportsController } from './company-reports.controller';
import type { ReportsService } from './reports.service';

describe('CompanyReportsController', () => {
  it('getCompanySummary is scoped to the caller\'s company and passes the viewer for visibility rules', async () => {
    const getCompanySummary = jest.fn(async () => [{ projectId: 'p1', openIssues: 2 }]);
    const ctrl = new CompanyReportsController({ getCompanySummary } as unknown as ReportsService);
    const u = { id: 'u1', companyId: 'c1', companyRole: 'engineering_manager' } as AuthenticatedUser;
    expect(await ctrl.getCompanySummary(u)).toEqual({ data: [{ projectId: 'p1', openIssues: 2 }], error: null });
    expect(getCompanySummary).toHaveBeenCalledWith('c1', { userId: 'u1', companyRole: 'engineering_manager' });
  });
});
