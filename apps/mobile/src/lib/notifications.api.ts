import { apiGet, apiGetWithMeta, apiPatch, apiPost, http } from './api';

// The mobile client of the existing M4OS notification API: same rows, same read state as the web bell.
export interface AppNotification {
  id: string;
  type: string;
  title: string;
  body?: string;
  resourceType?: string;
  resourceId?: string;
  projectId?: string;
  readAt?: string;
  createdAt: string;
  category?: string;
  priority: 'normal' | 'high' | 'critical';
  groupKey?: string | null;
}

export type MobilePushPreview = 'generic' | 'title' | 'full';

export interface NotificationPreferences {
  emailEnabled: boolean;
  whatsappEnabled: boolean;
  mutedCategories: string[];
  mobilePushPreview: MobilePushPreview;
}

export interface MobilePushDevice {
  id: string;
  userId: string;
  installationId: string;
  platform: 'android' | 'ios';
  deviceName: string | null;
  appVersion: string | null;
  enabled: boolean;
  lastSeenAt: string | null;
  lastSuccessAt: string | null;
  lastError: string | null;
  revokedAt: string | null;
  revokedByAdmin: boolean;
}

export const listNotifications = (query: { page?: number; perPage?: number; unreadOnly?: boolean }) =>
  apiGetWithMeta<AppNotification[]>('/notifications', { params: query });
export const getUnreadCount = () => apiGet<{ count: number }>('/notifications/unread-count');
export const markNotificationRead = (id: string) => apiPatch<AppNotification>(`/notifications/${id}/read`, {});
export const markAllNotificationsRead = () => apiPatch<{ updated: number }>('/notifications/read-all', {});

export const getPreferences = () => apiGet<NotificationPreferences>('/notifications/preferences');
export const updatePreferences = (patch: Partial<NotificationPreferences>) =>
  apiPatch<NotificationPreferences>('/notifications/preferences', patch);

export const getMobilePushConfig = () => apiGet<{ android: boolean; ios: boolean }>('/notifications/mobile-devices/config');
export const registerMobileDevice = (body: { installationId: string; platform: 'android' | 'ios'; token: string; deviceName?: string; appVersion?: string; explicit?: boolean }) =>
  apiPost<MobilePushDevice>('/notifications/mobile-devices', body);
export const unregisterMobileDevice = (installationId: string) =>
  http.delete('/notifications/mobile-devices/installation', { data: { installationId } });
export const listMobileDevices = () => apiGet<MobilePushDevice[]>('/notifications/mobile-devices');
export const setMobileDeviceEnabled = (id: string, enabled: boolean) => http.patch(`/notifications/mobile-devices/${id}/enabled`, { enabled });
export const revokeMobileDevice = (id: string) => http.delete(`/notifications/mobile-devices/${id}`);
export const allowMobileDevice = (id: string) => http.post(`/notifications/mobile-devices/${id}/allow`);
