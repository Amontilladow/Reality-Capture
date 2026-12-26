import { ServiceUnavailableException, Logger } from '@nestjs/common';
import type { Queue } from 'bull';
import { IFC_PROCESSING_STOPPED_MESSAGE } from '@engineeringos/types';
import { BimService } from './bim.service';
import type { DatabaseService } from '../../database/database.service';
import type { StorageService } from '../storage/storage.service';
import type { IssuesService } from '../issues/issues.service';

Logger.overrideLogger(false);

const ago = (minutes: number) => new Date(Date.now() - minutes * 60_000);

// jobState: the Bull state of the model's job; null = the job is gone.
function setup(model: Record<string, unknown>, jobState: string | null, opts: { queueDown?: boolean; claimed?: number } = {}) {
  const row: Record<string, unknown> = { id: 'm1', jobId: 'm1:1', storageKey: 'k.ifc', processingError: null, ...model };
  const writes: string[] = [];
  const sql = jest.fn((strings: TemplateStringsArray) => {
    const text = strings.join('?');
    if (/^\s*UPDATE/.test(text)) {
      writes.push(text);
      return Promise.resolve(Object.assign([], { count: opts.claimed ?? 1 }));
    }
    return Promise.resolve([{ ...row }]);
  });
  const db = { withTenant: jest.fn(async (_c: string, fn: (s: typeof sql) => unknown) => fn(sql)) };
  const queue = {
    getJob: jest.fn(async () => {
      if (opts.queueDown) throw new Error('ECONNREFUSED');
      return jobState === null ? null : { getState: async () => jobState };
    }),
    add: jest.fn().mockResolvedValue({ id: 'm1:2' }),
  };
  const svc = new BimService(
    db as unknown as DatabaseService,
    {} as StorageService,
    {} as IssuesService,
    queue as unknown as Queue,
  );
  return { svc, queue, writes };
}

describe('BimService: models whose job will never finish', () => {
  it.each([
    ['the job failed (worker killed twice)', 'processing', 'failed', 5],
    ['the job is gone (queue data lost)', 'processing', null, 5],
    ['a queued model whose job is gone', 'pending', null, 5],
    ['an active job silent for over an hour', 'processing', 'active', 61],
  ])('marks it failed: %s', async (_label, status, jobState, minutes) => {
    const { svc, writes } = setup({ status, updatedAt: ago(minutes) }, jobState);
    const result = await svc.getModelStatus('c1', 'p1', 'm1');
    expect(result).toMatchObject({ status: 'failed', processingError: IFC_PROCESSING_STOPPED_MESSAGE });
    expect(writes).toHaveLength(1);
  });

  it.each([
    ['a job still running', 'processing', 'active', 30],
    ['a long queue', 'pending', 'waiting', 600],
    ['a job between automatic attempts', 'processing', 'delayed', 5],
    ['a row saved moments ago', 'pending', null, 0],
    ['a finished model', 'ready', null, 600],
  ])('leaves it alone: %s', async (_label, status, jobState, minutes) => {
    const { svc, writes } = setup({ status, updatedAt: ago(minutes) }, jobState);
    expect((await svc.getModelStatus('c1', 'p1', 'm1')).status).toBe(status);
    expect(writes).toHaveLength(0);
  });

  it('fails an hour-silent model even when the queue is unreachable', async () => {
    const { svc, writes } = setup({ status: 'processing', updatedAt: ago(90) }, null, { queueDown: true });
    await svc.getModelStatus('c1', 'p1', 'm1');
    expect(writes.length).toBe(1); // the hour of silence alone is enough
  });

  it('keeps a recent model untouched while the queue is unreachable', async () => {
    const { svc, writes } = setup({ status: 'processing', updatedAt: ago(5) }, null, { queueDown: true });
    await svc.getModelStatus('c1', 'p1', 'm1');
    expect(writes).toHaveLength(0);
  });

  it('applies the same rule to the model list', async () => {
    const { svc } = setup({ status: 'processing', updatedAt: ago(5) }, 'failed');
    const [model] = await svc.getModels('c1', 'p1');
    expect(model.status).toBe('failed');
  });
});

describe('BimService.reprocessModel: retry', () => {
  it('queues one new job for a failed model, on the same row and file', async () => {
    const { svc, queue, writes } = setup({ status: 'failed', updatedAt: ago(5) }, 'failed');
    await svc.reprocessModel('c1', 'p1', 'm1');
    expect(queue.add).toHaveBeenCalledTimes(1);
    expect(queue.add.mock.calls[0][1]).toMatchObject({ modelId: 'm1', storageKey: 'k.ifc' });
    expect(writes.join(' ')).not.toContain('INSERT');
  });

  it.each([
    ['waiting', 'pending'],
    ['delayed', 'failed'],
    ['active', 'processing'],
  ])('does not queue a second job beside a %s one', async (jobState, status) => {
    const { svc, queue } = setup({ status, updatedAt: ago(1) }, jobState);
    await svc.reprocessModel('c1', 'p1', 'm1');
    expect(queue.add).not.toHaveBeenCalled();
  });

  it('queues nothing when another request has already claimed the retry', async () => {
    const { svc, queue } = setup({ status: 'failed', updatedAt: ago(5) }, 'failed', { claimed: 0 });
    await svc.reprocessModel('c1', 'p1', 'm1');
    expect(queue.add).not.toHaveBeenCalled();
  });

  it('refuses while the queue is unreachable', async () => {
    const { svc, queue } = setup({ status: 'failed', updatedAt: ago(5) }, null, { queueDown: true });
    await expect(svc.reprocessModel('c1', 'p1', 'm1')).rejects.toThrow(ServiceUnavailableException);
    expect(queue.add).not.toHaveBeenCalled();
  });
});
