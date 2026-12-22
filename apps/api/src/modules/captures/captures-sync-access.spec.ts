import { BadRequestException, ForbiddenException } from '@nestjs/common';
import { CapturesSyncController } from './captures.controller';
import type { CapturesService } from './captures.service';
import type { ProjectAccessService } from '../../common/authorization/project-access.service';
import type { AuthenticatedUser } from '@engineeringos/types';
import type { SyncCapturesDto } from './dto/sync-captures.dto';

// POST /captures/sync carries the project in the query string, where
// ProjectAccessGuard can't see it, so the controller has to check membership.
describe('CapturesSyncController project access', () => {
  const user: AuthenticatedUser = { id: 'u1', companyId: 'c1', companyRole: 'project_engineer', email: 'u1@example.com', firstName: 'Una', lastName: 'One', pendingApproval: false };
  const projectId = '11111111-1111-4111-8111-111111111111';
  const dto = { captures: [] } as unknown as SyncCapturesDto;

  function make(assert: jest.Mock) {
    const svc = { syncFromMobile: jest.fn().mockResolvedValue([{ status: 'created' }]) };
    const ctrl = new CapturesSyncController(svc as unknown as CapturesService, { assertProjectAccess: assert } as unknown as ProjectAccessService);
    return { ctrl, svc };
  }

  it('checks the caller against the project before syncing', async () => {
    const assert = jest.fn().mockResolvedValue(undefined);
    const { ctrl, svc } = make(assert);
    await ctrl.sync(user, projectId, dto);
    expect(assert).toHaveBeenCalledWith(user, projectId, 'POST /captures/sync');
    expect(svc.syncFromMobile).toHaveBeenCalledWith('c1', projectId, 'u1', dto);
  });

  it('syncs nothing for someone who is not on the project', async () => {
    const assert = jest.fn().mockRejectedValue(new ForbiddenException('You are not a member of this project.'));
    const { ctrl, svc } = make(assert);
    await expect(ctrl.sync(user, projectId, dto)).rejects.toBeInstanceOf(ForbiddenException);
    expect(svc.syncFromMobile).not.toHaveBeenCalled();
  });

  it('refuses a sync with no project', async () => {
    const assert = jest.fn();
    const { ctrl, svc } = make(assert);
    await expect(ctrl.sync(user, undefined as unknown as string, dto)).rejects.toBeInstanceOf(BadRequestException);
    expect(assert).not.toHaveBeenCalled();
    expect(svc.syncFromMobile).not.toHaveBeenCalled();
  });
});
