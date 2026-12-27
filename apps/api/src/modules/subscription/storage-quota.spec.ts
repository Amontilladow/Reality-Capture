import { makeFakeDb } from '../../test-utils/fake-db';
import { checkStorageQuota, STORAGE_LIMIT_REACHED_MESSAGE } from './storage-quota';

const MB = 1024 * 1024;

function quota(row: Record<string, unknown> | undefined) {
  return makeFakeDb([{ match: /AS max_bytes/, result: row ? [row] : [] }]);
}

describe('checkStorageQuota (the one storage-quota rule)', () => {
  it('reads used bytes and the limit (custom override first, then the plan) in one tenant-scoped query', async () => {
    const { db, calls } = quota({ storageUsedBytes: 0, maxBytes: 10 * MB });
    await checkStorageQuota(db, 'company-1', MB);
    expect(calls).toHaveLength(1);
    expect(calls[0].scope).toBe('tenant');
    expect(calls[0].text).toContain('COALESCE(cs.custom_storage_bytes, sp.max_storage_bytes) AS max_bytes');
    expect(calls[0].values).toEqual(['company-1']);
  });

  it('allows an upload that fits, including one that lands exactly on the limit', async () => {
    expect(await checkStorageQuota(quota({ storageUsedBytes: String(4 * MB), maxBytes: String(10 * MB) }).db, 'c', 6 * MB)).toEqual({ allowed: true });
  });

  it('refuses an upload that would pass the limit, with the captures wording', async () => {
    expect(await checkStorageQuota(quota({ storageUsedBytes: String(4 * MB), maxBytes: String(10 * MB) }).db, 'c', 6 * MB + 1))
      .toEqual({ allowed: false, reason: STORAGE_LIMIT_REACHED_MESSAGE });
    expect(STORAGE_LIMIT_REACHED_MESSAGE).toBe('Storage limit reached. Delete captures or upgrade your plan.');
  });

  it('treats no limit as unlimited', async () => {
    expect(await checkStorageQuota(quota({ storageUsedBytes: String(999 * MB), maxBytes: null }).db, 'c', 999 * MB)).toEqual({ allowed: true });
  });

  it('refuses when the company row cannot be read', async () => {
    expect(await checkStorageQuota(quota(undefined).db, 'c', 1)).toEqual({ allowed: false, reason: 'Company not found.' });
  });
});
