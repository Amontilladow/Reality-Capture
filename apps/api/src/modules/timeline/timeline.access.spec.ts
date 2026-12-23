import { CATEGORY_ACTION_KEY } from '../../common/decorators/require-category-action.decorator';
import { TimelineController } from './timeline.controller';
import { TimelineService } from './timeline.service';

describe('Timeline access', () => {
  it('adding a timeline entry needs the same permission as registering a capture', () => {
    const spec = Reflect.getMetadata(CATEGORY_ACTION_KEY, TimelineController.prototype.create);
    expect(spec).toEqual({ module: 'issues_snags', action: 'create', fallbackPermissions: ['manage_project_records'] });
  });

  it('compares only captures from the project in the address', async () => {
    let sqlText = '';
    let params: unknown[] = [];
    const sql = (strings: TemplateStringsArray, ...values: unknown[]) => { sqlText = strings.join('?'); params = values; return Promise.resolve([]); };
    const db = { withTenant: (_c: string, fn: (s: typeof sql) => unknown) => fn(sql) };
    const svc = new TimelineService(db as never, {} as never);
    await expect(svc.getComparison('company-1', 'project-1', 'cap-a', 'cap-b')).resolves.toBeNull();
    expect(sqlText).toContain('c.project_id = ?');
    expect(params).toEqual(['cap-a', 'cap-b', 'company-1', 'project-1']);
  });
});
