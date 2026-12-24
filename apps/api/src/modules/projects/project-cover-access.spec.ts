import { Reflector } from '@nestjs/core';
import { EXACT_ROLES_KEY } from '../../common/decorators/require-exact-roles.decorator';
import { ProjectsController } from './projects.controller';

// Only a super admin may upload or change a project's cover photo (Moe, 24 Dec 2026). Enforced by the global
// ExactRolesGuard through this metadata, so a Technical Manager or company admin gets 403 even with the URL.
describe('project cover photo access', () => {
  const reflector = new Reflector();
  it.each(['getCoverUploadUrl', 'setCover'] as const)('%s is limited to super_admin exactly', (method) => {
    const handler = ProjectsController.prototype[method];
    expect(reflector.get(EXACT_ROLES_KEY, handler)).toEqual(['super_admin']);
  });
});
