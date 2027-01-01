import { ForbiddenException, type ExecutionContext } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { ProjectPermissionGuard } from '../../common/guards/project-permission.guard';
import { NexusController } from './nexus.controller';

// Owner, 31 Dec 2026: quantity surveyors enter quantities without a grant; they approve and verify nothing.
describe('who may enter NEXUS quantities', () => {
  const guard = new ProjectPermissionGuard({ hasProjectPermission: async () => false } as never, new Reflector());
  const call = (handler: keyof NexusController, companyRole: string) => guard.canActivate({
    getHandler: () => NexusController.prototype[handler],
    getClass: () => NexusController,
    switchToHttp: () => ({ getRequest: () => ({ user: { id: 'u1', companyId: 'c1', companyRole }, params: { projectId: 'p1' } }) }),
  } as unknown as ExecutionContext);

  const entry = ['uploadUrl', 'importBoq', 'boqRevisions', 'cost', 'export', 'itemElements', 'rule', 'linkBoq', 'unlinkBoq',
    'adjustments', 'addAdjustment', 'executed', 'addExecuted'] as const;
  const other = ['approveBoq', 'reviewAdjustment', 'reviewExecuted', 'importSchedule', 'baseline', 'progress', 'linkActivity',
    'markStage', 'verifyStages', 'setShares',
    'setDiscipline', 'setBuilding', 'copyLinks'] as const;

  it.each(['quantity_surveyor', 'senior_quantity_surveyor', 'commercial_manager'])('%s enters quantities and nothing else', async (role) => {
    for (const handler of entry) await expect(call(handler, role)).resolves.toBe(true);
    for (const handler of other) await expect(call(handler, role)).rejects.toThrow(ForbiddenException);
  });

  it('gives nobody else the same without a grant', async () => {
    for (const handler of entry) await expect(call(handler, 'cost_manager')).rejects.toThrow(ForbiddenException);
  });
});
