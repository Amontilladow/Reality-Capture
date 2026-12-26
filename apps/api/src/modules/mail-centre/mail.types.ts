export type MailProviderKind = 'microsoft' | 'imap' | 'openinbox';

import type { MailFolderRole } from '@engineeringos/types';
export type { MailFolderRole };

export interface MailFolder {
  id: string;
  name: string;
  role: MailFolderRole;
  unread: number;
  total: number;
}

export interface MailAddress { name?: string; address: string }

export interface MailMessageSummary {
  id: string;
  folderId: string;
  from: MailAddress | null;
  subject: string;
  preview: string;
  receivedAt: string;
  isRead: boolean;
  isStarred: boolean;
  hasAttachments: boolean;
}

export interface MailAttachmentMeta { id: string; name: string; contentType: string; size: number }

export interface MailMessageDetail extends MailMessageSummary {
  to: MailAddress[];
  cc: MailAddress[];
  bcc: MailAddress[];
  /** Raw provider HTML. The client MUST render it only in a sandboxed iframe with a blocking CSP. */
  bodyHtml: string | null;
  bodyText: string | null;
  attachments: MailAttachmentMeta[];
}

export interface MailMessagePage { messages: MailMessageSummary[]; nextCursor: string | null }

export interface ListMessagesParams {
  folderId: string;
  search?: string;
  unreadOnly?: boolean;
  starredOnly?: boolean;
  cursor?: string;
  limit: number;
}

export interface ComposeAttachment { filename: string; contentType: string; content: Buffer }

export type ReplyMode = 'reply' | 'replyAll' | 'forward';

export interface ComposeInput {
  to: string[];
  cc: string[];
  bcc: string[];
  subject: string;
  bodyText: string;
  bodyHtml?: string;
  attachments: ComposeAttachment[];
  /** Existing message this one answers or forwards (threading headers). */
  inReplyTo?: { messageId: string; mode: ReplyMode };
}

export interface MailAttachmentContent { name: string; contentType: string; content: Buffer }

export interface MailProvider {
  listFolders(): Promise<MailFolder[]>;
  listMessages(p: ListMessagesParams): Promise<MailMessagePage>;
  getMessage(messageId: string): Promise<MailMessageDetail>;
  getAttachment(messageId: string, attachmentId: string): Promise<MailAttachmentContent>;
  setRead(messageId: string, isRead: boolean): Promise<void>;
  setStarred(messageId: string, isStarred: boolean): Promise<void>;
  archive(messageId: string): Promise<void>;
  trash(messageId: string): Promise<void>;
  send(input: ComposeInput): Promise<void>;
  saveDraft(input: ComposeInput): Promise<{ draftId: string }>;
}

export interface ImapAccountConfig {
  imapHost: string;
  imapPort: number;
  smtpHost: string;
  smtpPort: number;
  username: string;
}

/** OpenInbox account: the instance address. The Inbox API key is the account's encrypted secret. */
export interface OpenInboxAccountConfig { baseUrl: string }

export type MailAccountConfig = ImapAccountConfig | OpenInboxAccountConfig;

export interface MailAccountPublic {
  id: string;
  provider: MailProviderKind;
  email: string;
  label: string | null;
  status: 'connected' | 'authorization_required' | 'error';
  lastUsedAt: string | null;
  createdAt: string;
}
