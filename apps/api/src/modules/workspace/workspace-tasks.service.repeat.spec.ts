import { WorkspaceTasksService } from './workspace-tasks.service';
import { WorkspacePreferencesService } from './workspace-preferences.service';

// Ticking a repeating task done must create exactly one follow-up, only on the change to done.
function setup(before: Record<string, unknown>, after: Record<string, unknown>) {
  const inserts: unknown[][] = [];
  let selects = 0;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const sql: any = (strings: TemplateStringsArray, ...values: unknown[]) => {
    const text = strings.join('?');
    // taskColumns / taskJoins fragments are spliced into the task SELECT.
    if (/^\s*(t\.id,|LEFT JOIN projects)/.test(text)) return { fragment: true };
    if (/SELECT \?\s+FROM user_tasks t/.test(text)) return Promise.resolve([selects++ === 0 ? before : after]);
    if (/INSERT INTO user_tasks/.test(text)) { inserts.push(values); return Promise.resolve([]); }
    return Promise.resolve([]);
  };
  sql.json = (v: unknown) => v;
  const db = { withTenant: (_c: string, fn: (s: unknown) => unknown) => fn(sql) };
  const preferences = new WorkspacePreferencesService(db as never);
  jest.spyOn(preferences, 'resolveTimeZone').mockResolvedValue('Asia/Dubai');
  // Personal tasks only: no project check and no one else to notify.
  const projectAccess = { hasAllProjectsAccess: () => false, isAssignableUser: async () => true, canAccessProject: async () => false };
  const notifications = { create: async () => undefined };
  const svc = new WorkspaceTasksService(db as never, preferences, projectAccess as never, notifications as never);
  return { svc, inserts };
}
const task = (o: Record<string, unknown>) => ({ id: 't1', kind: 'task', title: 'Weekly report', dueDate: '2099-01-02', dueTime: null, priority: 'medium', status: 'todo', repeatRule: 'weekly', steps: [{ text: 'a', done: true }], ...o });

describe('WorkspaceTasksService.updateTask repeat', () => {
  it('creates the next occurrence when a repeating task is ticked done', async () => {
    const { svc, inserts } = setup(task({}), task({ status: 'done' }));
    await svc.updateTask('c1', 'u1', 't1', { status: 'done' });
    expect(inserts).toHaveLength(1);
    expect(inserts[0]).toContain('2099-01-09');
    expect(inserts[0]).toContainEqual([{ text: 'a', done: false }]);
  });
  it('creates nothing for a task that does not repeat, or that was already done', async () => {
    const plain = setup(task({ repeatRule: null }), task({ repeatRule: null, status: 'done' }));
    await plain.svc.updateTask('c1', 'u1', 't1', { status: 'done' });
    expect(plain.inserts).toHaveLength(0);
    const again = setup(task({ status: 'done' }), task({ status: 'done' }));
    await again.svc.updateTask('c1', 'u1', 't1', { status: 'done' });
    expect(again.inserts).toHaveLength(0);
  });
});
