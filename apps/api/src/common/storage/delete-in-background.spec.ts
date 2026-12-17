import { deleteInBackground } from './delete-in-background';

describe('deleteInBackground', () => {
  it('deletes every key and logs each failure with its key', async () => {
    const warn = jest.fn();
    const remove = jest.fn(async (k: string) => {
      if (k === 'b') throw new Error('boom');
    });
    await deleteInBackground(['a', 'b', 'c'], remove, { warn });
    expect(remove).toHaveBeenCalledTimes(3);
    expect(warn).toHaveBeenCalledTimes(1);
    expect(warn).toHaveBeenCalledWith('Storage cleanup failed for b: boom');
  });

  it('logs nothing when all deletes succeed', async () => {
    const warn = jest.fn();
    await deleteInBackground(['a'], async () => undefined, { warn });
    expect(warn).not.toHaveBeenCalled();
  });
});
