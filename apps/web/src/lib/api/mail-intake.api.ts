import { apiDelete, apiGet, apiPatch, apiPost, apiPut } from './client';

// OpenInbox mail intake (super admin only; every route is 404 while OPENINBOX_ENABLED is off on the API).
export type IntakeTarget = 'rfi' | 'document' | 'snag';
export type IntakeStatus = 'processing' | 'filed' | 'reply_attached' | 'pending_review' | 'registered' | 'no_address' | 'rejected_sender' | 'failed';

export interface IntakeConnection { baseUrl: string; lastSyncAt: string | null; lastErrorCode: string | null; webhookPath: string }
export interface IntakeAddress {
  id: string; projectId: string; projectName?: string | null; address: string; target: IntakeTarget; documentCategory: string | null;
  rfiDiscipline: string | null; fileAsUserId: string; fileAsUserName?: string | null; alertRole: string | null; allowedSenderDomains: string[]; isActive: boolean;
}
export interface IntakeFile {
  name: string; size: number; contentType: string; storageKey: string | null;
  skippedReason: 'not_stored' | 'type' | 'size' | 'too_many' | 'inline' | 'download_failed' | null; drawingId?: string | null; dismissed?: boolean;
}
export interface DrawingSuggestion { drawingNumber: string; revisionNumber: string; drawingTitle: string }
export interface IntakeItem {
  id: string; addressId: string | null; projectId: string | null; projectName?: string | null; fromAddress: string; fromName: string | null; subject: string; receivedAt: string;
  target: IntakeTarget | null; status: IntakeStatus; resourceType: string | null; resourceId: string | null; parentItemId: string | null;
  files: IntakeFile[]; bodyText: string | null; errorCode: string | null; suggestions?: Array<DrawingSuggestion | null>;
}
export interface NewIntakeAddress {
  projectId: string; address: string; target: IntakeTarget; documentCategory?: string; rfiDiscipline?: string;
  fileAsUserId: string; alertRole?: string; allowedSenderDomains?: string[];
}
export interface RegisterIntakeFile {
  drawingNumber: string; drawingTitle: string; revisionNumber: string; contractorId?: string; submissionType?: string; discipline?: string;
}

export const getMailIntakeStatus = () => apiGet<{ enabled: boolean }>('/mail-intake/status');
export const getIntakeConnection = () => apiGet<IntakeConnection | null>('/mail-intake/connection');
export const connectOpenInbox = (b: { baseUrl: string; apiKey: string }) => apiPut<{ webhookPath: string; webhookToken: string }>('/mail-intake/connection', b);
export const disconnectOpenInbox = () => apiDelete<{ disconnected: true }>('/mail-intake/connection');
export const syncMailIntake = () => apiPost<{ checked: number; filed: number; skipped: number; failed: number }>('/mail-intake/sync');
export const listIntakeAddresses = () => apiGet<IntakeAddress[]>('/mail-intake/addresses');
export const addIntakeAddress = (b: NewIntakeAddress) => apiPost<{ id: string }>('/mail-intake/addresses', b);
export const setIntakeAddressActive = (id: string, isActive: boolean) => apiPatch<{ updated: true }>(`/mail-intake/addresses/${encodeURIComponent(id)}`, { isActive });
export const removeIntakeAddress = (id: string) => apiDelete<{ deleted: true }>(`/mail-intake/addresses/${encodeURIComponent(id)}`);
export const listIntakeItems = (status?: IntakeStatus) => apiGet<IntakeItem[]>('/mail-intake/items', status ? { params: { status } } : undefined);
export const registerIntakeFile = (itemId: string, index: number, b: RegisterIntakeFile) =>
  apiPost<{ drawingId: string }>(`/mail-intake/items/${encodeURIComponent(itemId)}/files/${index}/register`, b);
export const dismissIntakeFile = (itemId: string, index: number) => apiPost<{ dismissed: true }>(`/mail-intake/items/${encodeURIComponent(itemId)}/files/${index}/dismiss`);
