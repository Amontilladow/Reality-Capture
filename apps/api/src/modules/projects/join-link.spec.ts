import { BadRequestException } from '@nestjs/common';
import { ProjectsService } from './projects.service';
import { joinLinkColumnsReady, resetJoinLinkReadyCache } from './join-link';
import { sessionInvalidationOff } from '../../test-utils/session-invalidation-stub';

// Before migration 134 is released the columns do not exist: the feature must stay quietly off, never error.
describe('project join link before the migration is applied', () => {
  beforeEach(() => resetJoinLinkReadyCache());
  const make = (columns: number) => {
    const db = {
      withSystemBypass: async () => Array.from({ length: columns }, () => ({ tableName: 'x' })),
      withTenant: async () => [{ id: 'p1' }],
    } as never;
    const svc = new ProjectsService(db, {} as never, {} as never, {} as never, sessionInvalidationOff());
    jest.spyOn(svc, 'findOne').mockResolvedValue({ id: 'p1' } as never);
    return { db, svc };
  };

  it('reports not ready and offers no link', async () => {
    const { db, svc } = make(0);
    expect(await joinLinkColumnsReady(db)).toBe(false);
    expect(await svc.getJoinCode('c', 'p1')).toEqual({ joinCode: null, available: false });
  });

  it('refuses to create a link with a clear message', async () => {
    const { svc } = make(0);
    await expect(svc.regenerateJoinCode('c', 'p1')).rejects.toBeInstanceOf(BadRequestException);
  });

  it('switches on once both columns exist', async () => {
    const { db } = make(2);
    expect(await joinLinkColumnsReady(db)).toBe(true);
  });
});
