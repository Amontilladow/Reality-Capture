import { TodayRemindersService } from './today-reminders.service';

type Item = { key: string; source: string; id: string; title: string; date: string; time: string | null; endTime?: string | null; location?: string | null; projectId: string | null; projectName: string | null; done: boolean };

function make(items: Item[], opts: { declined?: string[]; already?: boolean } = {}) {
  const created: Array<Record<string, unknown>> = [];
  const inserts: unknown[] = [];
  const db = {
    withSystemBypass: jest.fn(async () => []),
    // First withTenant call is the deferral lookup, later ones are dedupe inserts.
    withTenant: jest.fn(async (_c: string, fn: (sql: unknown) => unknown) => {
      const sql = (strings: TemplateStringsArray) => {
        const text = strings.join('?');
        if (text.includes('FROM today_deferrals')) return Promise.resolve((opts.declined ?? []).map((k) => ({ itemKey: k.split('|')[0], localDate: k.split('|')[1] })));
        inserts.push(text);
        return Promise.resolve(opts.already ? [] : [{ id: 'r1' }]);
      };
      return fn(sql);
    }),
  };
  const workspace = {
    resolveTimeZone: jest.fn(async () => 'Asia/Dubai'),
    agenda: jest.fn(async () => ({ items })),
  };
  const notifications = { create: jest.fn(async (_c: string, i: Record<string, unknown>) => { created.push(i); }) };
  const svc = new TodayRemindersService(db as never, workspace as never, notifications as never);
  return { svc, created, workspace, notifications };
}

// 2026-12-05 09:00 UTC = 13:00 in Dubai
const NOW = new Date('2026-12-05T09:00:00Z');
const base = { source: 'task', projectId: 'p1', projectName: 'Tower A', done: false };

describe('TodayRemindersService.remindUser', () => {
  it('reminds for an item starting inside the lead time', async () => {
    const { svc, created } = make([{ ...base, key: 'task:1', id: '1', title: 'Pour inspection', date: '2026-12-05', time: '13:10' }]);
    expect(await svc.remindUser('c', 'u', 15, NOW)).toBe(1);
    expect(created[0]).toMatchObject({ userId: 'u', type: 'today_reminder', title: 'In 10 min: Pour inspection', resourceType: 'task', resourceId: '1', category: 'deadline' });
  });

  it('skips items outside the window, in the past, untimed or done', async () => {
    const { svc, notifications } = make([
      { ...base, key: 'a', id: 'a', title: 'later', date: '2026-12-05', time: '13:30' },
      { ...base, key: 'b', id: 'b', title: 'past', date: '2026-12-05', time: '12:55' },
      { ...base, key: 'c', id: 'c', title: 'untimed', date: '2026-12-05', time: null },
      { ...base, key: 'd', id: 'd', title: 'done', date: '2026-12-05', time: '13:05', done: true },
    ]);
    expect(await svc.remindUser('c', 'u', 15, NOW)).toBe(0);
    expect(notifications.create).not.toHaveBeenCalled();
  });

  it('skips an item the person declined for that day', async () => {
    const { svc, notifications } = make(
      [{ ...base, key: 'task:1', id: '1', title: 'x', date: '2026-12-05', time: '13:10' }],
      { declined: ['task:1|2026-12-05'] },
    );
    expect(await svc.remindUser('c', 'u', 15, NOW)).toBe(0);
    expect(notifications.create).not.toHaveBeenCalled();
  });

  it('does not send twice for the same start time', async () => {
    const { svc, notifications } = make([{ ...base, key: 'task:1', id: '1', title: 'x', date: '2026-12-05', time: '13:10' }], { already: true });
    expect(await svc.remindUser('c', 'u', 15, NOW)).toBe(0);
    expect(notifications.create).not.toHaveBeenCalled();
  });

  it('reaches across midnight and has no resource link for a calendar event', async () => {
    const late = new Date('2026-12-05T19:50:00Z'); // 23:50 Dubai
    const { svc, created } = make([{ ...base, key: 'event:caldav:e1', source: 'event', id: 'e1', title: 'Site call', date: '2026-12-06', time: '00:05', endTime: '00:30', location: 'Teams', projectId: null, projectName: null }]);
    expect(await svc.remindUser('c', 'u', 30, late)).toBe(1);
    expect(created[0]).toMatchObject({ title: 'In 15 min: Site call', body: '00:05–00:30 · Teams', resourceType: null, resourceId: null });
  });
});
