import * as FileSystem from 'expo-file-system';
import * as Crypto from 'expo-crypto';
import { MAX_UPLOAD_RETRIES } from '../config';
import {
  insertQueuedIssue, listQueuedIssues, updateQueuedIssue, deleteQueuedIssue, type QueuedIssue,
} from '../db';
import { createIssue, attachIssuePhoto } from '../issues.api';
import type { CreateIssueBody } from './issueDraft';

const ISSUES_DIR = `${FileSystem.documentDirectory}engineeringos-issues/`;
export const MAX_ISSUE_PHOTOS = 5;

async function ensureDir() {
  const info = await FileSystem.getInfoAsync(ISSUES_DIR);
  if (!info.exists) await FileSystem.makeDirectoryAsync(ISSUES_DIR, { intermediates: true });
}

/** Saves the issue on the phone first, so nothing is lost when the connection is poor. Sending happens in the sync pass. */
export async function enqueueIssue(projectId: string, body: CreateIssueBody, sourcePhotoUris: string[]): Promise<string> {
  await ensureDir();
  const id = Crypto.randomUUID();
  const photoUris: string[] = [];
  for (const [i, src] of sourcePhotoUris.slice(0, MAX_ISSUE_PHOTOS).entries()) {
    const ext = src.split('.').pop()?.split('?')[0]?.toLowerCase() || 'jpg';
    const dest = `${ISSUES_DIR}${id}-${i}.${ext}`;
    await FileSystem.copyAsync({ from: src, to: dest });
    photoUris.push(dest);
  }
  insertQueuedIssue({ id, projectId, body: body as unknown as Record<string, unknown>, photoUris });
  return id;
}

const failedForGood = (i: QueuedIssue) => i.status === 'failed' && i.attempts >= MAX_UPLOAD_RETRIES;

/**
 * Sends each waiting issue: create it once (the server's id is saved the moment it answers, so a retry never creates
 * it a second time), then attach photos one by one, remembering how many are done. A photo that has gone missing
 * from the phone is skipped rather than blocking the issue.
 */
export async function processIssueQueue(): Promise<{ processed: number; succeeded: number; failed: number }> {
  const waiting = [...listQueuedIssues('pending'), ...listQueuedIssues('failed').filter((i) => !failedForGood(i))];
  let succeeded = 0;
  let failed = 0;
  for (const item of waiting) {
    updateQueuedIssue(item.id, { status: 'uploading' });
    try {
      let remoteId = item.remoteIssueId;
      if (!remoteId) {
        const issue = await createIssue(item.projectId, item.body);
        remoteId = issue.id;
        updateQueuedIssue(item.id, { status: 'uploading', remoteIssueId: remoteId });
      }
      let done = item.photosUploaded;
      for (let i = done; i < item.photoUris.length; i += 1) {
        const uri = item.photoUris[i];
        const info = await FileSystem.getInfoAsync(uri, { size: true });
        if (info.exists && 'size' in info && info.size > 0) {
          await attachIssuePhoto(item.projectId, remoteId, uri, info.size);
        }
        done = i + 1;
        updateQueuedIssue(item.id, { status: 'uploading', photosUploaded: done });
      }
      for (const uri of item.photoUris) await FileSystem.deleteAsync(uri, { idempotent: true }).catch(() => {});
      deleteQueuedIssue(item.id);
      succeeded += 1;
    } catch (err) {
      updateQueuedIssue(item.id, { status: 'failed', lastError: err instanceof Error ? err.message : 'Could not send the issue', incrementAttempts: true });
      failed += 1;
    }
  }
  return { processed: waiting.length, succeeded, failed };
}
