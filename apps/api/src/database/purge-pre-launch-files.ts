/**
 * One-time task: delete the files left in object storage (Cloudflare R2) by
 * the pre-launch test data that migrations 090/091 removed from the database.
 *
 * Every stored key starts with its company id (`<companyId>/<type>/...`, see
 * StorageService). A file is deleted only when BOTH hold:
 *   1. its company no longer exists in the database, and
 *   2. it was uploaded before the 091 wipe (CUTOFF).
 * So nothing belonging to a company registered afterwards, and nothing
 * uploaded after the wipe, can ever be touched.
 *
 * Run once from run-migrations.ts and recorded in _migrations under TASK_NAME.
 */
import { S3Client, ListObjectsV2Command, DeleteObjectCommand } from '@aws-sdk/client-s3';

export const TASK_NAME = '092_purge_pre_launch_files (task)';
// Migration 091 ran on production at 2026-11-30T21:38:14Z.
export const CUTOFF = new Date('2026-11-30T21:38:00Z');

export interface StoredObject { key: string; lastModified?: Date }

/** Pure selection rule, kept separate so it can be unit-tested. */
export function selectOrphans(objects: StoredObject[], liveCompanyIds: Set<string>, cutoff = CUTOFF): string[] {
  return objects
    .filter((o) => {
      const companyId = o.key.split('/')[0];
      if (liveCompanyIds.has(companyId)) return false;
      // Private Vault objects (migration 108) live outside any company prefix: never an orphan.
      if (companyId.startsWith('platform-vault')) return false;
      // Unknown age: keep it, rather than guess.
      return o.lastModified !== undefined && o.lastModified < cutoff;
    })
    .map((o) => o.key);
}

export interface PurgeDeps {
  s3: Pick<S3Client, 'send'>;
  bucket: string;
  liveCompanyIds: Set<string>;
  log?: (msg: string) => void;
}

export async function purgePreLaunchFiles({ s3, bucket, liveCompanyIds, log = console.log }: PurgeDeps): Promise<number> {
  const all: StoredObject[] = [];
  let token: string | undefined;
  do {
    const page = await s3.send(new ListObjectsV2Command({ Bucket: bucket, ContinuationToken: token }));
    for (const o of page.Contents ?? []) if (o.Key) all.push({ key: o.Key, lastModified: o.LastModified });
    token = page.IsTruncated ? page.NextContinuationToken : undefined;
  } while (token);

  const doomed = selectOrphans(all, liveCompanyIds);
  log(`  ${TASK_NAME}: ${all.length} file(s) in storage, ${doomed.length} pre-launch file(s) to delete`);

  // One key per request, the same call StorageService already uses against
  // R2; small batches in parallel.
  for (let i = 0; i < doomed.length; i += 10) {
    await Promise.all(doomed.slice(i, i + 10).map((Key) => s3.send(new DeleteObjectCommand({ Bucket: bucket, Key }))));
  }
  return doomed.length;
}

export function s3FromEnv(): { s3: S3Client; bucket: string } | null {
  const { S3_ENDPOINT, S3_ACCESS_KEY_ID, S3_SECRET_ACCESS_KEY, S3_BUCKET, S3_REGION } = process.env;
  if (!S3_ENDPOINT || !S3_ACCESS_KEY_ID || !S3_SECRET_ACCESS_KEY || !S3_BUCKET) return null;
  return {
    bucket: S3_BUCKET,
    s3: new S3Client({
      endpoint: S3_ENDPOINT,
      region: S3_REGION ?? 'us-east-1',
      credentials: { accessKeyId: S3_ACCESS_KEY_ID, secretAccessKey: S3_SECRET_ACCESS_KEY },
      forcePathStyle: true,
      requestChecksumCalculation: 'WHEN_REQUIRED',
    }),
  };
}
