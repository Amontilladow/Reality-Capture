import { useCallback, useEffect, useState } from 'react';
import { listQueuedIssues, type QueuedIssue } from '../lib/db';
import { onSyncComplete } from '../lib/sync';

/** Issues raised on this phone that the server has not confirmed yet. Refreshes when a sync pass ends. */
export function useQueuedIssues(projectId: string | null) {
  const [items, setItems] = useState<QueuedIssue[]>([]);
  const refresh = useCallback(() => {
    setItems(projectId ? listQueuedIssues().filter((i) => i.projectId === projectId) : []);
  }, [projectId]);
  useEffect(() => {
    refresh();
    const unsubscribe = onSyncComplete(() => refresh());
    return () => { unsubscribe(); };
  }, [refresh]);
  return { items, refresh };
}
