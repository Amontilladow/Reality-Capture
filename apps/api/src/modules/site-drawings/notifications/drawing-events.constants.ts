// Drawing change events (transactional outbox) are processed by their own queue + worker.
export const DRAWING_EVENTS_QUEUE = 'drawing-change-events';
export const DRAWING_EVENTS_FLUSH_JOB = 'flush';
export const DRAWING_EVENTS_SWEEP_JOB = 'sweep';
export interface DrawingEventsFlushJobData { companyId: string; batchId?: string | null }
