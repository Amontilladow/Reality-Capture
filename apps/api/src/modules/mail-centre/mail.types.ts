// The shapes the API returns (folders, messages, accounts) live in
// @engineeringos/types so the web client reads the same definitions.
import type { MailFolder, MailMessageDetail, MailMessagePage, ReplyMode } from '@engineeringos/types';
export type {
  MailProviderKind, MailFolder, MailFolderRole, MailAddress, MailMessageSummary,
  MailAttachmentMeta, MailMessageDetail, MailMessagePage, ReplyMode, MailAccountPublic,
} from '@engineeringos/types';

export interface ListMessagesParams {
  folderId: string;
  search?: string;
  unreadOnly?: boolean;
  starredOnly?: boolean;
  cursor?: string;
  limit: number;
}

export interface ComposeAttachment { filename: string; contentType: string; content: Buffer }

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
