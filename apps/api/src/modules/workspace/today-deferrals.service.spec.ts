import { ConflictException, ForbiddenException, NotFoundException } from '@nestjs/common';
import { TodayDeferralsService } from './today-deferrals.service';
import type { DatabaseService } from '../../database/database.service';

const companyId = 'c1';
const userId = 'u1';
const base = { itemKey: 'task:11111111-1111-1111-1111-111111111111', source: 'task', itemId: '11111111-1111-1111-1111-111111111111', date: '2026-12-05' };

function make(sqlMock: jest.Mock) {
  const db = { withTenant: jest.fn((_c: string, fn: (sql: unknown) => unknown) => fn(sqlMock)) };
  return new TodayDeferralsService(db as unknown as DatabaseService);
}
const text = (call: unknown[]) => (call[0] as string[]).join('?');

describe('TodayDeferralsService', () => {
  it('rejects a malformed date', async () => {
    await expect(make(jest.fn()).list(companyId, userId, 'tomorrow')).rejects.toThrow(/YYYY-MM-DD/);
  });

  it('refuses a second active deferral of the same item and day', async () => {
    const sql = jest.fn().mockResolvedValueOnce([{ id: 'x' }]);
    await expect(make(sql).create(companyId, userId, base)).rejects.toBeInstanceOf(ConflictException);
  });

  it('moves a personal task due date and keeps the previous one for undo', async () => {
    const sql = jest.fn()
      .mockResolvedValueOnce([])                                   // no existing deferral
      .mockResolvedValueOnce([{ dueDate: '2026-12-05' }])          // current task
      .mockResolvedValueOnce([])                                   // update task
      .mockResolvedValueOnce([{ id: 'd1', itemKey: base.itemKey }]); // insert
    await make(sql).create(companyId, userId, { ...base, newDate: '2026-12-08', reason: ' site visit ' });
    expect(text(sql.mock.calls[2])).toContain('UPDATE user_tasks');
    expect(sql.mock.calls[2]).toContain('2026-12-08');
    const insertValues = sql.mock.calls[3].slice(1);
    expect(insertValues).toContain('site visit');
    expect(insertValues).toContain('2026-12-05'); // previous due date kept
  });

  it('changes nothing outside the caller\'s own tasks', async () => {
    const sql = jest.fn().mockResolvedValueOnce([]).mockResolvedValueOnce([]);
    await expect(make(sql).create(companyId, userId, { ...base, newDate: '2026-12-08' })).rejects.toBeInstanceOf(NotFoundException);
    expect(sql).toHaveBeenCalledTimes(2);
  });

  it('does not move the date of a task someone else assigned to the caller', async () => {
    const sql = jest.fn().mockResolvedValueOnce([]).mockResolvedValueOnce([{ dueDate: '2026-12-05', received: true }]);
    await expect(make(sql).create(companyId, userId, { ...base, newDate: '2026-12-08' })).rejects.toBeInstanceOf(ForbiddenException);
    expect(sql).toHaveBeenCalledTimes(2); // no UPDATE, no deferral recorded
  });

  it('records an event deferral without touching any task', async () => {
    const sql = jest.fn().mockResolvedValueOnce([]).mockResolvedValueOnce([{ id: 'd2' }]);
    await make(sql).create(companyId, userId, { itemKey: 'event:caldav:x', source: 'event', itemId: 'x', date: '2026-12-05' });
    expect(sql.mock.calls.map(text).join('')).not.toContain('UPDATE user_tasks');
  });

  it('undo restores a task date only when it is still the moved one', async () => {
    const sql = jest.fn()
      .mockResolvedValueOnce([{ id: 'd1', source: 'task', itemId: base.itemId, newDate: '2026-12-08', previousDueDate: '2026-12-05' }])
      .mockResolvedValue([]);
    await make(sql).undo(companyId, userId, 'd1');
    const restore = sql.mock.calls[1];
    expect(text(restore)).toContain('AND due_date =');
    expect(restore).toContain('2026-12-05');
    expect(text(sql.mock.calls[2])).toContain('undone_at = NOW()');
  });

  it('undo of an unknown or already undone deferral is a 404', async () => {
    await expect(make(jest.fn().mockResolvedValueOnce([])).undo(companyId, userId, 'nope')).rejects.toBeInstanceOf(NotFoundException);
  });
});
