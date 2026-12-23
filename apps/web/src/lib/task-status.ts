import { TASK_STATUS_LABEL, type TaskStatus } from '@engineeringos/types';
import type { StatusTone } from './status-tone';

/** One colour per task status, shared by every list and the task view. Blocked reads as a problem, Done as finished. */
export const TASK_STATUS_TONE: Record<TaskStatus, StatusTone> = { todo: 'neutral', in_progress: 'progress', blocked: 'danger', done: 'success' };

export function taskStatusLabel(s: TaskStatus): string {
  return TASK_STATUS_LABEL[s] ?? s;
}
