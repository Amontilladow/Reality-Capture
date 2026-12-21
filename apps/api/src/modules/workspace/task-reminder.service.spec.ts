import { TaskReminderService } from './task-reminder.service';

function make(rows: Record<string, unknown>[], claimResult: unknown[] = [{ id: 't1' }]) {
  const db = {
    withSystemBypass: jest.fn().mockImplementation(async (fn: (sql: unknown) => unknown) => fn(() => Promise.resolve(rows))),
    withTenant: jest.fn().mockImplementation(async (_c: string, fn: (sql: unknown) => unknown) => fn(() => Promise.resolve(claimResult))),
  };
  const notifications = { create: jest.fn().mockResolvedValue({}) };
  const svc = new TaskReminderService(db as never, notifications as never);
  return { svc, db, notifications };
}
const row = (o: Record<string, unknown> = {}) => ({
  id: 't1', companyId: 'c1', userId: 'u1', projectId: null, kind: 'task', title: 'Send the slab report', linkedType: null,
  dueDate: '2026-12-11', dueTime: '15:00', remindMinutes: 30, remindedFor: null, userTimeZone: 'Asia/Dubai', ...o,
});
const NOW = new Date('2026-12-11T10:40:00Z'); // 14:40 Dubai, inside the window for a 15:00 task with a 30 minute reminder

describe('TaskReminderService', () => {
  it('sends a high-priority, action-required notification to the owner for a due reminder', async () => {
    const { svc, notifications } = make([row()]);
    const r = await svc.fireDueReminders(NOW);
    expect(r).toEqual({ checked: 1, sent: 1 });
    expect(notifications.create).toHaveBeenCalledWith('c1', expect.objectContaining({
      userId: 'u1', type: 'task_reminder', resourceType: 'user_task', resourceId: 't1', priority: 'high', actionRequired: true,
    }));
  });
  it('does not send before the window opens, or after it was already sent for this due time', async () => {
    const early = make([row({ dueTime: '18:00' })]);
    expect((await early.svc.fireDueReminders(NOW)).sent).toBe(0);
    const again = make([row({ remindedFor: '2026-12-11T15:00' })]);
    expect((await again.svc.fireDueReminders(NOW)).sent).toBe(0);
    expect(early.notifications.create).not.toHaveBeenCalled();
    expect(again.notifications.create).not.toHaveBeenCalled();
  });
  it('does not send when another run already claimed the reminder', async () => {
    const { svc, notifications } = make([row()], []);
    expect((await svc.fireDueReminders(NOW)).sent).toBe(0);
    expect(notifications.create).not.toHaveBeenCalled();
  });
  it('falls back to Gulf time when the saved time zone is missing or invalid', async () => {
    for (const tz of [null, 'Mars/Olympus']) {
      const { svc } = make([row({ userTimeZone: tz })]);
      expect((await svc.fireDueReminders(NOW)).sent).toBe(1);
    }
  });
  it('keeps going when one delivery fails', async () => {
    const { svc, notifications } = make([row({ id: 'a' }), row({ id: 'b' })]);
    notifications.create.mockRejectedValueOnce(new Error('boom'));
    const r = await svc.fireDueReminders(NOW);
    expect(r).toEqual({ checked: 2, sent: 1 });
  });
});
