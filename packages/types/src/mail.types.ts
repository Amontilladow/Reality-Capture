// Personal mailbox (the Mail module), shared by the API and the web client.
export const MAIL_FOLDER_ROLES = ['inbox', 'sent', 'drafts', 'trash', 'spam', 'archive', 'starred', 'other'] as const;
export type MailFolderRole = typeof MAIL_FOLDER_ROLES[number];

export type MailProviderKind = 'microsoft' | 'imap' | 'openinbox';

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

export type ReplyMode = 'reply' | 'replyAll' | 'forward';

/** A connected mailbox as GET /mail/accounts returns it (never its secret or server settings). */
export interface MailAccountPublic {
  id: string;
  provider: MailProviderKind;
  email: string;
  label: string | null;
  status: 'connected' | 'authorization_required' | 'error';
  lastUsedAt: string | null;
  createdAt: string;
}
