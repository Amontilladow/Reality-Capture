import { http, apiGet, apiPost, apiPatch, apiDelete, apiDownload } from './client';
import type { ApiResponse } from '@engineeringos/types';

import type { MailFolderRole } from '@engineeringos/types';
export type { MailFolderRole };
export interface MailAccount { id: string; provider: 'microsoft' | 'imap' | 'openinbox'; email: string; label: string | null; status: 'connected' | 'authorization_required' | 'error'; lastUsedAt: string | null; createdAt: string }
export interface MailFolder { id: string; name: string; role: MailFolderRole; unread: number; total: number }
export interface MailAddress { name?: string; address: string }
export interface MailMessageSummary { id: string; folderId: string; from: MailAddress | null; subject: string; preview: string; receivedAt: string; isRead: boolean; isStarred: boolean; hasAttachments: boolean }
export interface MailAttachmentMeta { id: string; name: string; contentType: string; size: number }
export interface MailMessageDetail extends MailMessageSummary { to: MailAddress[]; cc: MailAddress[]; bcc: MailAddress[]; bodyHtml: string | null; bodyText: string | null; attachments: MailAttachmentMeta[] }
export interface MailMessagePage { messages: MailMessageSummary[]; nextCursor: string | null }
export type ReplyMode = 'reply' | 'replyAll' | 'forward';
export interface ComposePayload { to: string[]; cc: string[]; bcc: string[]; subject: string; bodyText: string; inReplyTo?: { messageId: string; mode: ReplyMode } }
export interface OpenInboxAccountInput { baseUrl: string; apiKey: string; email?: string; label?: string }
export interface ImapAccountInput { email: string; label?: string; password: string; username?: string; imapHost: string; imapPort: number; smtpHost: string; smtpPort: number }

const acct = (id: string) => `/mail/accounts/${encodeURIComponent(id)}`;

// 404 while the API has the feature switched off. openInbox: whether the OpenInbox account type is offered.
export async function getMailStatus(): Promise<{ enabled: boolean; openInbox?: boolean }> {
  return apiGet<{ enabled: boolean; openInbox?: boolean }>('/mail/status');
}
export const listMailAccounts = () => apiGet<MailAccount[]>('/mail/accounts');
export const getMicrosoftAuthorizeUrl = () => apiGet<{ url: string }>('/mail/microsoft/authorize-url');
export const addImapAccount = (b: ImapAccountInput) => apiPost<{ id: string }>('/mail/accounts/imap', b);
export const addOpenInboxAccount = (b: OpenInboxAccountInput) => apiPost<{ id: string }>('/mail/accounts/openinbox', b);
export const removeMailAccount = (id: string) => apiDelete<{ disconnected: true }>(acct(id));
export const listMailFolders = (id: string) => apiGet<MailFolder[]>(`${acct(id)}/folders`);

export async function listMailMessages(id: string, q: { folderId: string; search?: string; unread?: boolean; starred?: boolean; cursor?: string }): Promise<MailMessagePage> {
  const res = await http.get<ApiResponse<MailMessageSummary[]> & { meta?: { nextCursor: string | null } }>(`${acct(id)}/messages`, {
    params: { folderId: q.folderId, search: q.search || undefined, unread: q.unread || undefined, starred: q.starred || undefined, cursor: q.cursor },
  });
  return { messages: res.data.data, nextCursor: res.data.meta?.nextCursor ?? null };
}
export const getMailMessage = (id: string, mid: string) => apiGet<MailMessageDetail>(`${acct(id)}/messages/${encodeURIComponent(mid)}`);
export const updateMailMessage = (id: string, mid: string, b: { isRead?: boolean; isStarred?: boolean }) => apiPatch<{ updated: true }>(`${acct(id)}/messages/${encodeURIComponent(mid)}`, b);
export const archiveMailMessage = (id: string, mid: string) => apiPost<{ archived: true }>(`${acct(id)}/messages/${encodeURIComponent(mid)}/archive`);
export const trashMailMessage = (id: string, mid: string) => apiDelete<{ trashed: true }>(`${acct(id)}/messages/${encodeURIComponent(mid)}`);
export const downloadMailAttachment = (id: string, mid: string, a: MailAttachmentMeta) =>
  apiDownload(`${acct(id)}/messages/${encodeURIComponent(mid)}/attachments/${encodeURIComponent(a.id)}`, a.name);

function compose(payload: ComposePayload, files: File[]): FormData {
  const fd = new FormData();
  fd.set('payload', JSON.stringify(payload));
  files.forEach((f) => fd.append('attachments', f));
  return fd;
}
// Multipart: axios must not force the JSON content type.
const multipart = { headers: { 'Content-Type': undefined as unknown as string } };
export const sendMail = (id: string, p: ComposePayload, files: File[]) => apiPost<{ sent: true }>(`${acct(id)}/send`, compose(p, files), multipart);
export const saveMailDraft = (id: string, p: ComposePayload, files: File[]) => apiPost<{ draftId: string }>(`${acct(id)}/drafts`, compose(p, files), multipart);

export const IMAP_PRESETS: Record<string, { label: string; imapHost: string; imapPort: number; smtpHost: string; smtpPort: number; note: string }> = {
  gmail: { label: 'Gmail / Google Workspace', imapHost: 'imap.gmail.com', imapPort: 993, smtpHost: 'smtp.gmail.com', smtpPort: 465, note: 'Use a Google app password (needs 2-step verification). Your Workspace administrator may have disabled app passwords.' },
  outlook: { label: 'Outlook.com / Hotmail', imapHost: 'outlook.office365.com', imapPort: 993, smtpHost: 'smtp-mail.outlook.com', smtpPort: 587, note: 'Use an app password if your account has two-step verification. Work accounts should use Microsoft 365.' },
  custom: { label: 'Other (IMAP)', imapHost: '', imapPort: 993, smtpHost: '', smtpPort: 465, note: 'Ask your mail provider for the IMAP and SMTP server names.' },
};
