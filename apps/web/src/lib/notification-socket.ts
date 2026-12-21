import { createAuthSocket } from './auth-socket';

// Real-time in-app notifications (namespace /notifications).
const notificationSocket = createAuthSocket('/notifications');

export const subscribeToNotificationSocket = notificationSocket.subscribe;
export const getNotificationSocketSnapshot = notificationSocket.getSnapshot;
