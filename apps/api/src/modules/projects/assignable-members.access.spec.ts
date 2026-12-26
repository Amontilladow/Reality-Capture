import { ForbiddenException } from '@nestjs/common';
import { ProjectsService } from './projects.service';

// The assignee roster carries names, emails and avatars, so it is closed to people without project access
// whatever PROJECT_ACCESS_MODE says.
describe('ProjectsService.getAssignableMembers access', () => {
  const build = (canAccess: boolean) => {
    const projectAccess = {
      canAccessProject: jest.fn().mockResolvedValue(canAccess),
      listAssignableUsers: jest.fn().mockResolvedValue([{ userId: 'u1' }]),
    };
    const svc = Object.assign(Object.create(ProjectsService.prototype), {
      projectAccess,
      findOne: jest.fn().mockResolvedValue({ id: 'p1' }),
    }) as ProjectsService;
    return { svc, projectAccess };
  };
  const caller = { userId: 'me', companyRole: 'bim_coordinator' as const };

  it('refuses a caller with no access to the project and returns nothing', async () => {
    const { svc, projectAccess } = build(false);
    await expect(svc.getAssignableMembers('c1', 'p1', caller)).rejects.toBeInstanceOf(ForbiddenException);
    expect(projectAccess.listAssignableUsers).not.toHaveBeenCalled();
  });

  it('returns the roster to a caller who has access', async () => {
    const { svc, projectAccess } = build(true);
    await expect(svc.getAssignableMembers('c1', 'p1', caller)).resolves.toEqual([{ userId: 'u1' }]);
    expect(projectAccess.canAccessProject).toHaveBeenCalledWith({ companyId: 'c1', id: 'me', companyRole: 'bim_coordinator' }, 'p1');
  });
});
