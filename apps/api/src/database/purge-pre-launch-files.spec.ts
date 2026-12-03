import { ListObjectsV2Command, DeleteObjectCommand } from '@aws-sdk/client-s3';
import { selectOrphans, purgePreLaunchFiles, CUTOFF } from './purge-pre-launch-files';

const before = new Date(CUTOFF.getTime() - 60_000);
const after = new Date(CUTOFF.getTime() + 60_000);

describe('selectOrphans', () => {
  it('deletes only pre-cutoff files of companies that no longer exist', () => {
    const live = new Set(['live-co']);
    const keys = selectOrphans([
      { key: 'gone-co/captures/p1/a.jpg', lastModified: before },  // delete
      { key: 'gone-co/captures/p1/b.jpg', lastModified: after },   // keep: uploaded after the wipe
      { key: 'live-co/captures/p2/c.jpg', lastModified: before },  // keep: company exists
      { key: 'gone-co/drawings/p1/d.pdf' },                         // keep: unknown age
    ], live);
    expect(keys).toEqual(['gone-co/captures/p1/a.jpg']);
  });

  it('never selects Private Vault objects, even ones older than the cutoff', () => {
    expect(selectOrphans([
      { key: 'platform-vault/aaaa', lastModified: before },
      { key: 'platform-vault-incoming/owner/bbbb', lastModified: before },
    ], new Set(['live-co']))).toEqual([]);
  });
});

describe('purgePreLaunchFiles', () => {
  it('pages through the bucket and deletes each selected key', async () => {
    const deleted: string[] = [];
    const send = jest.fn(async (cmd: unknown) => {
      if (cmd instanceof ListObjectsV2Command) {
        return cmd.input.ContinuationToken
          ? { Contents: [{ Key: 'gone/x/2.jpg', LastModified: before }], IsTruncated: false }
          : { Contents: [{ Key: 'gone/x/1.jpg', LastModified: before }, { Key: 'live/x/3.jpg', LastModified: before }], IsTruncated: true, NextContinuationToken: 't' };
      }
      if (cmd instanceof DeleteObjectCommand) { deleted.push(cmd.input.Key!); return {}; }
      throw new Error('unexpected command');
    });
    const n = await purgePreLaunchFiles({ s3: { send } as never, bucket: 'b', liveCompanyIds: new Set(['live']), log: () => undefined });
    expect(n).toBe(2);
    expect(deleted.sort()).toEqual(['gone/x/1.jpg', 'gone/x/2.jpg']);
  });
});
