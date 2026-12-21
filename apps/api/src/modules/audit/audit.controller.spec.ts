import { AuditController } from './audit.controller';
import { DatabaseService } from '../../database/database.service';
import type { AuthenticatedUser } from '@engineeringos/types';

describe('AuditController list envelope', () => {
  const user = { companyId: 'c1' } as AuthenticatedUser;
  const rows = [{ id: 'a', action: 'x', fullCount: '120' }, { id: 'b', action: 'y', fullCount: '120' }];
  const db = {
    withTenant: jest.fn(async () => rows),
    paginate: DatabaseService.prototype.paginate,
  } as unknown as DatabaseService;
  const ctrl = new AuditController(db);

  it('returns total and totalPages like every other list, without the count column', async () => {
    const res = await ctrl.findAll(user, '2' as unknown as number, '50' as unknown as number);
    expect(res.meta).toEqual({ page: 2, perPage: 50, total: 120, totalPages: 3 });
    expect(res.data).toEqual([{ id: 'a', action: 'x' }, { id: 'b', action: 'y' }]);
  });

  it('does the same for the project audit log', async () => {
    const res = await ctrl.forProject(user, 'p1', 1, 50);
    expect(res.meta.total).toBe(120);
    expect(res.data[0]).not.toHaveProperty('fullCount');
  });
});
