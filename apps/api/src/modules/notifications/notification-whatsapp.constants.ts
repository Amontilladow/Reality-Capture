export const NOTIFICATION_WHATSAPP_QUEUE = 'notification-whatsapp';
export const NOTIFICATION_WHATSAPP_JOB_NAME = 'deliver';

export interface NotificationWhatsAppJobData {
  companyId: string;
  deliveryId: string;
}

// Drawing change events (transactional outbox) are processed by their own queue + worker.
export const DRAWING_EVENTS_QUEUE = 'drawing-change-events';
export const DRAWING_EVENTS_FLUSH_JOB = 'flush';
export const DRAWING_EVENTS_SWEEP_JOB = 'sweep';
export interface DrawingEventsFlushJobData { companyId: string; batchId?: string | null }
