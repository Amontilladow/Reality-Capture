import { ForbiddenException, NotFoundException } from '@nestjs/common';
import { MessagingService } from './messaging.service';
import type { DatabaseService } from '../../database/database.service';

describe('MessagingService', () => {
  type Call = { text: string; values: unknown[] };

  function build(replies: unknown[]) {
    const calls: Call[] = [];
    const queue = [...replies];
    const sql = (strings: TemplateStringsArray, ...values: unknown[]) => {
      calls.push({ text: strings.join('?'), values });
      return Promise.resolve(queue.shift() ?? []);
    };
    const db = {
      withTenant: jest.fn((_c: string, fn: (s: unknown) => unknown) => fn(sql)),
      paginate: jest.fn((rows: unknown[], page: number, perPage: number) => ({ rows, page, perPage })),
    } as unknown as DatabaseService;
    return { svc: new MessagingService(db), calls };
  }

  const recipientInserts = (calls: Call[]) =>
    calls.filter((c) => c.text.includes('INSERT INTO message_recipients')).map((c) => c.values[2]);

  it('a new message starts its own thread and reaches each recipient once', async () => {
    const { svc, calls } = build([[{ id: 'm1' }]]);
    await svc.create('c', 'sender', { subject: 'Level 3 access', body: 'Hi', recipientUserIds: ['a', 'b', 'a'] } as never);
    const insert = calls[0];
    expect(insert.values[0]).toBe(insert.values[3]); // id = thread_id
    expect(recipientInserts(calls)).toEqual(['a', 'b']);
  });

  describe('reply', () => {
    it('only someone already in the thread may reply', async () => {
      const { svc, calls } = build([[{ id: 'm1', threadId: 't1' }], []]);
      await expect(svc.reply('c', 'outsider', 'm1', { body: 'x' } as never)).rejects.toBeInstanceOf(ForbiddenException);
      expect(calls.some((c) => c.text.includes('INSERT INTO messages'))).toBe(false);
    });

    it('a reply to an unknown message is a not-found', async () => {
      const { svc } = build([[]]);
      await expect(svc.reply('c', 'u', 'missing', { body: 'x' } as never)).rejects.toBeInstanceOf(NotFoundException);
    });

    it('keeps the thread subject and goes to everyone else in the thread', async () => {
      const { svc, calls } = build([
        [{ id: 'm2', threadId: 't1' }],          // original
        [{ '?column?': 1 }],                      // participant check
        [{ subject: 'Level 3 access', projectId: 'p1' }], // thread root
        [{ userId: 'sender' }, { userId: 'b' }], // participants other than the replier
        [{ id: 'm3' }],                           // inserted reply
      ]);
      await svc.reply('c', 'a', 'm2', { body: 'Done' } as never);
      const insert = calls.find((c) => c.text.includes('INSERT INTO messages'))!;
      expect(insert.values).toEqual(expect.arrayContaining(['c', 'p1', 't1', 'Level 3 access', 'Done', 'a']));
      expect(recipientInserts(calls)).toEqual(['sender', 'b']);
      const participants = calls[3];
      expect(participants.text).toContain('WHERE user_id != ');
      expect(participants.values).toContain('a');
    });
  });

  it('caps the inbox at 100 threads a page', async () => {
    const { svc, calls } = build([[]]);
    await svc.getInbox('c', 'u', { page: 2, perPage: 1000 });
    expect(calls[0].values).toEqual(expect.arrayContaining([100, 100]));
  });

  it('a non-participant cannot open a thread', async () => {
    const { svc } = build([[]]);
    await expect(svc.getThread('c', 'outsider', 't1')).rejects.toBeInstanceOf(ForbiddenException);
  });
});
