import * as TaskManager from 'expo-task-manager';
import * as BackgroundFetch from 'expo-background-fetch';
import NetInfo from '@react-native-community/netinfo';
import * as FileSystem from 'expo-file-system';
import { SYNC_TASK_NAME, MAX_UPLOAD_RETRIES } from './config';
import { initDatabase, listQueuedCaptures, updateQueueStatus, deleteQueuedCapture, type QueuedCapture } from './db';
import { uploadLocalFile } from './captures.api';
import { useAuthStore } from '../store/auth.store';

export type SyncListener = (event: { processed: number; succeeded: number; failed: number }) => void;
const listeners = new Set<SyncListener>();

export function onSyncComplete(listener: SyncListener) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

let isSyncing = false;

/**
 * Uploads every pending/retryable item in the local queue, one at a time (deliberately
 * serial; construction site connectivity is often thin, and parallel uploads of large
 * 360°/video files tend to starve each other rather than finish faster).
 */
export async function processQueue(): Promise<{ processed: number; succeeded: number; failed: number }> {
  // Claimed before the first await: enqueueCapture, the reconnect listener and
  // the background task can all call this at once, and a late claim let two
  // loops upload the same rows.
  if (isSyncing) return { processed: 0, succeeded: 0, failed: 0 };
  isSyncing = true;
  try {
    return await runQueue();
  } finally {
    isSyncing = false;
  }
}

async function runQueue(): Promise<{ processed: number; succeeded: number; failed: number }> {
  // Don't burn retries against a connection that isn't there; the queue stays intact
  // and background fetch will try again on its own schedule.
  const net = await NetInfo.fetch();
  if (!net.isConnected || net.isInternetReachable === false) {
    return { processed: 0, succeeded: 0, failed: 0 };
  }

  // A signed-out queue can't upload: items wait for the next sign-in.
  if (!useAuthStore.getState().accessToken) {
    return { processed: 0, succeeded: 0, failed: 0 };
  }

  let succeeded = 0;
  let failed = 0;

  const candidates: QueuedCapture[] = [
    ...listQueuedCaptures('pending'),
    // Only one run is ever active, so an 'uploading' row seen here was left by
    // a run the app was killed in. Retrying is safe: the row id is the
    // upload's idempotency key, so the server returns the existing capture.
    ...listQueuedCaptures('uploading'),
    ...listQueuedCaptures('failed').filter((c) => c.attempts < MAX_UPLOAD_RETRIES),
  ];

  for (const item of candidates) {
    updateQueueStatus(item.id, 'uploading');
    try {
      const fileInfo = await FileSystem.getInfoAsync(item.localFileUri);
      if (!fileInfo.exists) {
        // The local file is gone (app storage cleared, etc.): nothing to retry.
        updateQueueStatus(item.id, 'failed', { lastError: 'Local file no longer exists on device.', incrementAttempts: true });
        failed += 1;
        continue;
      }

      const capture = await uploadLocalFile(item.projectId, item.localFileUri, item.mimeType, item.sizeBytes, {
        // The queue row's own id is the idempotency key; if this exact
        // retry already reached the server once (e.g. the app was killed
        // between the storage PUT and this call completing), the sync
        // endpoint recognizes it and returns the existing capture instead
        // of creating a duplicate.
        idempotencyKey: item.id,
        captureType: item.captureType,
        locationId: item.locationId,
        phase: item.phase ?? undefined,
        title: item.title,
        description: item.description,
        capturedAt: item.capturedAt,
        gpsLat: item.gpsLat,
        gpsLng: item.gpsLng,
        gpsAccuracyM: item.gpsAccuracyM,
        compassHeadingDeg: item.compassHeadingDeg,
      });

      updateQueueStatus(item.id, 'uploaded', { remoteCaptureId: capture.captureId });
      // Free device storage once the server has the file durably stored.
      await FileSystem.deleteAsync(item.localFileUri, { idempotent: true }).catch(() => {});
      succeeded += 1;
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Upload failed';
      updateQueueStatus(item.id, 'failed', { lastError: message, incrementAttempts: true });
      failed += 1;
    }
  }

  const result = { processed: candidates.length, succeeded, failed };
  listeners.forEach((l) => l(result));
  return result;
}

// Clears queue entries that succeeded a while back, keeping the local DB small.
// (Kept separate from processQueue so history screens can still show recent successes.)
export function pruneUploaded(olderThanDays = 7) {
  const cutoff = new Date(Date.now() - olderThanDays * 86_400_000).toISOString();
  for (const item of listQueuedCaptures('uploaded')) {
    if (item.updatedAt < cutoff) deleteQueuedCapture(item.id);
  }
}

TaskManager.defineTask(SYNC_TASK_NAME, async () => {
  try {
    // Android can run this with the app closed: nothing is mounted, so the
    // queue table and the stored sign-in have to be loaded here.
    initDatabase();
    if (!useAuthStore.getState().isHydrated) await useAuthStore.getState().hydrate();
    const result = await processQueue();
    return result.processed > 0
      ? BackgroundFetch.BackgroundFetchResult.NewData
      : BackgroundFetch.BackgroundFetchResult.NoData;
  } catch {
    return BackgroundFetch.BackgroundFetchResult.Failed;
  }
});

export async function registerBackgroundSync() {
  const status = await BackgroundFetch.getStatusAsync();
  if (status === BackgroundFetch.BackgroundFetchStatus.Restricted || status === BackgroundFetch.BackgroundFetchStatus.Denied) {
    return false;
  }
  const already = await TaskManager.isTaskRegisteredAsync(SYNC_TASK_NAME);
  if (already) return true;

  await BackgroundFetch.registerTaskAsync(SYNC_TASK_NAME, {
    minimumInterval: 15 * 60, // seconds: the OS treats this as a floor, not a guarantee
    stopOnTerminate: false,
    startOnBoot: true,
  });
  return true;
}

let netInfoUnsubscribe: (() => void) | null = null;

/** Kicks a sync attempt whenever connectivity is regained, in addition to background fetch. */
export function startNetworkTriggeredSync() {
  if (netInfoUnsubscribe) return;
  let wasConnected = true;
  netInfoUnsubscribe = NetInfo.addEventListener((state) => {
    const isConnected = Boolean(state.isConnected && state.isInternetReachable !== false);
    if (isConnected && !wasConnected) {
      processQueue().catch(() => {});
    }
    wasConnected = isConnected;
  });
}

export function stopNetworkTriggeredSync() {
  netInfoUnsubscribe?.();
  netInfoUnsubscribe = null;
}
