import { NoteRemindersService } from './note-reminders.service';

const NOW = new Date('2026-12-05T09:00:00Z');
const row = (over: Record<string, unknown>) => ({
  id: 'n1', companyId: 'c', userId: 'u', projectId: null, title: 'Call the supplier', remindMinutes: 15,
  dueDate: '2026-12-05', dueTime: '13:10', dueAt: new Date('2026-12-05T09:10:00Z'), ...over,
});

function make(rows: Array<Record<string, unknown>>, claim = true) {
  const created: Array<Record<string, unknown>> = [];
  const db = {
    withSystemBypass: jest.fn(async () => rows),
    withTenant: jest.fn(async () => (claim ? [{ id: 'n1' }] : [])),
  };
  const notifications = { create: jest.fn(async (_c: string, i: Record<string, unknown>) => { created.push(i); }) };
  return { svc: new NoteRemindersService(db as never, notifications as never), created, notifications };
}

describe('NoteRemindersService', () => {
  it('reminds once for a note inside its lead time', async () => {
    const { svc, created } = make([row({})]);
    expect(await svc.run(NOW)).toBe(1);
    expect(created[0]).toMatchObject({ userId: 'u', type: 'note_reminder', title: 'In 10 min: Call the supplier', category: 'deadline' });
  });

  it('never asks for email or WhatsApp: normal priority and no action required', async () => {
    const { svc, created } = make([row({})]);
    await svc.run(NOW);
    expect(created[0]).toMatchObject({ priority: 'normal', actionRequired: false });
  });

  it('waits until the lead time is reached', async () => {
    const { svc, notifications } = make([row({ dueAt: new Date('2026-12-05T09:30:00Z') })]);
    expect(await svc.run(NOW)).toBe(0);
    expect(notifications.create).not.toHaveBeenCalled();
  });

  it('still reminds shortly after the due time, but not long after', async () => {
    const a = make([row({ dueAt: new Date('2026-12-05T08:58:00Z') })]);
    expect(await a.svc.run(NOW)).toBe(1);
    expect(a.created[0].title).toBe('Due now: Call the supplier');
    const b = make([row({ dueAt: new Date('2026-12-05T08:50:00Z') })]);
    expect(await b.svc.run(NOW)).toBe(0);
  });

  it('does not send when another tick already claimed it or it was completed', async () => {
    const { svc, notifications } = make([row({})], false);
    expect(await svc.run(NOW)).toBe(0);
    expect(notifications.create).not.toHaveBeenCalled();
  });
});
