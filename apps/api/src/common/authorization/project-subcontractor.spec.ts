import { isProjectSubcontractor } from './project-subcontractor';
import type { DatabaseService } from '../../database/database.service';

function dbReturning(rows: unknown[]) {
  const withTenant = jest.fn(async (_companyId: string, fn: (sql: unknown) => unknown) => fn(() => rows));
  return { db: { withTenant } as unknown as DatabaseService, withTenant };
}

describe('isProjectSubcontractor', () => {
  it('is true only for a subcontractor member of the project', async () => {
    expect(await isProjectSubcontractor(dbReturning([{ role: 'subcontractor' }]).db, 'c1', 'p1', 'u1')).toBe(true);
    expect(await isProjectSubcontractor(dbReturning([{ role: 'site_engineer' }]).db, 'c1', 'p1', 'u1')).toBe(false);
    expect(await isProjectSubcontractor(dbReturning([]).db, 'c1', 'p1', 'u1')).toBe(false);
  });

  it('answers no without a database call when the viewer or project is missing', async () => {
    const { db, withTenant } = dbReturning([{ role: 'subcontractor' }]);
    expect(await isProjectSubcontractor(db, 'c1', 'p1', undefined)).toBe(false);
    expect(await isProjectSubcontractor(db, 'c1', undefined, 'u1')).toBe(false);
    expect(withTenant).not.toHaveBeenCalled();
  });

  it('asks inside the company tenant', async () => {
    const { db, withTenant } = dbReturning([]);
    await isProjectSubcontractor(db, 'company-9', 'p1', 'u1');
    expect(withTenant).toHaveBeenCalledWith('company-9', expect.any(Function));
  });
});
